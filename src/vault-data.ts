import { parseProfile, type Profile } from './profile';

export type AnswerType = 'text' | 'boolean' | 'single-select' | 'multi-select';
export type AnswerScope = 'application' | 'employer' | 'global';
export type ApplicationStatus =
  | 'draft'
  | 'in-progress'
  | 'submitted'
  | 'interview'
  | 'assessment'
  | 'offer'
  | 'rejected'
  | 'withdrawn';

export interface ApprovedAnswer {
  id: string;
  question: string;
  aliases: string[];
  answerType: AnswerType;
  value: string;
  scope: AnswerScope;
  scopeId: string;
  source: string;
  verifiedAt: string;
  stale: boolean;
  sensitive: boolean;
}

export interface ResumeRecord {
  id: string;
  label: string;
  filename: string;
  mimeType: 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  size: number;
  createdAt: string;
}

export interface ApplicationRecord {
  id: string;
  employer: string;
  role: string;
  url: string;
  ats: string;
  status: ApplicationStatus;
  resumeId: string;
  createdAt: string;
  confirmedSubmittedAt: string;
  notes: string;
}

export interface VaultData {
  schemaVersion: 2;
  profile: Profile;
  answers: ApprovedAnswer[];
  resumes: ResumeRecord[];
  activeResumeId: string;
  applications: ApplicationRecord[];
}

const ANSWER_TYPES: AnswerType[] = ['text', 'boolean', 'single-select', 'multi-select'];
const ANSWER_SCOPES: AnswerScope[] = ['application', 'employer', 'global'];
const APPLICATION_STATUSES: ApplicationStatus[] = [
  'draft',
  'in-progress',
  'submitted',
  'interview',
  'assessment',
  'offer',
  'rejected',
  'withdrawn',
];

export function createEmptyVaultData(profile: Profile): VaultData {
  return {
    schemaVersion: 2,
    profile,
    answers: [],
    resumes: [],
    activeResumeId: '',
    applications: [],
  };
}

export function parseVaultData(value: unknown): VaultData {
  if (!isRecord(value) || value.schemaVersion !== 2
    || !Array.isArray(value.answers) || !Array.isArray(value.resumes)
    || typeof value.activeResumeId !== 'string' || !Array.isArray(value.applications)) {
    throw new Error('Vault data format is unsupported or invalid.');
  }

  const resumes = parseResumes(value.resumes);
  const answers = parseAnswers(value.answers);
  if (value.activeResumeId !== '' && !resumes.some((resume) => resume.id === value.activeResumeId)) {
    throw new Error('Active resume must reference a saved resume.');
  }
  const applications = parseApplications(value.applications);
  if (applications.some((application) =>
    application.resumeId !== '' && !resumes.some((resume) => resume.id === application.resumeId))) {
    throw new Error('Application records must reference a saved resume.');
  }
  assertUniqueIds(answers, 'approved answer');
  assertUniqueIds(resumes, 'resume');
  assertUniqueIds(applications, 'application');
  return {
    schemaVersion: 2,
    profile: parseProfile(value.profile),
    answers,
    resumes,
    activeResumeId: value.activeResumeId,
    applications,
  };
}

export function parseAnswer(value: unknown): ApprovedAnswer {
  if (!isRecord(value)
    || typeof value.id !== 'string' || !value.id.trim() || value.id.length > 100
    || typeof value.question !== 'string' || !value.question.trim() || value.question.length > 500
    || !Array.isArray(value.aliases) || value.aliases.length > 20
    || !value.aliases.every((alias) => typeof alias === 'string' && alias.trim().length <= 500)
    || !isAnswerType(value.answerType)
    || typeof value.value !== 'string' || !value.value.trim() || value.value.length > 2000
    || !isAnswerScope(value.scope)
    || typeof value.scopeId !== 'string' || value.scopeId.length > 300
    || typeof value.source !== 'string' || !value.source.trim() || value.source.length > 200
    || typeof value.verifiedAt !== 'string' || !Number.isFinite(Date.parse(value.verifiedAt))
    || typeof value.stale !== 'boolean' || typeof value.sensitive !== 'boolean') {
    throw new Error('Approved answer is invalid.');
  }

  if ((value.scope === 'global' && value.scopeId !== '')
    || (value.scope !== 'global' && !value.scopeId.trim())) {
    throw new Error('Approved answer scope is invalid.');
  }
  if (value.scope === 'employer' && !isHostname(value.scopeId)
    || value.scope === 'application' && !/^[a-f\d]{64}$/i.test(value.scopeId)) {
    throw new Error('Approved answer scope identifier is invalid.');
  }

  return {
    id: value.id,
    question: value.question.trim(),
    aliases: value.aliases.map((alias) => alias.trim()).filter(Boolean),
    answerType: value.answerType,
    value: value.value,
    scope: value.scope,
    scopeId: value.scopeId.trim().toLowerCase(),
    source: value.source.trim(),
    verifiedAt: value.verifiedAt,
    stale: value.stale,
    sensitive: value.sensitive,
  };
}

