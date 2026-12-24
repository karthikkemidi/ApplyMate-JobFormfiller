import {
  decryptResumeFile,
  unlockVault,
  unlockVaultWithKey,
  updateVaultData,
  type UnlockedVault,
} from './crypto';
import {
  deleteDeviceKey,
  loadDeviceKey,
  loadVault,
  saveDeviceKey,
  saveVault,
  VaultConflictError,
} from './storage';
import {
  applicationScopeId,
  isScannablePageUrl,
  matchWorkdayFields,
  pageHostPermissionPattern,
  type WorkdayDecision,
} from './workday/matcher';
import { parseAnswer, type AnswerType, type ApprovedAnswer } from './vault-data';
import {
  discoverWorkdayFields,
  fillWorkdayFields,
  type WorkdayFillRequest,
  type WorkdayFillResult,
  type WorkdayPageScan,
} from './workday/page';

const IDLE_LOCK_MS = 15 * 60 * 1000;
requireElement<HTMLElement>('.popup');
const status = requireElement<HTMLElement>('#site-status');
const message = requireElement<HTMLElement>('#message');
const unlockForm = requireElement<HTMLFormElement>('#unlock-form');
const passphraseInput = requireElement<HTMLInputElement>('#passphrase');
const rememberDeviceInput = requireElement<HTMLInputElement>('#remember-device');
const scanButton = requireElement<HTMLButtonElement>('#scan-button');
const forgetDeviceButton = requireElement<HTMLButtonElement>('#forget-device');
const preview = requireElement<HTMLElement>('#preview');
const fieldList = requireElement<HTMLUListElement>('#field-list');
const fieldCount = requireElement<HTMLElement>('#field-count');
const fillButton = requireElement<HTMLButtonElement>('#fill-button');
const resumePanel = requireElement<HTMLElement>('#resume-panel');
const resumeSelect = requireElement<HTMLSelectElement>('#resume-select');
const downloadResumeButton = requireElement<HTMLButtonElement>('#download-resume');
const resumeHelp = requireElement<HTMLElement>('#resume-help');

let activeTabId: number | undefined;
let activeTabUrl: string | undefined;
let unlockedVault: UnlockedVault | null = null;
let decisions: WorkdayDecision[] = [];
let fillResults = new Map<string, WorkdayFillResult>();
let lockTimer: number | undefined;
let toastTimer: number | undefined;
let deviceRemembered = false;
let tabContextVersion = 0;
let tabListenersRegistered = false;
let activeWindowId: number | undefined;
const deviceSession = new BroadcastChannel('applymate-device-session');

void initialize();
deviceSession.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.data !== 'lock') return;
  unlockedVault = null;
  deviceRemembered = false;
  clearScannedPage();
  resumePanel.hidden = true;
  resumeSelect.replaceChildren();
  forgetDeviceButton.hidden = true;
  unlockForm.hidden = false;
  passphraseInput.disabled = false;
  const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (submitButton) submitButton.textContent = 'Unlock';
  updateScanAvailability();
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  showMessage('Vault locked from another Application Autofiller page.');
});
unlockForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void unlockProfile();
});
scanButton.addEventListener('click', () => void scanPage());
forgetDeviceButton.addEventListener('click', () => void lockVault());
fillButton.addEventListener('click', () => void fillSelectedFields());
resumeSelect.addEventListener('change', () => {
  downloadResumeButton.disabled = !unlockedVault
    || !unlockedVault.data.resumes.some((resume) => resume.id === resumeSelect.value);
});
downloadResumeButton.addEventListener('click', () => void downloadSelectedResume());
fieldList.addEventListener('change', updateFillButton);
fieldList.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('.answer-review')) return;
  event.preventDefault();
  const submitter = event instanceof SubmitEvent ? event.submitter : null;
  const scopeChoice = submitter instanceof HTMLButtonElement
    ? submitter.dataset.answerScope
    : undefined;
  void answerAndFill(form, scopeChoice === 'once' ? 'once' : 'global');
});
document.addEventListener('pointerdown', resetIdleLock);
document.addEventListener('keydown', resetIdleLock);

