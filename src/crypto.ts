import { parseProfile, type Profile } from './profile';
import { createEmptyVaultData, parseVaultData, type ResumeRecord, type VaultData } from './vault-data';

const FORMAT = 'applymate-encrypted-backup';
const LEGACY_VERSION = 1;
const VERSION = 2;
const KDF_ITERATIONS = 310_000;
const MIN_KDF_ITERATIONS = 100_000;
const MAX_KDF_ITERATIONS = 1_000_000;
const MIN_PASSPHRASE_LENGTH = 6;
const AAD = new TextEncoder().encode('ApplyMate encrypted profile v1');
const VAULT_DATA_AAD = new TextEncoder().encode('ApplyMate additional vault records v2');
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const MAX_RESUMES = 5;
export const MAX_BACKUP_BYTES = 40 * 1024 * 1024;

export interface VaultEnvelope {
  format: typeof FORMAT;
  version: typeof LEGACY_VERSION | typeof VERSION;
  kdf: {
    name: 'PBKDF2';
    hash: 'SHA-256';
    iterations: number;
    salt: string;
  };
  cipher: {
    name: 'AES-GCM';
    iv: string;
  };
  ciphertext: string;
  createdAt: string;
  vaultData?: {
    iv: string;
    ciphertext: string;
  };
  attachments?: EncryptedAttachment[];
}

export interface EncryptedAttachment {
  id: string;
  iv: string;
  ciphertext: string;
}

export interface UnlockedVault {
  envelope: VaultEnvelope;
  key: CryptoKey;
  profile: Profile;
  data: VaultData;
  attachments: EncryptedAttachment[];
}

export async function createVault(profile: Profile, passphrase: string): Promise<UnlockedVault> {
  assertPassphrase(passphrase);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, KDF_ITERATIONS);
  const createdAt = new Date().toISOString();
  const data = createEmptyVaultData(profile);
  const attachments: EncryptedAttachment[] = [];
  const envelope = await encryptVaultData(data, key, salt, createdAt, KDF_ITERATIONS, attachments);
  return { envelope, key, profile, data, attachments };
}

export async function updateVaultData(
  data: VaultData,
  current: VaultEnvelope,
  key: CryptoKey,
  attachments: EncryptedAttachment[] = current.attachments ?? [],
): Promise<VaultEnvelope> {
  assertVaultEnvelope(current);
  const validData = parseVaultData(data);
  assertAttachmentReferences(validData, attachments);
  return encryptVaultData(
    validData,
    key,
    decodeBase64(current.kdf.salt),
    current.createdAt,
    current.kdf.iterations,
    attachments,
  );
}

export async function unlockVault(envelope: VaultEnvelope, passphrase: string): Promise<UnlockedVault> {
  assertPassphrase(passphrase);
  assertVaultEnvelope(envelope);
  const salt = decodeBase64(envelope.kdf.salt);
  const key = await deriveKey(passphrase, salt, envelope.kdf.iterations);
  return decryptVaultWithKey(envelope, key);
}

export async function unlockVaultWithKey(envelope: VaultEnvelope, key: CryptoKey): Promise<UnlockedVault> {
  assertVaultEnvelope(envelope);
  if (key.type !== 'secret' || key.algorithm.name !== 'AES-GCM' || !key.usages.includes('decrypt')) {
    throw new Error('The remembered device key is invalid. Unlock with your passphrase to continue.');
  }
  return decryptVaultWithKey(envelope, key);
}

