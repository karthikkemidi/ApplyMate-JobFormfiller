import { describe, expect, it } from 'vitest';
import fixture from './fixtures/profile.json';
import { parseProfile, validateProfile } from '../src/profile';

describe('profile validation', () => {
  it('accepts a complete profile fixture', () => {
    const profile = parseProfile(fixture);
    expect(validateProfile(profile)).toEqual({});
    expect(profile.education).toHaveLength(1);
    expect(profile.experience).toHaveLength(1);
  });

  it('rejects missing required contact details and malformed URLs', () => {
    const profile = parseProfile({
      ...fixture,
      fullName: ' ',
      email: 'not-an-email',
      links: [{ id: 'bad-link', label: 'Portfolio', url: 'javascript:alert(1)' }],
    });
    expect(validateProfile(profile)).toMatchObject({
      fullName: expect.any(String),
      email: expect.any(String),
      links: expect.any(String),
    });
  });

  it('rejects malformed profile structures and oversized lists', () => {
    expect(() => parseProfile({ ...fixture, skills: 'TypeScript' })).toThrow('Profile lists are invalid.');
    expect(() => parseProfile({ ...fixture, education: Array(51).fill(fixture.education[0]) }))
      .toThrow('Profile has too many education entries.');
    expect(() => parseProfile({ ...fixture, fullName: 'J'.repeat(121) }))
      .toThrow('Profile name is invalid.');
  });
});