async function initialize(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) {
    status.textContent = 'Open Application Autofiller from the installed Chrome extension to scan the current web page.';
    unlockForm.hidden = true;
    scanButton.hidden = true;
    return;
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    registerTabListeners();
    setActiveTab(tab);

    const envelope = await loadVault();
    if (!envelope) {
      showMessage('Create a profile and vault before scanning an application.', true);
      scanButton.disabled = true;
      return;
    }

    const deviceKey = await loadDeviceKey();
    if (deviceKey) {
      try {
        unlockedVault = await unlockVaultWithKey(envelope, deviceKey);
        deviceRemembered = true;
        passphraseInput.disabled = true;
        const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (submitButton) submitButton.textContent = 'Profile unlocked';
        unlockForm.hidden = true;
        forgetDeviceButton.hidden = false;
        renderSavedResumes();
        updateScanAvailability();
        resetIdleLock();
        showMessage('Vault opened on this Chrome profile.');
      } catch {
        await deleteDeviceKey();
        deviceSession.postMessage('lock');
        deviceRemembered = false;
        rememberDeviceInput.checked = true;
        showMessage('The remembered key could not open this vault. Enter your passphrase to unlock it.', true);
      }
    }
  } catch (error) {
    showMessage(errorMessage(error), true);
    scanButton.disabled = true;
  }
}

async function unlockProfile(): Promise<void> {
  try {
    const envelope = await loadVault();
    if (!envelope) throw new Error('No local profile vault was found. Create one in profile settings first.');
    const passphrase = passphraseInput.value;
    const openedVault = await unlockVault(envelope, passphrase);
    if (rememberDeviceInput.checked) {
      await saveDeviceKey(openedVault.key);
      deviceRemembered = true;
    } else {
      await deleteDeviceKey();
      deviceRemembered = false;
      deviceSession.postMessage('lock');
    }
    unlockedVault = openedVault;
    passphraseInput.value = '';
    passphraseInput.disabled = true;
    unlockForm.hidden = true;
    forgetDeviceButton.hidden = false;
    const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitButton) submitButton.textContent = 'Profile unlocked';
    updateScanAvailability();
    renderSavedResumes();
    resetIdleLock();
    showMessage(deviceRemembered
      ? 'Vault unlocked and remembered on this Chrome profile.'
      : 'Vault unlocked for this session only.');
  } catch (error) {
    showMessage(errorMessage(error), true);
  }
}

async function scanPage(): Promise<void> {
  if (!unlockedVault) {
    showMessage('Unlock your profile before scanning.', true);
    return;
  }

  const pageUrlAtClick = activeTabUrl;
  if (!pageUrlAtClick || !isScannablePageUrl(pageUrlAtClick)) {
    showMessage('Open a regular HTTP or HTTPS webpage before scanning.', true);
    return;
  }
  let pagePermission: Promise<boolean>;
  try {
    pagePermission = chrome.permissions.request({
      origins: [pageHostPermissionPattern(pageUrlAtClick)],
    });
  } catch (error) {
    showMessage(scanErrorMessage(error), true);
    return;
  }

  try {
    const contextVersion = tabContextVersion;
    const tab = await getCurrentTab();
    if (contextVersion !== tabContextVersion) return;
    if (!await pagePermission) {
      throw new Error('Chrome did not grant access to this site. Allow Application Autofiller access in the browser prompt to scan it.');
    }
    activeTabUrl = tab.url;
    scanButton.disabled = true;
    scanButton.textContent = 'Scanning visible fields…';
    const injection = await chrome.scripting.executeScript<[], WorkdayPageScan>({
      target: { tabId: tab.id! },
      world: 'ISOLATED',
      func: discoverWorkdayFields,
    });
    if (contextVersion !== tabContextVersion) return;
    const scan = injection[0]?.result;
    if (!scan) throw new Error('The page did not return any supported fields.');
    const employerHost = new URL(tab.url).hostname;
    const appId = await applicationScopeId(tab.url);
    if (contextVersion !== tabContextVersion) return;
    decisions = matchWorkdayFields(
      scan.fields,
      unlockedVault.data.profile,
      unlockedVault.data.answers,
      { employerHost, applicationId: appId },
    );
    fillResults.clear();
    renderPreview();
    const customCount = scan.unsupportedControlCount ?? 0;
    const scanMessage = decisions.length
      ? `Review every suggestion. Nothing has been filled yet.${customCount ? ` ${customCount} custom dropdown or control(s) need manual entry.` : ''}`
      : customCount
        ? `No supported native fields found. This page has ${customCount} custom dropdown or control(s) that Application Autofiller cannot safely read yet.`
        : 'No supported visible fields were found on this page.';
    showMessage(scanMessage, decisions.length === 0 && customCount > 0);
  } catch (error) {
    showMessage(scanErrorMessage(error), true);
  } finally {
    updateScanAvailability();
    scanButton.textContent = 'Scan this page';
  }
}

