import type { ObservedWorkdayField, WorkdayControlType, WorkdayOption } from './matcher';

export interface WorkdayPageScan {
  fields: ObservedWorkdayField[];
  unsupportedControlCount: number;
}

export interface WorkdayFillRequest {
  id: string;
  controlType: WorkdayControlType;
  value: string;
  observedChecked?: boolean;
}

export interface WorkdayFillResult {
  id: string;
  status: 'filled' | 'skipped' | 'failed';
  message: string;
}

export function discoverWorkdayFields(): WorkdayPageScan {
  const supportedTypes = new Set([
    'text', 'email', 'tel', 'url', 'search', 'number', 'date',
    'datetime-local', 'month', 'time', 'week', 'radio', 'checkbox',
  ]);
  function groupLabel(
    control: Element,
    choiceGroup?: { inputs: HTMLInputElement[]; container: Element },
  ): string {
    if (control instanceof HTMLInputElement && ['radio', 'checkbox'].includes(control.type)) {
      const group = control.closest('fieldset, [role="radiogroup"], [role="group"]');
      const groupLabel = group
        ? textForElement(group.querySelector('legend, [aria-label], [aria-labelledby], [data-automation-id*="label"]'))
        : '';
      if (groupLabel) return groupLabel;
      const workdayField = control.closest('[data-automation-id="formField"], [data-automation-id="formFieldWrapper"]');
      const workdayLabel = workdayField?.querySelector('[data-automation-id*="label"], label, legend')?.textContent?.trim();
      if (workdayLabel && workdayLabel.length <= 240) return workdayLabel;
      if (choiceGroup) {
        let container: Element | null = choiceGroup.container;
        for (let depth = 0; container && depth < 5; depth += 1, container = container.parentElement) {
          const prompt = choicePromptLabel(container, choiceGroup.inputs);
          if (prompt) return prompt;
        }
      }
      const ownLabel = explicitLabel(control);
      if (ownLabel && !booleanChoiceName(ownLabel)) return ownLabel;
      return '';
    }

    const ownLabel = explicitLabel(control);
    if (ownLabel) return ownLabel;

    const workdayField = control.closest('[data-automation-id="formField"], [data-automation-id="formFieldWrapper"]');
    const workdayLabel = workdayField?.querySelector('[data-automation-id*="label"], label, legend')?.textContent?.trim();
    if (workdayLabel && workdayLabel.length <= 240) return workdayLabel;

    let parent = control.parentElement;
    for (let depth = 0; parent && depth < 6; depth += 1, parent = parent.parentElement) {
      const candidate = parent.querySelector('legend, [data-automation-id*="label"], label');
      const value = candidate?.textContent?.trim();
      if (value && value.length <= 240) return value;
    }

    return control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement
      ? control.getAttribute('placeholder')?.trim() ?? ''
      : '';
  }

  function explicitLabel(control: Element): string {
    if (control instanceof HTMLInputElement && control.type === 'radio') {
      const group = control.closest('fieldset, [role="radiogroup"], [role="group"]');
      const label = group?.querySelector('legend, [aria-label], [aria-labelledby]');
      const groupText = textForElement(label);
      if (groupText) return groupText;
    }

    const labelledBy = control.getAttribute('aria-labelledby');
    if (labelledBy) {
      const labelText = labelledBy.split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .filter(Boolean)
        .join(' ');
      if (labelText) return labelText;
    }

    const ariaLabel = control.getAttribute('aria-label')?.trim();
    if (ariaLabel) return ariaLabel;

    if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) {
      const associated = Array.from(document.querySelectorAll<HTMLLabelElement>('label[for]'))
        .find((label) => label.htmlFor === control.id && Boolean(control.id));
      const labelText = associated?.textContent?.trim() ?? control.closest('label')?.textContent?.trim();
      if (labelText) return labelText;
    }
    return '';
  }

  function textForElement(element: Element | null | undefined): string {
    if (!element) return '';
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }
    return element.getAttribute('aria-label')?.trim() ?? element.textContent?.trim() ?? '';
  }

  function optionLabel(control: HTMLInputElement): string {
    const label = associatedLabel(control);
    return label?.textContent?.trim() ?? control.value;
  }

  function associatedLabel(control: HTMLInputElement): HTMLLabelElement | null {
    if (control.id) {
      const label = Array.from(document.querySelectorAll<HTMLLabelElement>('label[for]'))
        .find((candidate) => candidate.htmlFor === control.id);
      if (label) return label;
    }
    return control.closest('label');
  }

  function booleanChoiceName(value: string): 'yes' | 'no' | '' {
    const words = value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/);
    const lastWord = words[words.length - 1];
    return lastWord === 'yes' || lastWord === 'no' ? lastWord : '';
  }

  function choiceNames(inputs: HTMLInputElement[]): Array<'yes' | 'no' | ''> {
    const labels = inputs.map(optionLabel);
    const choices = labels.map((label, index) =>
      booleanChoiceName(label) || booleanChoiceName(inputs[index]!.value));
    if (choices.length === 2 && choices.includes('no') && !choices.includes('yes')) {
      const otherIndex = choices.indexOf('');
      const otherLabel = labels[otherIndex] ?? '';
      if (otherLabel.length > 30 && otherLabel.trim().endsWith('?')) choices[otherIndex] = 'yes';
    }
    return choices;
  }

  function choiceOptionLabels(inputs: HTMLInputElement[]): string[] {
    const choices = choiceNames(inputs);
    return inputs.map((input, index) => {
      const choice = choices[index];
      return choice ? choice[0]!.toUpperCase() + choice.slice(1) : optionLabel(input);
    });
  }

  function findBooleanChoiceGroup(control: HTMLInputElement): { inputs: HTMLInputElement[]; container: Element } | undefined {
    let container = control.parentElement;
    for (let depth = 0; container && depth < 8; depth += 1, container = container.parentElement) {
      const inputs = controls.filter((candidate): candidate is HTMLInputElement =>
        candidate instanceof HTMLInputElement && candidate.type === control.type && container!.contains(candidate));
      if (inputs.length !== 2) continue;
      const choices = choiceNames(inputs);
      if (new Set(choices).size === 2 && choices.includes('yes') && choices.includes('no')) {
        return { inputs, container };
      }
    }
    return undefined;
  }

  function choicePromptLabel(container: Element, inputs: HTMLInputElement[]): string {
    const candidates = Array.from(container.querySelectorAll(
      'legend, [role="heading"], h1, h2, h3, h4, h5, h6, [data-automation-id*="label"], p, label, span, div',
    )).filter((candidate) =>
      !candidate.querySelector('input[type="radio"], input[type="checkbox"]')
      && !inputs.some((input) => candidate === input));
    const prompts = candidates.map((candidate) =>
      (candidate.getAttribute('aria-label') || candidate.textContent || '')
        .trim()
        .replace(/\s+(?:yes|no)\s*[?.!:;,-]*$/i, '')
        .trim())
      .filter((text) => text && text.length <= 240 && !booleanChoiceName(text));
    return prompts.sort((left, right) => right.length - left.length)[0] ?? '';
  }

  const controls = Array.from(document.querySelectorAll('input, textarea, select'))
    .filter((element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement => {
      if (element instanceof HTMLInputElement) {
        if (!supportedTypes.has(element.type.toLowerCase())) return false;
      } else if (!(element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) {
        return false;
      }
      if (element.matches(':disabled') || element.hidden || element.closest('[hidden]')) return false;
      if (element instanceof HTMLSelectElement && element.multiple) return false;
      const style = getComputedStyle(element);
      return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    })
    .slice(0, 100);

  const fields: ObservedWorkdayField[] = [];
  const handledChoiceGroups = new Set<HTMLInputElement>();

  for (const control of controls) {
    if (control instanceof HTMLInputElement && control.type === 'radio') {
      if (handledChoiceGroups.has(control)) continue;
      const namedGroup = control.name
        ? controls.filter((candidate): candidate is HTMLInputElement =>
          candidate instanceof HTMLInputElement && candidate.type === 'radio'
          && candidate.name === control.name && candidate.form === control.form)
        : [control];
      const booleanGroup = findBooleanChoiceGroup(control);
      const group = namedGroup.length > 1 ? namedGroup : booleanGroup?.inputs ?? namedGroup;
      const groupContainer = booleanGroup && booleanGroup.inputs.length === group.length
        && booleanGroup.inputs.every((input) => group.includes(input))
        ? booleanGroup.container
        : undefined;
      group.forEach((radio) => handledChoiceGroups.add(radio));
      const id = `applymate-${crypto.randomUUID()}`;
      group.forEach((radio) => radio.setAttribute('data-applymate-field-id', id));
      const optionLabels = choiceOptionLabels(group);
      fields.push({
        id,
        label: groupLabel(control, groupContainer ? { inputs: group, container: groupContainer } : undefined),
        controlType: 'radio',
        nativeType: 'radio',
        options: group.slice(0, 50).map((radio, index) => ({
          label: optionLabels[index]?.slice(0, 120) ?? optionLabel(radio).slice(0, 120),
          value: radio.value,
        })),
        alreadyFilled: group.some((radio) => radio.checked),
      });
      continue;
    }

    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      const booleanGroup = findBooleanChoiceGroup(control);
      if (booleanGroup) {
        if (handledChoiceGroups.has(control)) continue;
        booleanGroup.inputs.forEach((checkbox) => handledChoiceGroups.add(checkbox));
        const id = `applymate-${crypto.randomUUID()}`;
        booleanGroup.inputs.forEach((checkbox) => checkbox.setAttribute('data-applymate-field-id', id));
        const optionLabels = choiceOptionLabels(booleanGroup.inputs);
        fields.push({
          id,
          label: groupLabel(control, booleanGroup),
          controlType: 'radio',
          nativeType: 'checkbox',
          options: booleanGroup.inputs.slice(0, 50).map((checkbox, index) => ({
            label: optionLabels[index]?.slice(0, 120) ?? optionLabel(checkbox).slice(0, 120),
            value: checkbox.value,
          })),
          alreadyFilled: booleanGroup.inputs.some((checkbox) => checkbox.checked),
        });
        continue;
      }
    }

    const id = `applymate-${crypto.randomUUID()}`;
    control.setAttribute('data-applymate-field-id', id);
    const controlType: WorkdayControlType = control instanceof HTMLSelectElement
      ? 'select'
      : control instanceof HTMLInputElement && control.type === 'checkbox'
        ? 'checkbox'
        : 'text';
    const options: WorkdayOption[] = control instanceof HTMLSelectElement
      ? Array.from(control.options).slice(0, 50)
        .filter((option) => !option.disabled)
        .map((option) => ({ label: (option.label || option.textContent || '').trim().slice(0, 120), value: option.value }))
      : control instanceof HTMLInputElement && control.type === 'checkbox'
        ? [{ label: optionLabel(control).slice(0, 120), value: control.value }]
        : [];
    fields.push({
      id,
      label: groupLabel(control).slice(0, 240),
      controlType,
      nativeType: control instanceof HTMLInputElement
        ? control.type
        : control instanceof HTMLSelectElement ? 'select' : 'textarea',
      options,
      alreadyFilled: control instanceof HTMLInputElement && control.type === 'checkbox'
        ? control.checked
        : control instanceof HTMLSelectElement
          ? Boolean(control.value.trim())
          : Boolean(control.value.trim()),
    });
  }

  const unsupportedControlCount = Array.from(document.querySelectorAll(
    '[role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [aria-haspopup="listbox"], [data-automation-id*="selectWidget"], [contenteditable="true"], select[multiple]',
  )).filter((element) => {
    if (element.hasAttribute('hidden') || element.closest('[hidden]') || element.matches(':disabled')) return false;
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  }).length;
  return { fields, unsupportedControlCount };
}

