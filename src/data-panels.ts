import type { ApprovedAnswer, ApplicationRecord, ApplicationStatus, ResumeRecord } from './vault-data';

const APPLICATION_STATUSES: Array<{ value: ApplicationStatus; label: string }> = [
  { value: 'draft', label: 'Draft' },
  { value: 'in-progress', label: 'In progress' },
  { value: 'submitted', label: 'Submitted (requires confirmation)' },
  { value: 'interview', label: 'Interview' },
  { value: 'assessment', label: 'Assessment' },
  { value: 'offer', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

export function renderAnswerPanel(answers: ApprovedAnswer[]): string {
  const records = answers.length
    ? answers.map(renderAnswer).join('')
    : '<p class="empty-state">No approved answers yet. Add an answer here or approve one from a Workday review.</p>';
  return `<section class="data-panel" id="answers">
    <div class="data-panel-heading"><div><span class="step-label">ANSWER LIBRARY</span><h2>Approved answers</h2><p>Only exact wording or aliases you explicitly approve can be reused. Sensitive answers are never auto-filled.</p></div><span class="count-pill">${answers.length} saved</span></div>
    <div class="data-list">${records}</div>
    <details class="editor-details" id="answer-editor">
      <summary><span id="answer-editor-title">＋ Add an approved answer</span></summary>
      <form class="data-form" id="answer-form">
        <input type="hidden" name="recordId" />
        <div class="field-grid">
          <label class="field field-full">Exact question wording <span class="required">*</span><input name="question" maxlength="500" required placeholder="Enter the question as shown on the form" /></label>
          <label class="field field-full">Approved aliases <span class="optional">Optional; only equivalent wording</span><textarea name="aliases" rows="2" maxlength="2000" placeholder="One equivalent wording per line"></textarea></label>
          <label class="field">Answer type<select name="answerType" required><option value="text">Text</option><option value="boolean">Yes / no</option><option value="single-select">Single choice</option><option value="multi-select">Multiple choice</option></select></label>
          <label class="field">Scope<select name="scope" required><option value="global">Reusable (all supported employers)</option><option value="employer">This employer</option><option value="application">This application</option></select></label>
          <label class="field field-full">Answer value <span class="required">*</span><textarea name="value" rows="2" maxlength="2000" required></textarea></label>
          <label class="field scope-id-field field-full">Scope identifier<input name="scopeId" maxlength="300" placeholder="Employer hostname or application ID" /></label>
          <label class="checkbox-field field-full"><input name="sensitive" type="checkbox" /> Sensitive or job-specific answer — always ask; never autofill</label>
        </div>
        <div class="data-form-footer"><button class="button button-primary" type="submit">Save approved answer</button><button class="text-button" type="button" data-action="cancel-answer-edit">Cancel</button></div>
      </form>
    </details>
  </section>`;
}

export function renderResumePanel(resumes: ResumeRecord[], activeResumeId: string): string {
  const records = resumes.length
    ? resumes.map((resume) => renderResume(resume, resume.id === activeResumeId)).join('')
    : '<p class="empty-state">No resumes saved. Add a PDF or DOCX; it is encrypted locally.</p>';
  return `<section class="data-panel" id="resumes">
    <div class="data-panel-heading"><div><span class="step-label">RESUME VERSIONS</span><h2>Your resumes</h2><p>Store multiple local versions. Application Autofiller will never attach a file automatically.</p></div><span class="count-pill">${resumes.length} / 5</span></div>
    <div class="data-list">${records}</div>
    <details class="editor-details">
      <summary>＋ Add a resume file</summary>
      <form class="data-form" id="resume-form">
        <div class="field-grid">
          <label class="field">Resume label <span class="optional">Optional</span><input name="label" maxlength="120" placeholder="e.g. Product Manager — 2026" /></label>
          <label class="field">PDF or DOCX file <span class="required">*</span><input name="resumeFile" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required /></label>
        </div>
        <p class="field-hint">Maximum 5 MB per file and 5 files total. Files are encrypted before saving.</p>
        <button class="button button-primary" type="submit">Encrypt and save resume</button>
      </form>
    </details>
    <p class="panel-note">To upload on an employer site, download the chosen resume and select it in that site's file picker. Browser security prevents Application Autofiller from selecting files for you.</p>
  </section>`;
}

export function renderApplicationPanel(
  applications: ApplicationRecord[],
  resumes: ResumeRecord[],
): string {
  const records = applications.length
    ? [...applications].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map((application) =>
      renderApplication(application, resumes)).join('')
    : '<p class="empty-state">No applications tracked. Add one after you start an application.</p>';
  const resumeOptions = [
    '<option value="">No resume selected</option>',
    ...resumes.map((resume) => `<option value="${escapeHtml(resume.id)}">${escapeHtml(resume.label)} — ${escapeHtml(resume.filename)}</option>`),
  ].join('');
  const statusOptions = APPLICATION_STATUSES.map((status) =>
    `<option value="${status.value}">${escapeHtml(status.label)}</option>`).join('');
  return `<section class="data-panel" id="tracker">
    <div class="data-panel-heading"><div><span class="step-label">APPLICATION TRACKER</span><h2>Application tracker</h2><p>Track roles manually. A record is never treated as submitted without your confirmation.</p></div><span class="count-pill">${applications.length} tracked</span></div>
    <div class="data-list">${records}</div>
    <details class="editor-details" id="application-editor">
      <summary><span id="application-editor-title">＋ Track an application</span></summary>
      <form class="data-form" id="application-form">
        <input type="hidden" name="recordId" />
        <div class="field-grid">
          <label class="field">Employer <span class="required">*</span><input name="employer" maxlength="160" required /></label>
          <label class="field">Role <span class="required">*</span><input name="role" maxlength="160" required /></label>
          <label class="field field-full">Job URL <span class="optional">Tracking parameters are removed</span><input name="url" type="url" maxlength="2048" placeholder="https://example.com/careers/job" /></label>
          <label class="field">Status<select name="status" required>${statusOptions}</select></label>
          <label class="field">Resume version<select name="resumeId">${resumeOptions}</select></label>
          <label class="field field-full">Notes<textarea name="notes" rows="3" maxlength="4000" placeholder="Private notes stored in your encrypted vault"></textarea></label>
          <label class="checkbox-field field-full"><input name="confirmSubmitted" type="checkbox" /> I personally submitted this application. Required only for the “Submitted” status.</label>
        </div>
        <div class="data-form-footer"><button class="button button-primary" type="submit">Save application</button><button class="text-button" type="button" data-action="cancel-application-edit">Cancel</button></div>
      </form>
    </details>
  </section>`;
}

function renderAnswer(answer: ApprovedAnswer): string {
  const scope = answer.scope === 'global' ? 'Reusable' : `${answer.scope}: ${answer.scopeId}`;
  return `<article class="data-record">
    <div class="record-copy"><div class="record-title">${escapeHtml(answer.question)} ${answer.stale ? '<span class="stale-pill">Needs review</span>' : ''} ${answer.sensitive ? '<span class="sensitive-pill">Sensitive</span>' : ''}</div>
      <p class="record-detail">${escapeHtml(answer.sensitive ? 'Answer hidden from automatic matching' : answer.value)}</p>
      <p class="record-meta">${escapeHtml(scope)} · Verified ${escapeHtml(answer.verifiedAt.slice(0, 10))}${answer.aliases.length ? ` · ${answer.aliases.length} approved aliases` : ''}</p></div>
    <div class="record-actions"><button class="button button-small button-outline" type="button" data-action="edit-answer" data-id="${escapeHtml(answer.id)}">Edit</button>
      <button class="text-button" type="button" data-action="toggle-answer-stale" data-id="${escapeHtml(answer.id)}">${answer.stale ? 'Verify now' : 'Mark stale'}</button>
      <button class="text-button danger-text" type="button" data-action="delete-answer" data-id="${escapeHtml(answer.id)}">Delete</button></div>
  </article>`;
}

function renderResume(resume: ResumeRecord, isActive: boolean): string {
  return `<article class="data-record">
    <div class="record-copy"><div class="record-title">${escapeHtml(resume.label)} ${isActive ? '<span class="active-pill">Active</span>' : ''}</div>
      <p class="record-detail">${escapeHtml(resume.filename)}</p>
      <p class="record-meta">${escapeHtml(resume.mimeType === 'application/pdf' ? 'PDF' : 'DOCX')} · ${formatBytes(resume.size)} · Added ${escapeHtml(resume.createdAt.slice(0, 10))}</p></div>
    <div class="record-actions">${isActive ? '' : `<button class="button button-small button-outline" type="button" data-action="activate-resume" data-id="${escapeHtml(resume.id)}">Make active</button>`}
      <button class="button button-small button-outline" type="button" data-action="download-resume" data-id="${escapeHtml(resume.id)}">Download</button>
      <button class="text-button danger-text" type="button" data-action="delete-resume" data-id="${escapeHtml(resume.id)}">Delete</button></div>
  </article>`;
}

function renderApplication(application: ApplicationRecord, resumes: ResumeRecord[]): string {
  const resume = resumes.find((candidate) => candidate.id === application.resumeId);
  const status = application.status === 'submitted'
    ? `Submitted · confirmed ${application.confirmedSubmittedAt.slice(0, 10)}`
    : APPLICATION_STATUSES.find((candidate) => candidate.value === application.status)?.label ?? application.status;
  return `<article class="data-record">
    <div class="record-copy"><div class="record-title">${escapeHtml(application.role)} <span class="application-status">${escapeHtml(status)}</span></div>
      <p class="record-detail">${escapeHtml(application.employer)}</p>
      <p class="record-meta">${application.url ? `<a href="${escapeHtml(application.url)}" target="_blank" rel="noreferrer">Open job page ↗</a> · ` : ''}${resume ? `Resume: ${escapeHtml(resume.label)} · ` : ''}Added ${escapeHtml(application.createdAt.slice(0, 10))}</p>
      ${application.notes ? `<p class="record-notes">${escapeHtml(application.notes)}</p>` : ''}</div>
    <div class="record-actions"><button class="button button-small button-outline" type="button" data-action="edit-application" data-id="${escapeHtml(application.id)}">Edit</button>
      <button class="text-button danger-text" type="button" data-action="delete-application" data-id="${escapeHtml(application.id)}">Delete</button></div>
  </article>`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character);
}