async function fillSelectedFields(): Promise<void> {
  try {
    const contextVersion = tabContextVersion;
    const tab = await getCurrentTab();
    if (contextVersion !== tabContextVersion) return;
    if (tab.url !== activeTabUrl) {
      throw new Error('This page changed after the preview. Scan the current page again.');
    }

    const selected = Array.from(fieldList.querySelectorAll<HTMLInputElement>('input[data-field-index]:checked'))
      .map((checkbox): WorkdayDecision | undefined => decisions[Number(checkbox.dataset.fieldIndex)])
      .filter((decision): decision is WorkdayDecision & { value: string } =>
        decision !== undefined && decision.status === 'ready' && decision.value !== undefined);
    if (!selected.length) {
      showMessage('Select at least one ready field to fill.', true);
      return;
    }

    fillButton.disabled = true;
    const requests: WorkdayFillRequest[] = selected.map((decision) => ({
      id: decision.id,
      controlType: decision.controlType,
      value: decision.value,
      ...(decision.controlType === 'checkbox' ? { observedChecked: decision.alreadyFilled } : {}),
    }));
    const injection = await chrome.scripting.executeScript<[WorkdayFillRequest[]], WorkdayFillResult[]>({
      target: { tabId: tab.id! },
      world: 'ISOLATED',
      func: fillWorkdayFields,
      args: [requests],
    });
    if (contextVersion !== tabContextVersion) return;
    const results = injection[0]?.result;
    if (!results) throw new Error('The page did not confirm the requested field updates.');
    fillResults = new Map(results.map((result) => [result.id, result]));
    const filledCount = results.filter((result) => result.status === 'filled').length;
    const skippedCount = results.filter((result) => result.status === 'skipped').length;
    const failedCount = results.filter((result) => result.status === 'failed').length;
    renderPreview();
    showMessage(`Filled ${filledCount}. Skipped ${skippedCount}. Failed ${failedCount}. Review the page before continuing.`);
  } catch (error) {
    showMessage(scanErrorMessage(error), true);
  } finally {
    fillButton.disabled = false;
    updateFillButton();
  }
}

async function getCurrentTab(): Promise<{ id: number; url: string }> {
  if (activeTabId === undefined) throw new Error('No active tab is available.');
  const tab = await chrome.tabs.get(activeTabId);
  if (tab.id === undefined || !tab.url || !isScannablePageUrl(tab.url)) {
    throw new Error('Application Autofiller scans regular HTTP or HTTPS webpages only. Browser-internal and protected pages cannot be scanned.');
  }
  return { id: tab.id, url: tab.url };
}

