import { describe, expect, it } from 'vitest';
import fixture from './fixtures/profile.json';
import {
  createVault,
  decryptResumeFile,
  encryptResumeFile,
  parseBackup,
  unlockVault,
  updateVaultData,
} from '../src/crypto';
import { parseProfile } from '../src/profile';
import type { ApprovedAnswer } from '../src/vault-data';

const passphrase = 'correct horse battery staple';
const verifiedAt = '2026-12-22T12:00:00.000Z';
const savedAnswer: ApprovedAnswer = {
  id: 'answer-1',
  question: 'How did you hear about us?',
  aliases: [],
  answerType: 'text',
  value: 'Company careers page',
  scope: 'global',
  scopeId: '',
  source: 'User entered',
  verifiedAt,
  stale: false,
  sensitive: false,
};

describe('encrypted vault and backup', () => {
  it('encrypts all vault records and resume files, then restores them from backup', async () => {
    const profile = parseProfile(fixture);
    const created = await createVault(profile, passphrase);
    expect(created.envelope.ciphertext).not.toContain(profile.email);

    const file = new File([new TextEncoder().encode('%PDF-1.7 synthetic resume')], 'resume.pdf', { type: 'application/pdf' });
    const encryptedFile = await encryptResumeFile(file, created.key);
    const updatedProfile = { ...profile, fullName: 'Jordan Lee Updated' };
    const updatedData = {
      ...created.data,
      profile: updatedProfile,
      answers: [savedAnswer],
      resumes: [encryptedFile.record],
      activeResumeId: encryptedFile.record.id,
    };
    const updatedEnvelope = await updateVaultData(
      updatedData,
      created.envelope,
      created.key,
      [encryptedFile.attachment],
    );
    expect(JSON.stringify(updatedEnvelope)).not.toContain(profile.email);
    expect(JSON.stringify(updatedEnvelope)).not.toContain('Company careers page');
    expect(JSON.stringify(updatedEnvelope)).not.toContain('synthetic resume');

    const unlocked = await unlockVault(parseBackup(JSON.stringify(updatedEnvelope)), passphrase);
    expect(unlocked.profile).toEqual(updatedProfile);
    expect(unlocked.data).toMatchObject({
      profile: updatedProfile,
      answers: [savedAnswer],
      resumes: [encryptedFile.record],
      activeResumeId: encryptedFile.record.id,
    });
    const restoredFile = await decryptResumeFile(
      encryptedFile.record,
      unlocked.attachments[0]!,
      unlocked.key,
    );
    await expect(restoredFile.text()).resolves.toBe('%PDF-1.7 synthetic resume');
  });

  it('rejects a wrong passphrase and corrupted backup data', async () => {
    const created = await createVault(parseProfile(fixture), passphrase);
    await expect(unlockVault(created.envelope, 'a different long passphrase'))
      .rejects.toThrow('Passphrase is incorrect or encrypted data is corrupted.');

    const corrupted = {
      ...created.envelope,
      ciphertext: `${created.envelope.ciphertext.slice(0, -4)}AAAA`,
    };
    await expect(unlockVault(corrupted, passphrase))
      .rejects.toThrow('Passphrase is incorrect or encrypted data is corrupted.');
  });

  it('rejects unsupported or malformed backup envelopes before decryption', () => {
    expect(() => parseBackup('{not json')).toThrow('This file is not a valid Application Autofiller backup.');
    expect(() => parseBackup(JSON.stringify({ format: 'other', version: 1 })))
      .toThrow('Backup format or encryption parameters are unsupported.');
  });

  it('opens legacy profile-only backups and upgrades them without losing the profile', async () => {
    const profile = parseProfile(fixture);
    const legacy = await createLegacyEnvelope(profile, passphrase);
    const unlocked = await unlockVault(legacy, passphrase);
    expect(unlocked.profile).toEqual(profile);
    expect(unlocked.data.answers).toEqual([]);

    const upgraded = await updateVaultData(unlocked.data, legacy, unlocked.key);
    expect(upgraded.version).toBe(2);
    await expect(unlockVault(upgraded, passphrase)).resolves.toMatchObject({
      profile,
      data: { answers: [], resumes: [], applications: [] },
    });
  });

  it('rejects unsupported resume types and malformed PDF files', async () => {
    const created = await createVault(parseProfile(fixture), passphrase);
    const badExtension = new File(['not a resume'], 'resume.exe', { type: 'application/octet-stream' });
    await expect(encryptResumeFile(badExtension, created.key)).rejects.toThrow('Choose a PDF or DOCX resume file.');
    const badPdf = new File(['not a PDF'], 'resume.pdf', { type: 'application/pdf' });
    await expect(encryptResumeFile(badPdf, created.key)).rejects.toThrow('This file does not contain a valid PDF header.');
  });

  it('accepts six-character passphrases and rejects shorter passphrases', async () => {
    const profile = parseProfile(fixture);
    const created = await createVault(profile, '123456');
    await expect(unlockVault(created.envelope, '123456')).resolves.toMatchObject({ profile });
    await expect(createVault(profile, '12345'))
      .rejects.toThrow('Use a passphrase with at least 6 characters.');
  });
});

async function createLegacyEnvelope(profile: ReturnType<typeof parseProfile>, phrase: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 100_000;
  const password = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(phrase.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    password,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode('ApplyMate encrypted profile v1'),
    },
    key,
    new TextEncoder().encode(JSON.stringify(profile)),
  );
  const base64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
  return {
    format: 'applymate-encrypted-backup' as const,
    version: 1 as const,
    kdf: { name: 'PBKDF2' as const, hash: 'SHA-256' as const, iterations, salt: base64(salt) },
    cipher: { name: 'AES-GCM' as const, iv: base64(iv) },
    ciphertext: base64(new Uint8Array(ciphertext)),
    createdAt: new Date().toISOString(),
  };
}