async function decryptVaultWithKey(envelope: VaultEnvelope, key: CryptoKey): Promise<UnlockedVault> {
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(decodeBase64(envelope.cipher.iv)), additionalData: toArrayBuffer(AAD) },
      key,
      toArrayBuffer(decodeBase64(envelope.ciphertext)),
    );
  } catch {
    throw new Error('Passphrase is incorrect or encrypted data is corrupted.');
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(decoder.decode(plaintext)) as unknown;
  } catch {
    throw new Error('Decrypted profile data is invalid.');
  }

  const profile = parseProfile(decoded);
  let data = createEmptyVaultData(profile);
  if (envelope.version === VERSION) {
    const vaultDataEnvelope = envelope.vaultData;
    if (!vaultDataEnvelope) throw new Error('Additional vault data is missing from this backup.');
    let details: unknown;
    try {
      const detailsPlaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(decodeBase64(vaultDataEnvelope.iv)), additionalData: toArrayBuffer(VAULT_DATA_AAD) },
        key,
        toArrayBuffer(decodeBase64(vaultDataEnvelope.ciphertext)),
      );
      details = JSON.parse(decoder.decode(detailsPlaintext)) as unknown;
    } catch {
      throw new Error('Additional vault data is corrupted or cannot be decrypted.');
    }
    data = parseVaultData({ ...asRecord(details), profile });
  }
  const attachments = envelope.attachments ?? [];
  assertAttachmentReferences(data, attachments);
  return { envelope, key, profile, data, attachments };
}

export function parseBackup(text: string): VaultEnvelope {
  if (encoder.encode(text).byteLength > MAX_BACKUP_BYTES) {
    throw new Error('Backup files must be 40 MB or smaller.');
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new Error('This file is not a valid Application Autofiller backup.');
  }
  assertVaultEnvelope(value);
  return value;
}

function assertVaultEnvelope(value: unknown): asserts value is VaultEnvelope {
  if (!isRecord(value) || value.format !== FORMAT
    || (value.version !== LEGACY_VERSION && value.version !== VERSION)
    || !isRecord(value.kdf) || !isRecord(value.cipher)
    || value.kdf.name !== 'PBKDF2' || value.kdf.hash !== 'SHA-256'
    || !Number.isInteger(value.kdf.iterations)
    || (value.kdf.iterations as number) < MIN_KDF_ITERATIONS
    || (value.kdf.iterations as number) > MAX_KDF_ITERATIONS
    || typeof value.kdf.salt !== 'string'
    || value.cipher.name !== 'AES-GCM' || typeof value.cipher.iv !== 'string'
    || typeof value.ciphertext !== 'string'
    || typeof value.createdAt !== 'string'
    || !Number.isFinite(Date.parse(value.createdAt))) {
    throw new Error('Backup format or encryption parameters are unsupported.');
  }

  if (decodeBase64(value.kdf.salt).byteLength !== 16
    || decodeBase64(value.cipher.iv).byteLength !== 12
    || decodeBase64(value.ciphertext).byteLength < 16) {
    throw new Error('Backup encryption data is invalid.');
  }

  if (value.version === VERSION) {
    if (!isRecord(value.vaultData) || typeof value.vaultData.iv !== 'string'
      || typeof value.vaultData.ciphertext !== 'string'
      || !Array.isArray(value.attachments) || value.attachments.length > MAX_RESUMES) {
      throw new Error('Backup vault records are invalid.');
    }
    if (decodeBase64(value.vaultData.iv).byteLength !== 12
      || decodeBase64(value.vaultData.ciphertext).byteLength < 16) {
      throw new Error('Backup vault data encryption is invalid.');
    }
    const ids = new Set<string>();
    for (const attachment of value.attachments) {
      if (!isRecord(attachment) || typeof attachment.id !== 'string' || !attachment.id.trim()
        || attachment.id.length > 100 || typeof attachment.iv !== 'string'
        || typeof attachment.ciphertext !== 'string' || ids.has(attachment.id)) {
        throw new Error('Backup resume attachments are invalid.');
      }
      ids.add(attachment.id);
      if (decodeBase64(attachment.iv).byteLength !== 12) {
        throw new Error('Backup resume encryption data is invalid.');
      }
      const ciphertext = decodeBase64(attachment.ciphertext);
      if (ciphertext.byteLength < 16 || ciphertext.byteLength > MAX_RESUME_BYTES + 16) {
        throw new Error('Backup resume file size is invalid.');
      }
    }
  }
}