async function lockVault(): Promise<void> {
  try {
    await deleteDeviceKey();
    deviceSession.postMessage('lock');
    deviceRemembered = false;
    unlockedVault = null;
    clearScannedPage();
    resumePanel.hidden = true;
    resumeSelect.replaceChildren();
    forgetDeviceButton.hidden = true;
    unlockForm.hidden = false;
    passphraseInput.disabled = false;
    const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitButton) submitButton.textContent = 'Unlock';
    updateScanAvailability();
    if (lockTimer !== undefined) window.clearTimeout(lockTimer);
    lockTimer = undefined;
    showMessage('Vault locked and this device forgotten. Unlock with your passphrase to enable remembering again.');
  } catch (error) {
    showMessage(errorMessage(error), true);
  }
}

function registerTabListeners(): void {
  if (tabListenersRegistered) return;
  tabListenersRegistered = true;
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    if (activeWindowId !== undefined && windowId !== activeWindowId) return;
    activeTabId = tabId;
    activeTabUrl = undefined;
    clearScannedPage();
    updateScanAvailability();
    const contextVersion = ++tabContextVersion;
    void chrome.tabs.get(tabId).then((tab) => {
      if (contextVersion === tabContextVersion) setActiveTab(tab);
    }).catch((error: unknown) => showMessage(errorMessage(error), true));
  });
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tabId === activeTabId && tab.windowId === activeWindowId
      && (changeInfo.url !== undefined || changeInfo.status === 'complete')) {
      setActiveTab(tab);
    }
  });
}

function setActiveTab(tab?: chrome.tabs.Tab): void {
  activeTabId = tab?.id;
  activeTabUrl = tab?.url;
  activeWindowId = tab?.windowId;
  tabContextVersion += 1;
  clearScannedPage();
  if (activeTabUrl && isScannablePageUrl(activeTabUrl)) {
    status.textContent = 'Webpage ready. Scan when you want; Application Autofiller only reads visible form controls.';
  } else {
    status.textContent = 'This browser page is protected or unsupported. Try a regular HTTP or HTTPS webpage.';
  }
  updateScanAvailability();
}

function clearScannedPage(): void {
  decisions = [];
  fillResults.clear();
  fieldList.replaceChildren();
  preview.hidden = true;
  fillButton.disabled = true;
}

function updateScanAvailability(): void {
  scanButton.disabled = !unlockedVault
    || activeTabId === undefined
    || !activeTabUrl
    || !isScannablePageUrl(activeTabUrl);
}

function scanErrorMessage(error: unknown): string {
  const message = errorMessage(error);
  if (/cannot access contents|cannot access.*url|extensions gallery|browser.*protected/i.test(message)) {
    return 'Chrome does not allow extensions to read this protected page. Try a regular HTTP or HTTPS careers webpage.';
  }
  return message;
}

function renderSavedResumes(): void {
  if (!unlockedVault) return;
  const resumes = unlockedVault.data.resumes;
  resumeSelect.replaceChildren();
  resumes.forEach((resume) => {
    const option = document.createElement('option');
    option.value = resume.id;
    option.textContent = `${resume.label} — ${resume.filename}`;
    resumeSelect.append(option);
  });
  resumePanel.hidden = false;
  if (!resumes.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'No saved resumes';
    resumeSelect.append(option);
    resumeSelect.disabled = true;
    downloadResumeButton.disabled = true;
    resumeHelp.textContent = 'Add a PDF or DOCX in profile settings. After downloading, drag it to the employer upload area or select it in the file picker.';
    return;
  }

  resumeSelect.disabled = false;
  resumeSelect.value = unlockedVault.data.activeResumeId || resumes[0]!.id;
  downloadResumeButton.disabled = false;
  resumeHelp.textContent = 'Download a resume, then drag it into the employer upload area or choose it in the file picker. Application Autofiller cannot attach files directly.';
}

