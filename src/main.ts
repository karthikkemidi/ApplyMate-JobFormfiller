import './styles.css';
import {
  createVault,
  decryptResumeFile,
  encryptResumeFile,
  MAX_BACKUP_BYTES,
  MAX_RESUMES,
  parseBackup,
  unlockVault,
  unlockVaultWithKey,
  updateVaultData,
  type UnlockedVault,
  type VaultEnvelope,
} from './crypto';
import {
  createEmptyProfile,
  validateProfile,
  parseProfile,
  type Education,
  type Experience,
  type Profile,
  type ProfileLink,
} from './profile';
import { renderAnswerPanel, renderApplicationPanel, renderResumePanel } from './data-panels';
import {
  normalizeApplicationUrl,
  parseAnswer,
  parseVaultData,
  type ApplicationRecord,
  type ApplicationStatus,
  type VaultData,
} from './vault-data';
import {
  deleteDeviceKey,
  deleteVault,
  loadDeviceKey,
  loadVault,
  saveDeviceKey,
  saveVault,
  VaultConflictError,
} from './storage';

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const app = getApp();
const deviceSession = new BroadcastChannel('applymate-device-session');

let storedEnvelope: VaultEnvelope | null = null;
let unlocked: UnlockedVault | null = null;
let pendingRestore: UnlockedVault | null = null;
let lockTimer: number | undefined;
let deviceRemembered = false;
let toastTimer: number | undefined;

void initialize();
deviceSession.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.data !== 'lock') return;
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  storedEnvelope = null;
  unlocked = null;
  pendingRestore = null;
  deviceRemembered = false;
  void loadVault().then((envelope) => {
    storedEnvelope = envelope;
    render();
    showMessage(null, 'Vault locked from another Application Autofiller page.');
  }).catch((error: unknown) => renderFatal(error));
});

async function initialize(): Promise<void> {
  try {
    storedEnvelope = await loadVault();
    if (storedEnvelope) {
      const deviceKey = await loadDeviceKey();
      if (deviceKey) {
        try {
          unlocked = await unlockVaultWithKey(storedEnvelope, deviceKey);
          deviceRemembered = true;
          render();
          showMessage(null, 'Vault opened on this Chrome profile.');
          return;
        } catch {
          await deleteDeviceKey();
          deviceSession.postMessage('lock');
          deviceRemembered = false;
          render();
          showMessage(null, 'The remembered key could not open this vault. Enter your passphrase to unlock it.', true);
          return;
        }
      }
    }
    render();
  } catch (error) {
    renderFatal(error);
  }
}

function render(): void {
  if (unlocked) {
    renderProfile(unlocked.data);
  } else {
    renderGate(storedEnvelope !== null);
  }
}

function renderGate(hasVault: boolean): void {
  app.innerHTML = `
    <div class="gate-layout">
      ${renderBrand()}
      <main class="gate-card">
        <div class="eyebrow">YOUR PRIVATE WORKSPACE</div>
        <h1>${hasVault ? 'Welcome back.' : 'A better place to begin.'}</h1>
        <p class="gate-copy">${hasVault
          ? 'Unlock your encrypted profile. You can remember this Chrome profile to skip the passphrase next time.'
          : 'Keep your job-search details together in an encrypted vault on this device.'}</p>
        ${hasVault ? renderUnlockForm() : renderCreateForm()}
        ${renderRestoreSection()}
        <p class="privacy-footnote"><span aria-hidden="true">●</span> Encrypted locally · No account · No network access</p>
      </main>
      <p class="gate-caption">Your profile belongs to you. Application Autofiller never submits an application.</p>
    </div>`;
}

function renderUnlockForm(): string {
  return `
    <form id="unlock-form" class="stack-form">
      <label for="unlock-passphrase">Vault passphrase</label>
      <input id="unlock-passphrase" name="passphrase" type="password" autocomplete="current-password" required autofocus />
      <p class="field-hint">The passphrase cannot be recovered if it is lost.</p>
      <label class="checkbox-field remember-device"><input name="rememberDevice" type="checkbox" checked /> Remember this Chrome profile</label>
      <button class="button button-primary" type="submit">Unlock profile <span aria-hidden="true">→</span></button>
      <button class="text-button" type="button" data-action="delete-vault">Delete local vault</button>
    </form>`;
}

function renderCreateForm(): string {
  return `
    <form id="create-form" class="stack-form">
      <label for="new-passphrase">Create a vault passphrase</label>
      <input id="new-passphrase" name="passphrase" type="password" autocomplete="new-password" minlength="6" required />
      <p class="field-hint">Use at least 6 characters. Application Autofiller remembers this Chrome profile by default; the passphrase is still needed to restore an encrypted backup.</p>
      <label for="confirm-passphrase">Confirm passphrase</label>
      <input id="confirm-passphrase" name="confirmPassphrase" type="password" autocomplete="new-password" minlength="6" required />
      <button class="button button-primary" type="submit">Create my private vault <span aria-hidden="true">→</span></button>
    </form>`;
}

