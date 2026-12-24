import type { Profile } from '../profile';
import type { ApprovedAnswer } from '../vault-data';

export type WorkdayControlType = 'text' | 'select' | 'radio' | 'checkbox';

export interface WorkdayOption {
  label: string;
  value: string;
}

export interface ObservedWorkdayField {
  id: string;
  label: string;
  controlType: WorkdayControlType;
  nativeType?: string;
  options: WorkdayOption[];
  alreadyFilled: boolean;
}

export type WorkdayMatchStatus =
  | 'ready'
  | 'review'
  | 'sensitive'
  | 'already-filled'
  | 'incompatible'
  | 'stale'
  | 'conflict';

export interface WorkdayDecision extends ObservedWorkdayField {
  status: WorkdayMatchStatus;
  reason: string;
  value?: string;
}

const SENSITIVE_QUESTION =
  /\b(visa|sponsor(?:ship)?|work authorization|authori[sz](?:ed|ation).*work|eligible to work|right to work|work permit|citizen(?:ship)?|immigration|disabilit(?:y|ies)|accommodat\w*|veteran|military service|gender|pronouns|race|ethnic(?:ity)?|demographic|sexual orientation|religion|national origin|marital status|pregnan(?:t|cy)|salary|compensation|relocat(?:e|ion)|background check|criminal|social security|social insurance|ssn|tax id|date of birth|birth date|birthday|attest(?:ation)?|agreement|agree|consent|certif\w*|terms(?: and conditions)?|privacy policy|legally|age)\b/i;

const FIELD_ALIASES = new Map<string, keyof ProfileValues>([
  ['full name', 'fullName'],
  ['first name', 'firstName'],
  ['given name', 'firstName'],
  ['last name', 'lastName'],
  ['family name', 'lastName'],
  ['email', 'email'],
  ['email address', 'email'],
  ['phone', 'phone'],
  ['phone number', 'phone'],
  ['telephone', 'phone'],
  ['mobile phone', 'phone'],
  ['city', 'city'],
  ['city town', 'city'],
  ['state', 'region'],
  ['state province', 'region'],
  ['region', 'region'],
  ['country', 'country'],
  ['skills', 'skills'],
  ['technical skills', 'skills'],
]);

type ProfileValues = {
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  region: string;
  country: string;
  skills: string[];
};

export interface AnswerMatchContext {
  employerHost: string;
  applicationId?: string;
}

export function matchWorkdayFields(
  fields: ObservedWorkdayField[],
  profile: Profile,
  answers: ApprovedAnswer[] = [],
  context: AnswerMatchContext = { employerHost: '' },
): WorkdayDecision[] {
  const nameParts = profile.fullName.trim().split(/\s+/).filter(Boolean);
  const values: ProfileValues = {
    fullName: profile.fullName.trim(),
    firstName: nameParts[0] ?? '',
    lastName: nameParts.slice(1).join(' '),
    email: profile.email.trim(),
    phone: profile.phone.trim(),
    city: profile.location.city.trim(),
    region: profile.location.region.trim(),
    country: profile.location.country.trim(),
    skills: profile.skills.map((skill) => skill.trim()).filter(Boolean),
  };

  return fields.map((field) => {
    if (field.alreadyFilled) {
      return { ...field, status: 'already-filled', reason: 'Existing page value will not be overwritten.' };
    }
    if (SENSITIVE_QUESTION.test(`${field.label} ${field.options.map((option) => option.label).join(' ')}`)) {
      return { ...field, status: 'sensitive', reason: 'Sensitive or job-specific question; answer it yourself.' };
    }

    const profileDecision = matchProfileField(field, values);
    if (profileDecision.status === 'ready') return profileDecision;
    const answerDecision = matchApprovedAnswer(field, answers, context);
    if (answerDecision.status !== 'review') return answerDecision;
    return profileDecision.status === 'review' ? answerDecision : profileDecision;
  });
}

function matchProfileField(field: ObservedWorkdayField, values: ProfileValues): WorkdayDecision {
  const fieldKey = FIELD_ALIASES.get(normalizeText(field.label));
  if (!fieldKey) {
    return { ...field, status: 'review', reason: 'No exact, verified profile-field mapping.' };
  }
  if (field.controlType === 'checkbox') {
    const option = field.options[0];
    const isVerifiedSkill = fieldKey === 'skills' && option && values.skills.length > 0
      && values.skills.some((skill) => normalizeText(skill) === normalizeText(option.label)
        || normalizeText(skill) === normalizeText(option.value));
    if (isVerifiedSkill) {
      return { ...field, status: 'ready', value: 'checked', reason: 'Exact match to a saved profile skill.' };
    }
    return { ...field, status: 'review', reason: 'Checkbox answers are not inferred from profile details.' };
  }
  const value = values[fieldKey];
  if (typeof value !== 'string' || !value) {
    return { ...field, status: 'review', reason: 'No exact, verified profile-field mapping.' };
  }
  if (field.controlType === 'text') {
    return { ...field, status: 'ready', value, reason: 'Exact profile-field label match.' };
  }

  const option = field.options.find((candidate) =>
    candidate.value.length > 0 && (
      normalizeText(candidate.label) === normalizeText(value)
      || normalizeText(candidate.value) === normalizeText(value)));
  if (!option) {
    return {
      ...field,
      status: 'incompatible',
      reason: 'Profile value does not exactly match an available option.',
    };
  }
  return {
    ...field,
    status: 'ready',
    value: option.value,
    reason: 'Exact profile-field and option match.',
  };
}