function parseAnswers(values: unknown[]): ApprovedAnswer[] {
  if (values.length > 500) throw new Error('Vault has too many approved answers.');
  return values.map(parseAnswer);
}

function parseResumes(values: unknown[]): ResumeRecord[] {
  if (values.length > 5) throw new Error('Vault has too many resume files.');
  return values.map((value) => {
    if (!isRecord(value)
      || typeof value.id !== 'string' || !value.id.trim() || value.id.length > 100
      || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 120
      || typeof value.filename !== 'string' || !value.filename.trim() || value.filename.length > 255
      || /[\\/\u0000-\u001f]/.test(value.filename)
      || (value.mimeType !== 'application/pdf'
        && value.mimeType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      || typeof value.size !== 'number' || !Number.isInteger(value.size) || value.size < 1 || value.size > 5 * 1024 * 1024
      || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) {
      throw new Error('Resume record is invalid.');
    }
    return {
      id: value.id,
      label: value.label.trim(),
      filename: value.filename,
      mimeType: value.mimeType,
      size: value.size,
      createdAt: value.createdAt,
    };
  });
}

function parseApplications(values: unknown[]): ApplicationRecord[] {
  if (values.length > 500) throw new Error('Vault has too many application records.');
  return values.map((value) => {
    if (!isRecord(value)
      || typeof value.id !== 'string' || !value.id.trim() || value.id.length > 100
      || typeof value.employer !== 'string' || !value.employer.trim() || value.employer.length > 160
      || typeof value.role !== 'string' || !value.role.trim() || value.role.length > 160
      || typeof value.url !== 'string' || value.url.length > 2048
      || typeof value.ats !== 'string' || value.ats.length > 80
      || !isApplicationStatus(value.status)
      || typeof value.resumeId !== 'string' || value.resumeId.length > 100
      || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
      || typeof value.confirmedSubmittedAt !== 'string'
      || (value.confirmedSubmittedAt !== '' && !Number.isFinite(Date.parse(value.confirmedSubmittedAt)))
      || typeof value.notes !== 'string' || value.notes.length > 4000) {
      throw new Error('Application record is invalid.');
    }
    if ((value.status === 'submitted') !== Boolean(value.confirmedSubmittedAt)) {
      throw new Error('Submitted applications require an explicit confirmation timestamp.');
    }
    return {
      id: value.id,
      employer: value.employer.trim(),
      role: value.role.trim(),
      url: normalizeApplicationUrl(value.url),
      ats: value.ats.trim(),
      status: value.status,
      resumeId: value.resumeId,
      createdAt: value.createdAt,
      confirmedSubmittedAt: value.confirmedSubmittedAt,
      notes: value.notes,
    };
  });
}

export function normalizeApplicationUrl(value: string): string {
  if (!value.trim()) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Application URL must use http or https.');
    }
    if (url.username || url.password) {
      throw new Error('Application URL must not contain login credentials.');
    }
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch (error) {
    if (error instanceof Error
      && ['Application URL must use http or https.', 'Application URL must not contain login credentials.'].includes(error.message)) {
      throw error;
    }
    throw new Error('Enter a valid application URL.');
  }
}

function isAnswerType(value: unknown): value is AnswerType {
  return typeof value === 'string' && ANSWER_TYPES.includes(value as AnswerType);
}

function isAnswerScope(value: unknown): value is AnswerScope {
  return typeof value === 'string' && ANSWER_SCOPES.includes(value as AnswerScope);
}

function isApplicationStatus(value: unknown): value is ApplicationStatus {
  return typeof value === 'string' && APPLICATION_STATUSES.includes(value as ApplicationStatus);
}

function isHostname(value: string): boolean {
  if (value.length > 253 || value !== value.trim() || value.includes('://')) return false;
  return value.split('.').every((label) =>
    label.length > 0 && label.length <= 63
      && /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label));
}

function assertUniqueIds(records: Array<{ id: string }>, kind: string): void {
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.id)) throw new Error(`Vault contains duplicate ${kind} IDs.`);
    ids.add(record.id);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
