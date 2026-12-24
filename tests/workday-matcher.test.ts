import { describe, expect, it } from 'vitest';
import fixture from './fixtures/profile.json';
import { parseProfile } from '../src/profile';
import {
  applicationScopeId,
  isScannablePageUrl,
  matchWorkdayFields,
  pageHostPermissionPattern,
  type ObservedWorkdayField,
} from '../src/workday/matcher';
import type { ApprovedAnswer } from '../src/vault-data';

const profile = parseProfile(fixture);
const verifiedAt = '2026-12-22T12:00:00.000Z';

function answer(overrides: Partial<ApprovedAnswer>): ApprovedAnswer {
  return {
    id: 'answer-1',
    question: 'How did you hear about us?',
    aliases: ['Where did you find this role?'],
    answerType: 'text',
    value: 'Company careers page',
    scope: 'global',
    scopeId: '',
    source: 'User entered',
    verifiedAt,
    stale: false,
    sensitive: false,
    ...overrides,
  };
}

function field(overrides: Partial<ObservedWorkdayField>): ObservedWorkdayField {
  return {
    id: 'field-1',
    label: 'Email Address',
    controlType: 'text',
    options: [],
    alreadyFilled: false,
    ...overrides,
  };
}

describe('Workday field matching', () => {
  it('proposes exact profile mappings and splits first and last name conservatively', () => {
    const decisions = matchWorkdayFields([
      field({ id: 'email', label: 'Email Address' }),
      field({ id: 'first', label: 'First Name' }),
      field({ id: 'last', label: 'Last Name' }),
      field({ id: 'preferred', label: 'Preferred Name' }),
    ], profile);

    expect(decisions.map(({ status, value }) => [status, value])).toEqual([
      ['ready', 'jordan@example.com'],
      ['ready', 'Jordan'],
      ['ready', 'Lee'],
      ['review', undefined],
    ]);
  });

  it('never proposes sensitive, prefilled, unknown, or incompatible answers', () => {
    const decisions = matchWorkdayFields([
      field({ id: 'visa', label: 'Will you now or in the future require visa sponsorship?' }),
      field({ id: 'filled-visa', label: 'Will you now or in the future require visa sponsorship?', alreadyFilled: true }),
      field({ id: 'salary', label: 'Desired salary' }),
      field({ id: 'disability', label: 'Do you need disability accommodations?' }),
      field({ id: 'consent', label: 'I agree to the application terms', controlType: 'checkbox' }),
      field({ id: 'existing', label: 'Email Address', alreadyFilled: true }),
      field({ id: 'unknown', label: 'How did you hear about us?' }),
      field({
        id: 'select',
        label: 'Email Address',
        controlType: 'select',
        options: [{ label: 'Work', value: 'work' }, { label: 'Personal', value: 'personal' }],
      }),
      field({ id: 'check', label: 'Email Address', controlType: 'checkbox' }),
    ], profile);

    expect(decisions.map(({ status }) => status)).toEqual([
      'sensitive',
      'already-filled',
      'sensitive',
      'sensitive',
      'sensitive',
      'already-filled',
      'review',
      'incompatible',
      'review',
    ]);
    expect(decisions.every(({ value }) => value === undefined)).toBe(true);
  });

  it('requires exact option compatibility for selects and radio groups', () => {
    const decisions = matchWorkdayFields([
      field({
        id: 'country',
        label: 'Country',
        controlType: 'select',
        options: [{ label: 'United States', value: 'US' }, { label: 'Canada', value: 'CA' }],
      }),
      field({
        id: 'city',
        label: 'City',
        controlType: 'radio',
        options: [{ label: 'San Francisco', value: 'sf' }, { label: 'Oakland', value: 'oak' }],
      }),
      field({
        id: 'skill',
        label: 'Technical Skills',
        controlType: 'checkbox',
        options: [{ label: 'TypeScript', value: 'typescript' }],
      }),
      field({
        id: 'unknown-skill',
        label: 'Technical Skills',
        controlType: 'checkbox',
        options: [{ label: 'Rust', value: 'rust' }],
      }),
    ], profile);

    expect(decisions.map(({ status, value }) => [status, value])).toEqual([
      ['ready', 'US'],
      ['ready', 'sf'],
      ['ready', 'checked'],
      ['review', undefined],
    ]);
  });

  it('allows scanning normal career pages regardless of employer or ATS domain', () => {
    expect(isScannablePageUrl('https://acme.myworkdayjobs.com/en-US/careers')).toBe(true);
    expect(isScannablePageUrl('https://www.amazon.jobs/en/')).toBe(true);
    expect(isScannablePageUrl('https://careers.google.com/jobs/')).toBe(true);
    expect(isScannablePageUrl('https://careers.microsoft.com/v2/global/en/home')).toBe(true);
    expect(isScannablePageUrl('http://localhost:5173/careers')).toBe(true);
    expect(isScannablePageUrl('chrome://extensions')).toBe(false);
    expect(isScannablePageUrl('file:///Users/example/application.html')).toBe(false);
    expect(isScannablePageUrl('https://user:password@example.com/careers')).toBe(false);
    expect(isScannablePageUrl('not a url')).toBe(false);
  });

  it('requests host access only for the current HTTP or HTTPS site', () => {
    expect(pageHostPermissionPattern('https://careers.example.com/jobs/123'))
      .toBe('https://careers.example.com/*');
    expect(pageHostPermissionPattern('http://localhost:5173/careers'))
      .toBe('http://localhost/*');
    expect(() => pageHostPermissionPattern('chrome://extensions')).toThrow(
      'Site access can be requested only for a regular HTTP or HTTPS webpage.',
    );
  });

  it('matches exact approved wording or aliases with employer-over-global scope', () => {
    const fields = [
      field({ id: 'alias', label: 'Where did you find this role?' }),
      field({ id: 'employer', label: 'How did you hear about us?' }),
      field({ id: 'other-employer', label: 'How did you hear about us?' }),
    ];
    const answers = [
      answer({ value: 'General answer' }),
      answer({ id: 'employer-answer', value: 'Referral', scope: 'employer', scopeId: 'acme.myworkdayjobs.com' }),
    ];
    const decisions = matchWorkdayFields(fields, profile, answers, {
      employerHost: 'acme.myworkdayjobs.com',
    });

    expect(decisions.map(({ status, value }) => [status, value])).toEqual([
      ['ready', 'Referral'],
      ['ready', 'Referral'],
      ['ready', 'Referral'],
    ]);
    const otherEmployer = matchWorkdayFields([fields[1]!], profile, answers, {
      employerHost: 'other.myworkdayjobs.com',
    });
    expect(otherEmployer[0]).toMatchObject({ status: 'ready', value: 'General answer' });
  });

  it('does not auto-fill stale, sensitive, conflicting, or incompatible saved answers', () => {
    const fields = [
      field({ id: 'stale', label: 'When could you start?' }),
      field({ id: 'sensitive', label: 'Preferred pronouns' }),
      field({ id: 'conflict', label: 'Where did you find this role?' }),
      field({
        id: 'option-mismatch',
        label: 'Application source',
        controlType: 'select',
        options: [{ label: 'Search engine', value: 'search' }],
      }),
    ];
    const answers = [
      answer({ id: 'stale-answer', question: 'When could you start?', aliases: [], stale: true }),
      answer({ id: 'sensitive-answer', question: 'Preferred pronouns', aliases: [], sensitive: true }),
      answer({ id: 'conflict-one', question: 'Where did you find this role?', aliases: [], scope: 'employer', scopeId: 'acme.myworkdayjobs.com', value: 'Referral' }),
      answer({ id: 'conflict-two', question: 'Where did you find this role?', aliases: [], scope: 'employer', scopeId: 'acme.myworkdayjobs.com', value: 'Search engine' }),
      answer({ id: 'option-answer', question: 'Application source', aliases: [], answerType: 'single-select', value: 'Company careers page' }),
    ];
    const decisions = matchWorkdayFields(fields, profile, answers, {
      employerHost: 'acme.myworkdayjobs.com',
    });

    expect(decisions.map(({ status }) => status)).toEqual(['stale', 'sensitive', 'conflict', 'incompatible']);
    expect(decisions.every(({ value }) => value === undefined)).toBe(true);
  });

  it('does not use answers saved for another application scope', async () => {
    const currentApplicationId = await applicationScopeId('https://acme.myworkdayjobs.com/en-US/careers/job-456?session=private');
    const decisions = matchWorkdayFields(
      [field({ label: 'How did you hear about us?' })],
      profile,
      [answer({ scope: 'application', scopeId: 'a'.repeat(64) })],
      { employerHost: 'acme.myworkdayjobs.com', applicationId: currentApplicationId },
    );
    expect(decisions[0]?.status).toBe('review');
    expect(decisions[0]?.value).toBeUndefined();
  });

  it('creates stable application scopes without including query or fragment data', async () => {
    const first = await applicationScopeId('https://acme.myworkdayjobs.com/job/123?session=secret#form');
    const same = await applicationScopeId('https://acme.myworkdayjobs.com/job/123?other=value');
    const other = await applicationScopeId('https://acme.myworkdayjobs.com/job/456');
    expect(first).toMatch(/^[a-f\d]{64}$/);
    expect(same).toBe(first);
    expect(other).not.toBe(first);
    const nonWorkdayScope = await applicationScopeId('https://careers.example.com/job/123');
    expect(nonWorkdayScope).toMatch(/^[a-f\d]{64}$/);
  });
});