async function encryptVaultData(
  data: VaultData,
  key: CryptoKey,
  salt: Uint8Array,
  createdAt: string,
  iterations: number,
  attachments: EncryptedAttachment[],
): Promise<VaultEnvelope> {
  const profileCipher = await encryptBytes(encoder.encode(JSON.stringify(data.profile)), key, AAD);
  const vaultDetails = {
    schemaVersion: data.schemaVersion,
    answers: data.answers,
    resumes: data.resumes,
    activeResumeId: data.activeResumeId,
    applications: data.applications,
  };
  const vaultDataCipher = await encryptBytes(
    encoder.encode(JSON.stringify(vaultDetails)),
    key,
    VAULT_DATA_AAD,
  );
  return {
    format: FORMAT,
    version: VERSION,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: encodeBase64(salt),
    },
    cipher: { name: 'AES-GCM', iv: profileCipher.iv },
    ciphertext: profileCipher.ciphertext,
    createdAt,
    vaultData: vaultDataCipher,
    attachments,
  };
}

export async function encryptResumeFile(
  file: File,
  key: CryptoKey,
): Promise<{ record: ResumeRecord; attachment: EncryptedAttachment }> {
  if (file.size < 1 || file.size > MAX_RESUME_BYTES) {
    throw new Error('Resume files must be between 1 byte and 5 MB.');
  }
  const extension = file.name.toLowerCase().split('.').pop();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let mimeType: ResumeRecord['mimeType'];
  if (extension === 'pdf' && (file.type === 'application/pdf' || file.type === '')) {
    if (decoder.decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('This file does not contain a valid PDF header.');
    mimeType = 'application/pdf';
  } else if (extension === 'docx'
    && (file.type === '' || file.type === 'application/zip'
      || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
      throw new Error('This file does not contain a valid DOCX archive header.');
    }
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else {
    throw new Error('Choose a PDF or DOCX resume file.');
  }

  const id = crypto.randomUUID();
  const encrypted = await encryptBytes(bytes, key, attachmentAad(id));
  const filename = file.name.slice(0, 255);
  const label = file.name.replace(/\.[^.]+$/, '').slice(0, 120) || filename;
  return {
    record: { id, label, filename, mimeType, size: file.size, createdAt: new Date().toISOString() },
    attachment: { id, ...encrypted },
  };
}

export async function decryptResumeFile(
  record: ResumeRecord,
  attachment: EncryptedAttachment,
  key: CryptoKey,
): Promise<File> {
  if (record.id !== attachment.id) throw new Error('Resume metadata does not match its encrypted file.');
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(decodeBase64(attachment.iv)), additionalData: toArrayBuffer(attachmentAad(record.id)) },
      key,
      toArrayBuffer(decodeBase64(attachment.ciphertext)),
    );
  } catch {
    throw new Error('Resume file is corrupted or cannot be decrypted.');
  }
  if (plaintext.byteLength !== record.size) throw new Error('Resume file size does not match its metadata.');
  return new File([plaintext], record.filename, { type: record.mimeType });
}

async function encryptBytes(
  bytes: Uint8Array,
  key: CryptoKey,
  additionalData: Uint8Array,
): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(additionalData) },
    key,
    toArrayBuffer(bytes),
  );
  return { iv: encodeBase64(iv), ciphertext: encodeBase64(new Uint8Array(ciphertext)) };
}

function attachmentAad(id: string): Uint8Array {
  return encoder.encode(`ApplyMate resume attachment v1:${id}`);
}

function assertAttachmentReferences(data: VaultData, attachments: EncryptedAttachment[]): void {
  if (attachments.length !== data.resumes.length || attachments.length > MAX_RESUMES) {
    throw new Error('Vault resume metadata does not match its encrypted files.');
  }
  const ids = new Set(attachments.map((attachment) => attachment.id));
  if (ids.size !== attachments.length || data.resumes.some((resume) => !ids.has(resume.id))) {
    throw new Error('Vault resume metadata does not match its encrypted files.');
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Additional vault data is invalid.');
  return value;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const passwordKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoder.encode(passphrase.normalize('NFKC'))),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: toArrayBuffer(salt), iterations },
    passwordKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function assertPassphrase(passphrase: string): void {
  if (passphrase.trim().length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Use a passphrase with at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    throw new Error('Backup encoding is invalid.');
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