function renderRestoreSection(): string {
  return `
    <details class="restore-details">
      <summary>Restore from an encrypted backup</summary>
      <form id="restore-form" class="restore-form">
        <label for="backup-file">Backup file</label>
        <input id="backup-file" name="backupFile" type="file" accept=".json,application/json" required />
        <label for="restore-passphrase">Backup passphrase</label>
        <input id="restore-passphrase" name="passphrase" type="password" autocomplete="current-password" required />
        <p class="field-hint">Your current vault will not change until you confirm the restore.</p>
        <button class="button button-secondary" type="submit">Validate backup</button>
      </form>
      <div id="restore-preview" class="restore-preview" hidden></div>
    </details>
    <div class="message" id="gate-message" role="status" aria-live="polite"></div>`;
}

function renderProfile(data: VaultData): void {
  const profile = data.profile;
  app.innerHTML = `
    <div class="workspace">
      <aside class="sidebar">
        ${renderBrand()}
        <div class="sidebar-caption">YOUR WORKSPACE</div>
        <a class="side-link side-link-active" href="#profile"><span class="side-icon">◫</span> Personal profile</a>
        <a class="side-link" href="#answers"><span class="side-icon">✳</span> Answer library</a>
        <a class="side-link" href="#resumes"><span class="side-icon">▤</span> Resumes</a>
        <a class="side-link" href="#tracker"><span class="side-icon">☷</span> Application tracker</a>
        <a class="side-link" href="#backup"><span class="side-icon">↗</span> Backup & restore</a>
        <div class="sidebar-bottom">
          <div class="vault-status"><span class="status-dot"></span><span><strong>Vault unlocked</strong><small>Stored on this device</small></span></div>
          <button class="text-button lock-button" type="button" data-action="lock">Lock & forget this device <span aria-hidden="true">↗</span></button>
        </div>
      </aside>
      <main class="main-content">
        <header class="page-header">
          <div><div class="eyebrow">YOUR FOUNDATION</div><h1>Personal profile</h1><p>Keep your details ready for the next opportunity.</p></div>
          <span class="local-badge"><span class="status-dot"></span> Private & local</span>
        </header>
        <div id="workspace-message" class="message workspace-message" role="status" aria-live="polite"></div>
        <div class="content-grid">
          <section class="profile-panel" id="profile">
            <div class="panel-heading"><div><span class="step-label">01 / PROFILE</span><h2>Tell us about yourself</h2><p>These details stay encrypted in your local vault.</p></div><span class="avatar">${escapeHtml(initials(profile.fullName))}</span></div>
            <div id="profile-message" class="message" role="status" aria-live="polite"></div>
            <form id="profile-form">
              ${renderPersonalFields(profile)}
              <div class="form-divider"></div>
              <div class="section-heading"><div><h3>Education</h3><p>Add your academic background.</p></div><button class="button button-small button-outline" type="button" data-action="add-education">＋ Add education</button></div>
              <div id="education-list" class="repeat-list">${profile.education.map(renderEducation).join('')}</div>
              <div class="form-divider"></div>
              <div class="section-heading"><div><h3>Experience</h3><p>Include your relevant roles and responsibilities.</p></div><button class="button button-small button-outline" type="button" data-action="add-experience">＋ Add experience</button></div>
              <div id="experience-list" class="repeat-list">${profile.experience.map(renderExperience).join('')}</div>
              <div class="form-divider"></div>
              <div class="section-heading"><div><h3>Skills & links</h3><p>Help keep your professional details in one place.</p></div></div>
              <div class="field-grid">
                <label class="field field-full">Skills <span class="optional">Separate with commas</span><input name="skills" value="${escapeHtml(profile.skills.join(', '))}" placeholder="Product strategy, SQL, user research" /></label>
              </div>
              <div class="section-heading link-heading"><div><h3>Professional links</h3><p>Portfolio, LinkedIn, GitHub, or other relevant links.</p></div><button class="button button-small button-outline" type="button" data-action="add-link">＋ Add link</button></div>
              <div id="link-list" class="repeat-list">${profile.links.map(renderLink).join('')}</div>
              <div class="form-footer"><span>Changes are saved only when you choose Save profile.</span><button class="button button-primary" type="submit">Save profile <span aria-hidden="true">→</span></button></div>
            </form>
          </section>
          <aside class="right-column">
            <section class="side-card progress-card">
              <div class="card-kicker">PROFILE READINESS <span>01</span></div>
              <h3>A strong start.</h3>
              <p>Your profile is the foundation for a more thoughtful application workflow.</p>
              <div class="readiness-track"><span style="width:${profileReadiness(profile)}%"></span></div>
              <div class="readiness-label"><span>Profile details</span><strong>${profileReadiness(profile)}%</strong></div>
              <div class="next-step"><span class="next-step-icon">02</span><span><small>INCLUDED</small><strong>Answer memory & review</strong></span></div>
            </section>
            <section class="side-card privacy-card"><div class="privacy-icon">✳</div><h3>Your information stays yours.</h3><p>Your profile is encrypted before it is saved. Application Autofiller does not send your information to a server.</p><a href="#backup">Manage your backup <span aria-hidden="true">→</span></a></section>
            <section class="side-card danger-card"><div><h3>Delete local data</h3><p>Permanently remove your encrypted vault from this browser.</p></div><button class="button button-danger-outline" type="button" data-action="delete-vault">Delete</button></section>
          </aside>
        </div>
        ${renderAnswerPanel(data.answers)}
        ${renderResumePanel(data.resumes, data.activeResumeId)}
        ${renderApplicationPanel(data.applications, data.resumes)}
        <section class="backup-panel" id="backup">
          <div class="backup-copy"><span class="step-label">YOUR DATA, YOUR CONTROL</span><h2>Backup & restore</h2><p>Export an encrypted copy so you can recover your profile later. Keep your passphrase separate from the backup file.</p></div>
          <div class="backup-actions">
            <button class="button button-secondary" type="button" data-action="export-backup">↓ Export encrypted backup</button>
            <details class="restore-details restore-inline">
              <summary>Restore a backup</summary>
              <form id="restore-form" class="restore-form">
                <label for="backup-file">Backup file</label>
                <input id="backup-file" name="backupFile" type="file" accept=".json,application/json" required />
                <label for="restore-passphrase">Backup passphrase</label>
                <input id="restore-passphrase" name="passphrase" type="password" autocomplete="current-password" required />
                <p class="field-hint">The current vault is not changed until you confirm.</p>
                <button class="button button-secondary" type="submit">Validate backup</button>
              </form>
              <div id="restore-preview" class="restore-preview" hidden></div>
            </details>
          </div>
        </section>
        <footer class="page-footer">Application Autofiller <span>·</span> Your next step, on your terms.</footer>
      </main>
    </div>`;
  hydrateProfileForm(profile);
  updateAnswerScopeInput();
  resetIdleLock();
}