async function downloadSelectedResume(): Promise<void> {
  try {
    if (!unlockedVault) throw new Error('Unlock your vault to download a resume.');
    const resume = unlockedVault.data.resumes.find((record) => record.id === resumeSelect.value);
    if (!resume) throw new Error('Choose a saved resume version.');
    const attachment = unlockedVault.attachments.find((record) => record.id === resume.id);
    if (!attachment) throw new Error('The encrypted resume file is missing.');
    const file = await decryptResumeFile(resume, attachment, unlockedVault.key);
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showMessage(`Downloading ${resume.filename}. Drag it from Downloads to the employer upload area or select it there.`);
  } catch (error) {
    showMessage(errorMessage(error), true);
  }
}

function renderPreview(): void {
  preview.hidden = false;
  fieldList.replaceChildren();
  const readyCount = decisions.filter((decision) => decision.status === 'ready').length;
  fieldCount.textContent = `${readyCount} ready · ${decisions.length} found`;

  decisions.forEach((decision, index) => {
    const item = document.createElement('li');
    item.className = `field-item field-${decision.status}`;
    const title = document.createElement('div');
    title.className = 'field-title';
    const label = document.createElement('strong');
    label.textContent = decision.label || 'Unlabeled field';
    title.append(label);

    const control = document.createElement('span');
    control.className = 'control-type';
    control.textContent = decision.controlType;
    title.append(control);
    item.append(title);

    if (decision.controlType === 'radio' || decision.controlType === 'select') {
      const options = document.createElement('p');
      options.className = 'field-options';
      options.textContent = `Options: ${decision.options.map((option) => option.label).filter(Boolean).join(' · ') || 'none detected'}`;
      item.append(options);
    } else if (decision.controlType === 'checkbox' && decision.options[0]?.label) {
      const option = document.createElement('p');
      option.className = 'field-options';
      option.textContent = `Option: ${decision.options[0].label}`;
      item.append(option);
    }

    const detail = document.createElement('p');
    detail.className = 'field-reason';
    const result = fillResults.get(decision.id);
    detail.textContent = result
      ? result.message
      : decision.status === 'ready'
        ? `Suggested: ${decision.value} — ${decision.reason}`
        : decision.reason;
    item.append(detail);

    if (decision.status === 'ready' && !result) {
      const selection = document.createElement('label');
      selection.className = 'field-select';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = true;
      checkbox.dataset.fieldIndex = String(index);
      checkbox.setAttribute('aria-label', `Select ${decision.label || decision.controlType} to fill`);
      selection.append(checkbox, document.createTextNode('Include'));
      item.append(selection);
    } else {
      const badge = document.createElement('span');
      badge.className = 'field-badge';
      badge.textContent = result?.status ?? decision.status.replace('-', ' ');
      item.append(badge);
    }
    if (!result && decision.status !== 'ready' && decision.status !== 'already-filled') {
      item.append(renderAnswerReview(decision, index));
    }
    fieldList.append(item);
  });
  updateFillButton();
}