function matchApprovedAnswer(
  field: ObservedWorkdayField,
  answers: ApprovedAnswer[],
  context: AnswerMatchContext,
): WorkdayDecision {
  const normalizedQuestion = normalizeText(field.label);
  const matching = answers.filter((answer) =>
    [answer.question, ...answer.aliases].some((text) => normalizeText(text) === normalizedQuestion));
  const inScope = matching.filter((answer) => {
    if (answer.scope === 'global') return true;
    if (answer.scope === 'employer') {
      return normalizeHost(answer.scopeId) === normalizeHost(context.employerHost);
    }
    return Boolean(context.applicationId) && answer.scopeId === context.applicationId;
  });
  if (!inScope.length) {
    return { ...field, status: 'review', reason: 'No exact, verified profile-field or approved-answer match.' };
  }
  if (inScope.some((answer) => answer.sensitive)) {
    return { ...field, status: 'sensitive', reason: 'This approved answer is marked sensitive; answer it yourself for this application.' };
  }

  const specificity = Math.max(...inScope.map((answer) => scopeRank(answer.scope)));
  const mostSpecific = inScope.filter((answer) => scopeRank(answer.scope) === specificity);
  if (mostSpecific.some((answer) => answer.stale)) {
    return { ...field, status: 'stale', reason: 'This approved answer is stale and needs verification.' };
  }

  const distinctValues = new Set(mostSpecific.map((answer) => `${answer.answerType}\u0000${answer.value}`));
  if (distinctValues.size > 1) {
    return { ...field, status: 'conflict', reason: 'Conflicting approved answers share this scope; review them before filling.' };
  }

  const answer = mostSpecific[0];
  if (!answer) {
    return { ...field, status: 'review', reason: 'No exact, verified profile-field or approved-answer match.' };
  }
  if (answer.answerType === 'text' && field.controlType === 'text') {
    return {
      ...field,
      status: 'ready',
      value: answer.value,
      reason: `Approved answer; verified ${answer.verifiedAt.slice(0, 10)}; ${scopeLabel(answer)} scope.`,
    };
  }
  if (answer.answerType === 'single-select' && (field.controlType === 'select' || field.controlType === 'radio')) {
    const option = field.options.find((candidate) =>
      normalizeText(candidate.label) === normalizeText(answer.value)
      || normalizeText(candidate.value) === normalizeText(answer.value));
    if (option && option.value) {
      return {
        ...field,
        status: 'ready',
        value: option.value,
        reason: `Approved answer; verified ${answer.verifiedAt.slice(0, 10)}; ${scopeLabel(answer)} scope.`,
      };
    }
    return { ...field, status: 'incompatible', reason: 'Approved answer does not exactly match an available option.' };
  }
  if (answer.answerType === 'boolean' && field.controlType === 'checkbox') {
    const value = normalizeText(answer.value);
    if (value === 'yes' || value === 'true') {
      return {
        ...field,
        status: 'ready',
        value: 'checked',
        reason: `Approved answer; verified ${answer.verifiedAt.slice(0, 10)}; ${scopeLabel(answer)} scope.`,
      };
    }
    if (value === 'no' || value === 'false') {
      return {
        ...field,
        status: 'ready',
        value: 'unchecked',
        reason: `Approved answer; verified ${answer.verifiedAt.slice(0, 10)}; ${scopeLabel(answer)} scope.`,
      };
    }
  }
  return { ...field, status: 'incompatible', reason: 'Approved answer type does not match this field.' };
}

function scopeRank(scope: ApprovedAnswer['scope']): number {
  return scope === 'application' ? 3 : scope === 'employer' ? 2 : 1;
}

function scopeLabel(answer: ApprovedAnswer): string {
  return answer.scope === 'global' ? 'reusable' : answer.scope;
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

export function isScannablePageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && Boolean(url.hostname)
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}

export function pageHostPermissionPattern(value: string): string {
  if (!isScannablePageUrl(value)) {
    throw new Error('Site access can be requested only for a regular HTTP or HTTPS webpage.');
  }
  const url = new URL(value);
  return `${url.protocol}//${url.hostname}/*`;
}

export async function applicationScopeId(value: string): Promise<string> {
  if (!isScannablePageUrl(value)) throw new Error('Application scope is available only on a scannable web page.');
  const url = new URL(value);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${url.origin}${url.pathname}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