function renderPersonalFields(profile: Profile): string {
  return `
    <div class="section-heading"><div><h3>Personal details</h3><p>Use the information you are comfortable sharing.</p></div></div>
    <div class="field-grid">
      <label class="field">Full name <span class="required">*</span><input name="fullName" value="${escapeHtml(profile.fullName)}" autocomplete="name" maxlength="120" required /></label>
      <label class="field">Email address <span class="required">*</span><input name="email" type="email" value="${escapeHtml(profile.email)}" autocomplete="email" maxlength="254" required /></label>
      <label class="field">Phone number <span class="optional">Optional</span><input name="phone" type="tel" value="${escapeHtml(profile.phone)}" autocomplete="tel" maxlength="40" /></label>
      <label class="field">City <span class="optional">Optional</span><input name="city" value="${escapeHtml(profile.location.city)}" autocomplete="address-level2" maxlength="100" /></label>
      <label class="field">State / region <span class="optional">Optional</span><input name="region" value="${escapeHtml(profile.location.region)}" autocomplete="address-level1" maxlength="100" /></label>
      <label class="field">Country <span class="optional">Optional</span><input name="country" value="${escapeHtml(profile.location.country)}" autocomplete="country-name" maxlength="100" /></label>
    </div>`;
}

function renderEducation(entry: Education): string {
  return `<fieldset class="repeat-card" data-education-item data-entry-id="${escapeHtml(entry.id)}">
    <legend>Education</legend><button class="remove-button" type="button" data-action="remove-entry" aria-label="Remove education">×</button>
    <div class="field-grid">
      <label class="field">Institution<input name="institution" value="${escapeHtml(entry.institution)}" maxlength="160" /></label>
      <label class="field">Degree / credential<input name="credential" value="${escapeHtml(entry.credential)}" maxlength="120" /></label>
      <label class="field">Field of study<input name="fieldOfStudy" value="${escapeHtml(entry.fieldOfStudy)}" maxlength="120" /></label>
      <label class="field">Start date<input name="startDate" value="${escapeHtml(entry.startDate)}" placeholder="e.g. Aug 2020" maxlength="20" /></label>
      <label class="field">End date<input name="endDate" value="${escapeHtml(entry.endDate)}" placeholder="e.g. May 2024" maxlength="20" /></label>
      <label class="field field-full">Details<textarea name="details" rows="2" maxlength="2000">${escapeHtml(entry.details)}</textarea></label>
    </div></fieldset>`;
}

function renderExperience(entry: Experience): string {
  return `<fieldset class="repeat-card" data-experience-item data-entry-id="${escapeHtml(entry.id)}">
    <legend>Experience</legend><button class="remove-button" type="button" data-action="remove-entry" aria-label="Remove experience">×</button>
    <div class="field-grid">
      <label class="field">Employer<input name="employer" value="${escapeHtml(entry.employer)}" maxlength="160" /></label>
      <label class="field">Job title<input name="title" value="${escapeHtml(entry.title)}" maxlength="160" /></label>
      <label class="field">Location<input name="location" value="${escapeHtml(entry.location)}" maxlength="160" /></label>
      <label class="field">Start date<input name="startDate" value="${escapeHtml(entry.startDate)}" placeholder="e.g. Jun 2022" maxlength="20" /></label>
      <label class="field">End date<input name="endDate" value="${escapeHtml(entry.endDate)}" placeholder="e.g. Present" maxlength="20" /></label>
      <label class="field field-full">Details<textarea name="details" rows="3" maxlength="2000">${escapeHtml(entry.details)}</textarea></label>
    </div></fieldset>`;
}

function renderLink(entry: ProfileLink): string {
  return `<fieldset class="repeat-card link-card" data-link-item data-entry-id="${escapeHtml(entry.id)}">
    <legend>Professional link</legend><button class="remove-button" type="button" data-action="remove-entry" aria-label="Remove link">×</button>
    <div class="field-grid">
      <label class="field">Label<input name="label" value="${escapeHtml(entry.label)}" placeholder="e.g. LinkedIn" maxlength="80" /></label>
      <label class="field">URL<input name="url" type="url" value="${escapeHtml(entry.url)}" placeholder="https://" maxlength="2048" /></label>
    </div></fieldset>`;
}

