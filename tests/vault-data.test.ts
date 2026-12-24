import { describe, expect, it } from 'vitest';
import fixture from './fixtures/profile.json';
import { parseProfile } from '../src/profile';
import {
  createEmptyVaultData,
  normalizeApplicationUrl,
  parseAnswer,
  parseVaultData,
} from '../src/vault-data';

describe('encrypted vault data schema', () => {
  it('creates a versioned vault with empty answer, resume, and tracker collections', () => {
    expect(createEmptyVaultData(parseProfile(fixture))).toMatchObject({
      schemaVersion: 2,
      profile: { fullName: 'Jordan Lee' },
      answers: [],
      resumes: [],
      applications: [],
    });
  });

  it('rejects invalid answer scopes and malformed records', () => {
    expect(() => parseAnswer({
      id: 'answer-1',
      question: 'Question?',
      aliases: [],
      answerType: 'text',
      value: 'An answer',
      scope: 'employer',
      scopeId: '',
      source: 'User entered',
      verifiedAt: '2026-12-22T12:00:00.000Z',
      stale: false,
      sensitive: false,
    })).toThrow('Approved answer scope is invalid.');
  });

  it('validates application-scope IDs and resume references', () => {
    expect(() => parseAnswer({
      id: 'answer-app',
      question: 'How did you hear about us?',
      aliases: [],
      answerType: 'text',
      value: 'Company careers page',
      scope: 'application',
      scopeId: 'not-an-application-id',
      source: 'User approved',
      verifiedAt: '2026-12-22T12:00:00.000Z',
      stale: false,
      sensitive: false,
    })).toThrow('Approved answer scope identifier is invalid.');

    const vault = createEmptyVaultData(parseProfile(fixture));
    vault.applications.push({
      id: 'application-1',
      employer: 'Example Company',
      role: 'Engineer',
      url: '',
      ats: 'Manual',
      status: 'draft',
      resumeId: 'missing-resume',
      createdAt: '2026-12-22T12:00:00.000Z',
      confirmedSubmittedAt: '',
      notes: '',
    });
    expect(() => parseVaultData(vault)).toThrow('Application records must reference a saved resume.');
  });

  it('requires explicit confirmation timestamps for submitted tracker records', () => {
    const vault = createEmptyVaultData(parseProfile(fixture));
    vault.applications.push({
      id: 'application-1',
      employer: 'Example Company',
      role: 'Engineer',
      url: 'https://example.com/careers?session=secret#form',
      ats: 'Workday',
      status: 'submitted',
      resumeId: '',
      createdAt: '2026-12-22T12:00:00.000Z',
      confirmedSubmittedAt: '',
      notes: '',
    });
    expect(() => parseVaultData(vault)).toThrow('Submitted applications require an explicit confirmation timestamp.');
  });

  it('strips query strings and fragments from saved application URLs', () => {
    expect(normalizeApplicationUrl('https://example.com/apply?session=secret#form'))
      .toBe('https://example.com/apply');
    expect(() => normalizeApplicationUrl('javascript:alert(1)'))
      .toThrow('Application URL must use http or https.');
    expect(() => normalizeApplicationUrl('https://user:secret@example.com/apply'))
      .toThrow('Application URL must not contain login credentials.');
  });
});