function renderAnswerReview(decision: WorkdayDecision, index: number): HTMLFormElement {
  const form = document.createElement('form');
  form.className = 'answer-review';
  form.dataset.fieldIndex = String(index);
  const answerType: AnswerType = decision.controlType === 'text'
    ? 'text'
    : decision.controlType === 'checkbox'
      ? 'boolean'
      : 'single-select';
  const valueLabel = document.createElement('label');
  valueLabel.textContent = decision.controlType === 'text'
    ? 'Your answer'
    : decision.controlType === 'checkbox'
      ? 'Choose the checkbox state'
      : 'Choose the exact page option';
  let valueControl: HTMLInputElement | HTMLSelectElement;
  if (decision.controlType === 'text') {
    valueControl = document.createElement('input');
    const reviewInputTypes = new Set([
      'text', 'email', 'tel', 'url', 'search', 'number', 'date',
      'datetime-local', 'month', 'time', 'week',
    ]);
    const nativeType = decision.nativeType;
    valueControl.type = nativeType && reviewInputTypes.has(nativeType) ? nativeType : 'text';
    if (['text', 'email', 'tel', 'url', 'search'].includes(valueControl.type)) {
      valueControl.maxLength = 2000;
    }
    valueControl.required = true;
    valueControl.autocomplete = 'off';
  } else {
    valueControl = document.createElement('select');
    valueControl.required = true;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose an option…';
    valueControl.append(placeholder);
    const options = decision.controlType === 'checkbox'
      ? [{ label: 'Yes / checked', value: 'checked' }, { label: 'No / unchecked', value: 'unchecked' }]
      : decision.options.filter((option) => option.value !== '');
    options.forEach((option) => {
      const element = document.createElement('option');
      element.value = option.value;
      element.textContent = option.label || option.value;
      valueControl.append(element);
    });
  }
  valueControl.name = 'answerValue';
  valueLabel.append(valueControl);
  form.append(valueLabel);

  const hint = document.createElement('p');
  hint.className = 'answer-review-hint';
  hint.textContent = decision.status === 'sensitive'
    ? 'Sensitive answers are used once only and are not saved to the library.'
    : 'Save this exact answer for reuse by all supported employers, or use it once without saving.';
  form.append(hint);

  const actions = document.createElement('div');
  actions.className = 'answer-review-actions';
  if (decision.status !== 'sensitive') {
    const saveReusable = document.createElement('button');
    saveReusable.className = 'button button-primary';
    saveReusable.type = 'submit';
    saveReusable.dataset.answerScope = 'global';
    saveReusable.textContent = 'Save reusable & fill';
    actions.append(saveReusable);
  }
  const useOnce = document.createElement('button');
  useOnce.className = 'button button-secondary';
  useOnce.type = 'submit';
  useOnce.dataset.answerScope = 'once';
  useOnce.textContent = 'Use once';
  actions.append(useOnce);
  form.append(actions);
  return form;
}

async function answerAndFill(form: HTMLFormElement, scopeChoice: 'once' | 'global'): Promise<void> {
  try {
    if (!unlockedVault) throw new Error('Unlock your vault before answering a question.');
    const index = Number(form.dataset.fieldIndex);
    const decision = decisions[index];
    if (!decision || decision.status === 'already-filled' || decision.status === 'ready') {
      throw new Error('This field is no longer awaiting an answer. Scan again before continuing.');
    }
    const contextVersion = tabContextVersion;
    const tab = await getCurrentTab();
    if (contextVersion !== tabContextVersion) return;
    if (tab.url !== activeTabUrl) throw new Error('This page changed after the preview. Scan the current page again.');
    const input = form.elements.namedItem('answerValue');
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) {
      throw new Error('Enter an answer for this field.');
    }
    const value = input.value.trim();
    if (!value) throw new Error('Enter or choose an answer before filling.');
    const requests: WorkdayFillRequest[] = [{
      id: decision.id,
      controlType: decision.controlType,
      value,
      ...(decision.controlType === 'checkbox' ? { observedChecked: decision.alreadyFilled } : {}),
    }];
    if (decision.controlType !== 'text' && !decision.options.some((option) => option.value === value)
      && !(decision.controlType === 'checkbox' && ['checked', 'unchecked'].includes(value))) {
      throw new Error('Choose an option that is still available on the page.');
    }

    if (decision.status !== 'sensitive' && scopeChoice === 'global') {
      const scopeId = '';
      const answerType: AnswerType = decision.controlType === 'text'
        ? 'text'
        : decision.controlType === 'checkbox'
          ? 'boolean'
          : 'single-select';
      const now = new Date().toISOString();
      const valueForStorage = decision.controlType === 'checkbox'
        ? value === 'checked' ? 'yes' : 'no'
        : decision.controlType === 'select' || decision.controlType === 'radio'
          ? decision.options.find((option) => option.value === value)?.label ?? value
          : value;
      const candidate = parseAnswer({
        id: crypto.randomUUID(),
        question: decision.label,
        aliases: [],
        answerType,
        value: valueForStorage,
        scope: scopeChoice,
        scopeId,
        source: 'User approved in career-page review',
        verifiedAt: now,
        stale: false,
        sensitive: false,
      });
      const answers = saveAnswerExplicitly(unlockedVault.data.answers, candidate);
      const nextData = { ...unlockedVault.data, answers };
      const envelope = await updateVaultData(nextData, unlockedVault.envelope, unlockedVault.key, unlockedVault.attachments);
      await saveVault(envelope, unlockedVault.envelope);
      unlockedVault = { ...unlockedVault, envelope, data: nextData };
    }

    if (contextVersion !== tabContextVersion) return;
    const injection = await chrome.scripting.executeScript<[WorkdayFillRequest[]], WorkdayFillResult[]>({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: fillWorkdayFields,
      args: [requests],
    });
    if (contextVersion !== tabContextVersion) return;
    const results = injection[0]?.result;
    if (!results) throw new Error('The page did not confirm the requested field update.');
    fillResults.set(decision.id, results[0]!);
    renderPreview();
    showMessage(results[0]?.message ?? 'Review the field on the page before continuing.', results[0]?.status !== 'filled');
  } catch (error) {
    if (error instanceof VaultConflictError) {
      recoverFromVaultConflict();
      return;
    }
    showMessage(scanErrorMessage(error), true);
  }
}