function hydrateProfileForm(profile: Profile): void {
  const form = document.querySelector<HTMLFormElement>('#profile-form');
  if (!form) return;
  form.dataset.profileId = profile.id;
}

app.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  void handleSubmit(form);
});

app.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLElement>('[data-action]');
  if (!button) return;
  void handleAction(button);
});

app.addEventListener('input', resetIdleLock);
app.addEventListener('pointerdown', resetIdleLock);
app.addEventListener('keydown', resetIdleLock);
app.addEventListener('change', (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.name === 'scope') updateAnswerScopeInput();
});

async function handleSubmit(form: HTMLFormElement): Promise<void> {
  const data = new FormData(form);
  const message = document.querySelector<HTMLElement>(
    form.id === 'profile-form' ? '#profile-message' : unlocked ? '#workspace-message' : '#gate-message',
  );
  try {
    if (form.id === 'create-form') {
      const passphrase = String(data.get('passphrase') ?? '');
      if (passphrase !== String(data.get('confirmPassphrase') ?? '')) {
        showMessage(message, 'Those passphrases do not match.', true);
        return;
      }
      const created = await createVault(createEmptyProfile(), passphrase);
      await saveVault(created.envelope, null);
      storedEnvelope = created.envelope;
      unlocked = created;
      try {
        await saveDeviceKey(created.key);
        deviceRemembered = true;
      } catch (error) {
        deviceRemembered = false;
        render();
        showMessage(null, `Vault created, but this Chrome profile could not be remembered: ${errorMessage(error)}`, true);
        return;
      }
      render();
      showMessage(document.querySelector('#profile-message'), 'Your encrypted vault is ready. Add your details and save your profile.');
      return;
    }

    if (form.id === 'unlock-form') {
      if (!storedEnvelope) throw new Error('No local vault was found. Create a new vault or restore a backup.');
      const opened = await unlockVault(storedEnvelope, String(data.get('passphrase') ?? ''));
      if (readCheckbox(form, 'rememberDevice')) {
        await saveDeviceKey(opened.key);
        deviceRemembered = true;
      } else {
        await deleteDeviceKey();
        deviceRemembered = false;
        deviceSession.postMessage('lock');
      }
      unlocked = opened;
      render();
      showMessage(null, deviceRemembered ? 'Vault unlocked and remembered on this Chrome profile.' : 'Vault unlocked for this session only.');
      return;
    }

    if (form.id === 'profile-form') {
      if (!unlocked || !storedEnvelope) throw new Error('Unlock your vault before saving profile changes.');
      const profile = parseProfile(profileFromForm(form, unlocked.profile));
      const errors = validateProfile(profile);
      if (Object.keys(errors).length) {
        showMessage(message, Object.values(errors).join(' '), true);
        return;
      }
      const nextData = parseVaultData({ ...unlocked.data, profile });
      const envelope = await updateVaultData(nextData, storedEnvelope, unlocked.key, unlocked.attachments);
      await saveVault(envelope, storedEnvelope);
      storedEnvelope = envelope;
      unlocked = { ...unlocked, envelope, profile, data: nextData };
      renderProfile(nextData);
      showMessage(document.querySelector('#profile-message'), 'Profile saved securely on this device.');
      return;
    }

    if (form.id === 'answer-form') {
      if (!unlocked) throw new Error('Unlock your vault before managing approved answers.');
      const scope = readSelect(form, 'scope');
      const scopeId = readInput(form, 'scopeId').trim().toLowerCase();
      const answer = parseAnswer({
        id: readInput(form, 'recordId') || crypto.randomUUID(),
        question: readInput(form, 'question'),
        aliases: readInput(form, 'aliases').split('\n'),
        answerType: readSelect(form, 'answerType'),
        value: readInput(form, 'value'),
        scope,
        scopeId: scope === 'global' ? '' : scopeId,
        source: 'User approved in answer library',
        verifiedAt: new Date().toISOString(),
        stale: false,
        sensitive: readCheckbox(form, 'sensitive'),
      });
      const answers = [...unlocked.data.answers.filter((record) => record.id !== answer.id), answer];
      await saveData({ ...unlocked.data, answers }, 'Approved answer saved in your encrypted vault.');
      return;
    }

    if (form.id === 'resume-form') {
      if (!unlocked) throw new Error('Unlock your vault before managing resume files.');
      if (unlocked.data.resumes.length >= MAX_RESUMES) throw new Error(`A maximum of ${MAX_RESUMES} resumes can be saved.`);
      const file = data.get('resumeFile');
      if (!(file instanceof File) || file.size < 1) throw new Error('Choose a PDF or DOCX resume file.');
      const encrypted = await encryptResumeFile(file, unlocked.key);
      const label = readInput(form, 'label').trim();
      const record = { ...encrypted.record, label: label || encrypted.record.label };
      const nextData = {
        ...unlocked.data,
        resumes: [...unlocked.data.resumes, record],
        activeResumeId: unlocked.data.activeResumeId || record.id,
      };
      await saveDataWithAttachments(
        nextData,
        [...unlocked.attachments, encrypted.attachment],
        'Resume encrypted and saved on this device.',
      );
      return;
    }

    if (form.id === 'application-form') {
      if (!unlocked) throw new Error('Unlock your vault before managing application records.');
      const existingId = readInput(form, 'recordId');
      const status = readSelect(form, 'status');
      if (!isApplicationStatus(status)) throw new Error('Choose a valid application status.');
      const confirmed = readCheckbox(form, 'confirmSubmitted');
      if (status === 'submitted' && !confirmed) {
        throw new Error('Confirm that you personally submitted this application before saving this status.');
      }
      const existing = unlocked.data.applications.find((record) => record.id === existingId);
      const resumeId = readInput(form, 'resumeId');
      if (resumeId && !unlocked.data.resumes.some((resume) => resume.id === resumeId)) {
        throw new Error('Choose a saved resume version.');
      }
      const application: ApplicationRecord = {
        id: existingId || crypto.randomUUID(),
        employer: readInput(form, 'employer').trim(),
        role: readInput(form, 'role').trim(),
        url: normalizeApplicationUrl(readInput(form, 'url').trim()),
        ats: 'Manual',
        status,
        resumeId,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        confirmedSubmittedAt: status === 'submitted'
          ? existing?.confirmedSubmittedAt || new Date().toISOString()
          : '',
        notes: readInput(form, 'notes').trim(),
      };
      const applications = [...unlocked.data.applications.filter((record) => record.id !== application.id), application];
      await saveData({ ...unlocked.data, applications }, 'Application record saved in your encrypted vault.');
      return;
    }

    if (form.id === 'restore-form') {
      pendingRestore = null;
      const previousPreview = document.querySelector<HTMLElement>('#restore-preview');
      if (previousPreview) {
        previousPreview.hidden = true;
        previousPreview.replaceChildren();
      }
      const file = data.get('backupFile');
      if (!(file instanceof File)) throw new Error('Choose an Application Autofiller backup file.');
      if (file.size > MAX_BACKUP_BYTES) throw new Error(`Backup files must be ${Math.round(MAX_BACKUP_BYTES / (1024 * 1024))} MB or smaller.`);
      const envelope = parseBackup(await file.text());
      const restored = await unlockVault(envelope, String(data.get('passphrase') ?? ''));
      pendingRestore = restored;
      showRestorePreview(restored);
    }
  } catch (error) {
    if (error instanceof VaultConflictError) {
      try {
        await recoverFromVaultConflict();
      } catch (recoveryError) {
        renderFatal(recoveryError);
      }
      return;
    }
    showMessage(message, errorMessage(error), true);
  }
}