export function fillWorkdayFields(requests: WorkdayFillRequest[]): WorkdayFillResult[] {
  function clickInput(control: HTMLInputElement): void {
    const label = control.id
      ? Array.from(document.querySelectorAll<HTMLLabelElement>('label[for]'))
        .find((candidate) => candidate.htmlFor === control.id) ?? control.closest('label')
      : control.closest('label');
    (label ?? control).click();
  }

  return requests.map((request) => {
    const elements = Array.from(document.querySelectorAll('[data-applymate-field-id]'))
      .filter((element) => element.getAttribute('data-applymate-field-id') === request.id);
    if (!elements.length) return { id: request.id, status: 'skipped', message: 'The field changed since preview.' };
    if (elements.some((element) => {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) return true;
      const style = getComputedStyle(element);
      return element.matches(':disabled') || element.getClientRects().length === 0
        || style.visibility === 'hidden' || style.display === 'none';
    })) {
      return { id: request.id, status: 'skipped', message: 'The field is no longer visible or editable.' };
    }

    const element = elements[0];
    if (!element) return { id: request.id, status: 'skipped', message: 'The field changed since preview.' };
    if (request.controlType === 'checkbox') {
      if (!(element instanceof HTMLInputElement) || element.type !== 'checkbox'
        || !['checked', 'unchecked'].includes(request.value)
        || typeof request.observedChecked !== 'boolean') {
        return { id: request.id, status: 'failed', message: 'Checkbox field is incompatible with the approved value.' };
      }
      if (element.checked !== request.observedChecked) {
        return { id: request.id, status: 'skipped', message: 'Checkbox state changed since preview.' };
      }
      const nextChecked = request.value === 'checked';
      if (element.checked && !nextChecked) {
        return { id: request.id, status: 'skipped', message: 'Existing checkbox selection was preserved.' };
      }
      if (element.checked === nextChecked) {
        return { id: request.id, status: 'skipped', message: 'Existing checkbox state was preserved.' };
      }
      clickInput(element);
      return element.checked
        ? request.value === 'checked'
          ? { id: request.id, status: 'filled', message: 'Selected the approved checkbox option.' }
          : { id: request.id, status: 'failed', message: 'The page did not accept the checkbox state.' }
        : request.value === 'unchecked'
          ? { id: request.id, status: 'filled', message: 'Cleared the approved checkbox option.' }
          : { id: request.id, status: 'failed', message: 'The page did not accept the checkbox state.' };
    }

    if (elements.some((candidate) =>
      candidate instanceof HTMLInputElement && !['radio', 'checkbox'].includes(candidate.type) && candidate.value.trim()
      || candidate instanceof HTMLTextAreaElement && candidate.value.trim()
      || candidate instanceof HTMLSelectElement && candidate.value.trim())) {
      return { id: request.id, status: 'skipped', message: 'Existing page value was preserved.' };
    }

    if (request.controlType === 'radio') {
      if (elements.some((candidate) =>
        !(candidate instanceof HTMLInputElement) || !['radio', 'checkbox'].includes(candidate.type))) {
        return { id: request.id, status: 'failed', message: 'Radio group changed since preview.' };
      }
      const radios = elements as HTMLInputElement[];
      if (radios.some((radio) => radio.checked)) {
        return { id: request.id, status: 'skipped', message: 'Existing radio selection was preserved.' };
      }
      const target = radios.find((radio) => radio.value === request.value);
      if (!target || target.disabled) {
        return { id: request.id, status: 'skipped', message: 'The exact radio option is no longer available.' };
      }
      if (radios.some((radio) => radio.type !== target.type || radio.disabled)) {
        return { id: request.id, status: 'failed', message: 'Radio group changed since preview.' };
      }
      clickInput(target);
      if (target.type === 'checkbox') {
        radios.filter((radio) => radio !== target && radio.checked).forEach(clickInput);
      }
      return target.checked && !radios.some((radio) => radio !== target && radio.checked)
        ? { id: request.id, status: 'filled', message: 'Selected the exact matching option.' }
        : { id: request.id, status: 'failed', message: 'The page did not accept the radio selection.' };
    }

    if (request.controlType === 'select') {
      if (!(element instanceof HTMLSelectElement)) {
        return { id: request.id, status: 'failed', message: 'Select field changed since preview.' };
      }
      const option = Array.from(element.options).find((candidate) =>
        candidate.value === request.value && !candidate.disabled);
      if (!option) return { id: request.id, status: 'skipped', message: 'The exact select option is no longer available.' };
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(element, request.value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return element.value === request.value
        ? { id: request.id, status: 'filled', message: 'Selected the exact matching option.' }
        : { id: request.id, status: 'failed', message: 'The page did not accept the select value.' };
    }

    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      || (element instanceof HTMLInputElement
        && !['text', 'email', 'tel', 'url', 'search', 'number', 'date', 'datetime-local', 'month', 'time', 'week'].includes(element.type))) {
      return { id: request.id, status: 'failed', message: 'Text field changed to an unsupported control.' };
    }

    const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    setter?.call(element, request.value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return element.value === request.value
      ? { id: request.id, status: 'filled', message: 'Filled with the verified profile value.' }
      : { id: request.id, status: 'failed', message: 'The page did not accept the profile value.' };
  });
}