function saveAnswerExplicitly(answers: ApprovedAnswer[], candidate: ApprovedAnswer): ApprovedAnswer[] {
  const question = normalizeQuestion(candidate.question);
  const existing = answers.find((answer) =>
    answer.scope === candidate.scope && answer.scopeId === candidate.scopeId
      && normalizeQuestion(answer.question) === question);
  if (existing && (existing.answerType !== candidate.answerType || existing.value !== candidate.value)) {
    throw new Error('A different answer is already approved for this exact question and scope. Edit it in the answer library first; you can still use this answer once.');
  }
  if (!existing) return [...answers, candidate];
  return answers.map((answer) => answer.id === existing.id
    ? { ...answer, verifiedAt: candidate.verifiedAt, stale: false }
    : answer);
}

function normalizeQuestion(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function updateFillButton(): void {
  const hasSelection = fieldList.querySelector('input[data-field-index]:checked') !== null;
  fillButton.disabled = !hasSelection;
}

function showMessage(text: string, isError = false): void {
  message.textContent = text;
  message.classList.toggle('message-error', isError);
  message.hidden = false;
  message.setAttribute('role', isError ? 'alert' : 'status');
  message.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    message.hidden = true;
  }, isError ? 6000 : 4000);
}

function recoverFromVaultConflict(): void {
  unlockedVault = null;
  deviceRemembered = false;
  decisions = [];
  fillResults.clear();
  preview.hidden = true;
  resumePanel.hidden = true;
  resumeSelect.replaceChildren();
  unlockForm.hidden = false;
  forgetDeviceButton.hidden = true;
  passphraseInput.disabled = false;
  const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (submitButton) submitButton.textContent = 'Unlock';
  scanButton.disabled = true;
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  showMessage('The vault changed in another Application Autofiller window. Your answer was not saved. Unlock again to load the latest vault.', true);
}

function resetIdleLock(): void {
  if (lockTimer !== undefined) window.clearTimeout(lockTimer);
  lockTimer = undefined;
  if (!unlockedVault || deviceRemembered) return;
  lockTimer = window.setTimeout(() => {
    unlockedVault = null;
    decisions = [];
    fillResults.clear();
    preview.hidden = true;
    resumePanel.hidden = true;
    resumeSelect.replaceChildren();
    unlockForm.hidden = false;
    forgetDeviceButton.hidden = true;
    passphraseInput.disabled = false;
    const submitButton = unlockForm.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitButton) submitButton.textContent = 'Unlock';
    scanButton.disabled = true;
    showMessage('Vault locked after inactivity. Unlock again to continue.');
  }, IDLE_LOCK_MS);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Application Autofiller could not find ${selector}.`);
  return element;
}