async function handleAction(button: HTMLElement): Promise<void> {
  const action = button.dataset.action;
  try {
    if (action === 'lock') {
      await lockVault();
      return;
    }
    if (action === 'retry') {
      await initialize();
      return;
    }
    if (action === 'delete-vault') {
      if (!window.confirm('Permanently delete the encrypted Application Autofiller vault from this browser? This cannot be undone.')) return;
      await deleteVault();
      deviceSession.postMessage('lock');
      storedEnvelope = null;
      unlocked = null;
      pendingRestore = null;
      deviceRemembered = false;
      render();
      showMessage(document.querySelector('#gate-message'), 'Local vault deleted.');
      return;
    }
    if (action === 'export-backup') {
      const envelope = await loadVault();
      if (!envelope) throw new Error('There is no saved vault to export.');
      downloadBackup(envelope);
      showMessage(document.querySelector('#profile-message'), 'Encrypted backup downloaded. Keep it and your passphrase separate.');
      return;
    }
    if (action === 'confirm-restore') {
      if (!pendingRestore) throw new Error('Validate a backup before restoring it.');
      if (!window.confirm('Replace the current local vault with this backup? This cannot be undone.')) return;
      await saveVault(pendingRestore.envelope, storedEnvelope);
      deviceSession.postMessage('lock');
      storedEnvelope = pendingRestore.envelope;
      unlocked = pendingRestore;
      pendingRestore = null;
      try {
        await saveDeviceKey(unlocked.key);
        deviceRemembered = true;
      } catch (error) {
        deviceRemembered = false;
        render();
        showMessage(null, `Backup restored, but this Chrome profile could not be remembered: ${errorMessage(error)}`, true);
        return;
      }
      render();
      showMessage(document.querySelector('#profile-message'), 'Backup restored. Review your profile before continuing.');
      return;
    }
    if (action === 'cancel-restore') {
      pendingRestore = null;
      const preview = document.querySelector<HTMLElement>('#restore-preview');
      if (preview) {
        preview.hidden = true;
        preview.replaceChildren();
      }
    }
    if (action === 'add-education') addEntry('education-list', renderEducation, emptyEducation());
    if (action === 'add-experience') addEntry('experience-list', renderExperience, emptyExperience());
    if (action === 'add-link') addEntry('link-list', renderLink, { id: crypto.randomUUID(), label: '', url: '' });
    if (action === 'remove-entry') button.closest('fieldset')?.remove();
    if (action === 'edit-answer') editAnswer(button.dataset.id);
    if (action === 'cancel-answer-edit') resetEditor('answer-form', 'answer-editor-title', '＋ Add an approved answer');
    if (action === 'toggle-answer-stale') await toggleAnswerStale(button.dataset.id);
    if (action === 'delete-answer') await deleteAnswer(button.dataset.id);
    if (action === 'activate-resume') await activateResume(button.dataset.id);
    if (action === 'download-resume') await downloadResume(button.dataset.id);
    if (action === 'delete-resume') await deleteResume(button.dataset.id);
    if (action === 'edit-application') editApplication(button.dataset.id);
    if (action === 'cancel-application-edit') resetEditor('application-form', 'application-editor-title', '＋ Track an application');
    if (action === 'delete-application') await deleteApplication(button.dataset.id);
  } catch (error) {
    if (error instanceof VaultConflictError) {
      try {
        await recoverFromVaultConflict();
      } catch (recoveryError) {
        renderFatal(recoveryError);
      }
      return;
    }
    const message = document.querySelector<HTMLElement>(unlocked ? '#workspace-message' : '#gate-message');
    showMessage(message, errorMessage(error), true);
  }
}

async function recoverFromVaultConflict(): Promise<void> {
  storedEnvelope = await loadVault();
  unlocked = null;
  pendingRestore = null;
  deviceRemembered = false;
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  render();
  showMessage(
    document.querySelector('#gate-message'),
    'The vault changed in another Application Autofiller window. Your unsaved changes were not written. Unlock the latest saved vault to continue.',
    true,
  );
}

async function saveData(data: VaultData, successMessage: string): Promise<void> {
  if (!unlocked || !storedEnvelope) throw new Error('Unlock your vault before changing saved data.');
  const validData = parseVaultData(data);
  const envelope = await updateVaultData(validData, storedEnvelope, unlocked.key, unlocked.attachments);
  await saveVault(envelope, storedEnvelope);
  storedEnvelope = envelope;
  unlocked = { ...unlocked, envelope, profile: validData.profile, data: validData };
  renderProfile(validData);
  showMessage(document.querySelector('#workspace-message'), successMessage);
}

function editAnswer(id: string | undefined): void {
  if (!id || !unlocked) throw new Error('Choose a saved answer to edit.');
  const answer = unlocked.data.answers.find((record) => record.id === id);
  const form = document.querySelector<HTMLFormElement>('#answer-form');
  const editor = document.querySelector<HTMLDetailsElement>('#answer-editor');
  if (!answer || !form || !editor) throw new Error('The approved answer is no longer available.');
  setFormValue(form, 'recordId', answer.id);
  setFormValue(form, 'question', answer.question);
  setFormValue(form, 'aliases', answer.aliases.join('\n'));
  setFormValue(form, 'answerType', answer.answerType);
  setFormValue(form, 'value', answer.value);
  setFormValue(form, 'scope', answer.scope);
  setFormValue(form, 'scopeId', answer.scopeId);
  setFormChecked(form, 'sensitive', answer.sensitive);
  const title = document.querySelector<HTMLElement>('#answer-editor-title');
  if (title) title.textContent = 'Edit approved answer';
  editor.open = true;
  updateAnswerScopeInput();
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function toggleAnswerStale(id: string | undefined): Promise<void> {
  if (!id || !unlocked) throw new Error('Choose an approved answer.');
  const answers = unlocked.data.answers.map((answer) => answer.id === id
    ? { ...answer, stale: !answer.stale, verifiedAt: answer.stale ? new Date().toISOString() : answer.verifiedAt }
    : answer);
  await saveData({ ...unlocked.data, answers }, 'Answer review status updated.');
}

async function deleteAnswer(id: string | undefined): Promise<void> {
  if (!id || !unlocked) throw new Error('Choose an approved answer.');
  if (!window.confirm('Delete this approved answer? This cannot be undone.')) return;
  await saveData(
    { ...unlocked.data, answers: unlocked.data.answers.filter((answer) => answer.id !== id) },
    'Approved answer deleted.',
  );
}

async function activateResume(id: string | undefined): Promise<void> {
  if (!id || !unlocked?.data.resumes.some((resume) => resume.id === id)) {
    throw new Error('Choose a saved resume version.');
  }
  await saveData({ ...unlocked.data, activeResumeId: id }, 'Active resume version updated.');
}

async function downloadResume(id: string | undefined): Promise<void> {
  if (!id || !unlocked) throw new Error('Choose a saved resume version.');
  const resume = unlocked.data.resumes.find((candidate) => candidate.id === id);
  const attachment = unlocked.attachments.find((candidate) => candidate.id === id);
  if (!resume || !attachment) throw new Error('The encrypted resume file is missing.');
  const file = await decryptResumeFile(resume, attachment, unlocked.key);
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showMessage(document.querySelector('#workspace-message'), 'Resume decrypted for download. Choose it manually in the employer’s file picker.');
}

async function deleteResume(id: string | undefined): Promise<void> {
  if (!id || !unlocked) throw new Error('Choose a saved resume version.');
  const resume = unlocked.data.resumes.find((candidate) => candidate.id === id);
  if (!resume) throw new Error('This resume is no longer available.');
  const references = unlocked.data.applications.filter((application) => application.resumeId === id).length;
  const confirmation = references
    ? `Delete “${resume.label}”? ${references} tracked application(s) will no longer reference this resume.`
    : `Delete “${resume.label}”? This cannot be undone.`;
  if (!window.confirm(confirmation)) return;
  const resumes = unlocked.data.resumes.filter((candidate) => candidate.id !== id);
  const applications = unlocked.data.applications.map((application) =>
    application.resumeId === id ? { ...application, resumeId: '' } : application);
  const attachments = unlocked.attachments.filter((attachment) => attachment.id !== id);
  const nextData = {
    ...unlocked.data,
    resumes,
    activeResumeId: unlocked.data.activeResumeId === id
      ? resumes[0]?.id ?? ''
      : unlocked.data.activeResumeId,
    applications,
  };
  await saveDataWithAttachments(nextData, attachments, 'Resume deleted from the encrypted vault.');
}

function editApplication(id: string | undefined): void {
  if (!id || !unlocked) throw new Error('Choose an application record to edit.');
  const application = unlocked.data.applications.find((record) => record.id === id);
  const form = document.querySelector<HTMLFormElement>('#application-form');
  const editor = document.querySelector<HTMLDetailsElement>('#application-editor');
  if (!application || !form || !editor) throw new Error('This application record is no longer available.');
  setFormValue(form, 'recordId', application.id);
  setFormValue(form, 'employer', application.employer);
  setFormValue(form, 'role', application.role);
  setFormValue(form, 'url', application.url);
  setFormValue(form, 'status', application.status);
  setFormValue(form, 'resumeId', application.resumeId);
  setFormValue(form, 'notes', application.notes);
  setFormChecked(form, 'confirmSubmitted', application.status === 'submitted');
  const title = document.querySelector<HTMLElement>('#application-editor-title');
  if (title) title.textContent = 'Edit application record';
  editor.open = true;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function deleteApplication(id: string | undefined): Promise<void> {
  if (!id || !unlocked) throw new Error('Choose an application record.');
  if (!window.confirm('Delete this application record? This cannot be undone.')) return;
  await saveData(
    { ...unlocked.data, applications: unlocked.data.applications.filter((record) => record.id !== id) },
    'Application record deleted.',
  );
}

async function saveDataWithAttachments(
  data: VaultData,
  attachments: UnlockedVault['attachments'],
  successMessage: string,
): Promise<void> {
  if (!unlocked || !storedEnvelope) throw new Error('Unlock your vault before changing saved data.');
  const validData = parseVaultData(data);
  const envelope = await updateVaultData(validData, storedEnvelope, unlocked.key, attachments);
  await saveVault(envelope, storedEnvelope);
  storedEnvelope = envelope;
  unlocked = { ...unlocked, envelope, profile: validData.profile, data: validData, attachments };
  renderProfile(validData);
  showMessage(document.querySelector('#workspace-message'), successMessage);
}

function resetEditor(formId: string, titleId: string, titleText: string): void {
  const form = document.querySelector<HTMLFormElement>(`#${formId}`);
  if (!form) return;
  form.reset();
  const id = form.querySelector<HTMLInputElement>('input[name="recordId"]');
  if (id) id.value = '';
  const title = document.getElementById(titleId);
  if (title) title.textContent = titleText;
  form.closest('details')?.removeAttribute('open');
  updateAnswerScopeInput();
}

function updateAnswerScopeInput(): void {
  const form = document.querySelector<HTMLFormElement>('#answer-form');
  const scope = form?.elements.namedItem('scope');
  const scopeId = form?.elements.namedItem('scopeId');
  if (!(scope instanceof HTMLSelectElement) || !(scopeId instanceof HTMLInputElement)) return;
  scopeId.disabled = scope.value === 'global';
  scopeId.required = scope.value !== 'global';
  scopeId.placeholder = scope.value === 'application'
    ? '64-character ID generated by the Workday review popup'
    : 'Exact employer hostname, e.g. jobs.example.com';
}

function setFormValue(form: HTMLFormElement, name: string, value: string): void {
  const element = form.elements.namedItem(name);
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    element.value = value;
  }
}

function setFormChecked(form: HTMLFormElement, name: string, checked: boolean): void {
  const element = form.elements.namedItem(name);
  if (element instanceof HTMLInputElement && element.type === 'checkbox') element.checked = checked;
}

function readInput(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name);
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    return element.value;
  }
  return '';
}

function readSelect(form: HTMLFormElement, name: string): string {
  const element = form.elements.namedItem(name);
  if (!(element instanceof HTMLSelectElement)) throw new Error(`Choose a valid ${name}.`);
  return element.value;
}

function readCheckbox(form: HTMLFormElement, name: string): boolean {
  const element = form.elements.namedItem(name);
  return element instanceof HTMLInputElement && element.type === 'checkbox' && element.checked;
}

function isApplicationStatus(value: string): value is ApplicationStatus {
  return ['draft', 'in-progress', 'submitted', 'interview', 'assessment', 'offer', 'rejected', 'withdrawn']
    .includes(value);
}

function profileFromForm(form: HTMLFormElement, current: Profile): Profile {
  const data = new FormData(form);
  const read = (name: string) => String(data.get(name) ?? '').trim();
  const entryValue = (element: HTMLElement, name: string) =>
    element.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value.trim() ?? '';

  return {
    ...current,
    fullName: read('fullName'),
    email: read('email'),
    phone: read('phone'),
    location: { city: read('city'), region: read('region'), country: read('country') },
    education: Array.from(form.querySelectorAll<HTMLElement>('[data-education-item]'), (element) => ({
      id: element.dataset.entryId ?? crypto.randomUUID(),
      institution: entryValue(element, 'institution'),
      credential: entryValue(element, 'credential'),
      fieldOfStudy: entryValue(element, 'fieldOfStudy'),
      startDate: entryValue(element, 'startDate'),
      endDate: entryValue(element, 'endDate'),
      details: entryValue(element, 'details'),
    })),
    experience: Array.from(form.querySelectorAll<HTMLElement>('[data-experience-item]'), (element) => ({
      id: element.dataset.entryId ?? crypto.randomUUID(),
      employer: entryValue(element, 'employer'),
      title: entryValue(element, 'title'),
      location: entryValue(element, 'location'),
      startDate: entryValue(element, 'startDate'),
      endDate: entryValue(element, 'endDate'),
      details: entryValue(element, 'details'),
    })),
    skills: read('skills').split(',').map((skill) => skill.trim()).filter(Boolean),
    links: Array.from(form.querySelectorAll<HTMLElement>('[data-link-item]'), (element) => ({
      id: element.dataset.entryId ?? crypto.randomUUID(),
      label: entryValue(element, 'label'),
      url: entryValue(element, 'url'),
    })),
    updatedAt: new Date().toISOString(),
  };
}

function showRestorePreview(restored: UnlockedVault): void {
  const preview = document.querySelector<HTMLElement>('#restore-preview');
  if (!preview) throw new Error('Restore preview is unavailable.');
  const educationCount = restored.profile.education.length;
  const experienceCount = restored.profile.experience.length;
  preview.hidden = false;
  preview.innerHTML = `
    <div class="preview-check">✓</div>
    <strong>Backup validated</strong>
    <p><b>${escapeHtml(restored.profile.fullName || 'Unnamed profile')}</b><br />
      ${educationCount} education entries · ${experienceCount} experience entries<br />
      ${restored.data.answers.length} approved answers · ${restored.data.resumes.length} resumes · ${restored.data.applications.length} tracked applications</p>
    <div class="preview-actions">
      <button class="button button-primary" type="button" data-action="confirm-restore">Replace local vault</button>
      <button class="text-button" type="button" data-action="cancel-restore">Cancel</button>
    </div>`;
}

function downloadBackup(envelope: VaultEnvelope): void {
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `application-autofiller-backup-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function addEntry<T extends { id: string }>(
  listId: string,
  renderer: (entry: T) => string,
  entry: T,
): void {
  const list = document.getElementById(listId);
  if (!list) return;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = renderer(entry);
  const fieldset = wrapper.firstElementChild;
  if (!(fieldset instanceof HTMLFieldSetElement)) throw new Error('Could not add profile entry.');
  fieldset.dataset.entryId = entry.id;
  list.append(fieldset);
  fieldset.querySelector<HTMLInputElement>('input')?.focus();
}

function emptyEducation(): Education {
  return { id: crypto.randomUUID(), institution: '', credential: '', fieldOfStudy: '', startDate: '', endDate: '', details: '' };
}

function emptyExperience(): Experience {
  return { id: crypto.randomUUID(), employer: '', title: '', location: '', startDate: '', endDate: '', details: '' };
}

async function lockVault(): Promise<void> {
  await deleteDeviceKey();
  deviceSession.postMessage('lock');
  deviceRemembered = false;
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  unlocked = null;
  pendingRestore = null;
  render();
  showMessage(document.querySelector('#gate-message'), 'Vault locked and the remembered key removed. Enter your passphrase to unlock again.');
}

function resetIdleLock(): void {
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  if (!unlocked || deviceRemembered) return;
  lockTimer = window.setTimeout(() => {
    void lockVault().catch((error: unknown) => showMessage(null, errorMessage(error), true));
  }, IDLE_TIMEOUT_MS);
}

function renderBrand(): string {
  return `<a class="brand" href="options.html" aria-label="Application Autofiller home"><span class="brand-mark">A</span><span>Application Autofiller</span></a>`;
}

function renderFatal(error: unknown): void {
  app.innerHTML = `${renderBrand()}<main class="fatal-card"><h1>We couldn’t open your local vault.</h1><p>${escapeHtml(errorMessage(error))}</p><button class="button button-secondary" data-action="retry">Try again</button></main>`;
}

function getApp(): HTMLDivElement {
  const root = document.querySelector<HTMLDivElement>('#app');
  if (!root) throw new Error('Application Autofiller could not find its application root.');
  return root;
}

function showMessage(element: Element | null, message: string, isError = false): void {
  if (element) {
    element.textContent = '';
    element.classList.remove('message-error');
  }
  let toast = document.querySelector<HTMLDivElement>('#applymate-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'applymate-toast';
    toast.className = 'toast-notification';
    document.body.append(toast);
  }
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.setAttribute('role', isError ? 'alert' : 'status');
  toast.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  toast.hidden = false;
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast!.hidden = true;
  }, isError ? 6000 : 4000);
}

function profileReadiness(profile: Profile): number {
  const completed = [
    Boolean(profile.fullName.trim()),
    Boolean(profile.email.trim()),
    Boolean(profile.phone.trim()),
    Boolean(profile.location.city || profile.location.country),
    profile.education.length > 0,
    profile.experience.length > 0,
    profile.skills.length > 0,
    profile.links.length > 0,
  ].filter(Boolean).length;
  return Math.round((completed / 8) * 100);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || 'AM';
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}
