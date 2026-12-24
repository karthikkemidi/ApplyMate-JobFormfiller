import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverWorkdayFields, fillWorkdayFields } from '../src/workday/page';

let dom: Window;

beforeEach(() => {
  dom = new Window();
  dom.document.body.innerHTML = readFileSync(new URL('./fixtures/workday-form.html', import.meta.url), 'utf8');
  Object.defineProperty(dom.HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value: () => [{ width: 100, height: 20 }],
  });
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('HTMLInputElement', dom.HTMLInputElement);
  vi.stubGlobal('HTMLTextAreaElement', dom.HTMLTextAreaElement);
  vi.stubGlobal('HTMLSelectElement', dom.HTMLSelectElement);
  vi.stubGlobal('HTMLLabelElement', dom.HTMLLabelElement);
  vi.stubGlobal('HTMLFieldSetElement', dom.HTMLFieldSetElement);
  vi.stubGlobal('Event', dom.Event);
  vi.stubGlobal('getComputedStyle', dom.getComputedStyle.bind(dom));
  vi.stubGlobal('crypto', { randomUUID: () => `field-${Math.random().toString(16).slice(2)}` });
});

afterEach(() => {
  vi.unstubAllGlobals();
  dom.happyDOM.abort();
  dom.close();
});

describe('Workday page discovery and fill fixtures', () => {
  it('discovers supported visible controls and protects hidden, disabled, and populated fields', () => {
    const scan = discoverWorkdayFields();
    expect(scan.fields.map(({ label, controlType, alreadyFilled }) => [label, controlType, alreadyFilled])).toEqual([
      ['Legal name', 'text', false],
      ['Country', 'select', false],
      ['Work arrangement', 'radio', false],
      ['Technical skills', 'checkbox', false],
      ['Portfolio URL', 'text', true],
    ]);
    expect(scan.unsupportedControlCount).toBe(0);
  });

  it('works when serialized like a Chrome injected function without module-scope helpers', () => {
    const injectedDiscover = new Function(`return (${discoverWorkdayFields.toString()})`)() as typeof discoverWorkdayFields;
    const scan = injectedDiscover();
    const injectedFill = new Function(`return (${fillWorkdayFields.toString()})`)() as typeof fillWorkdayFields;
    const result = injectedFill([
      { id: scan.fields[0]!.id, controlType: 'text', value: 'Jordan Lee' },
    ]);

    expect(scan.fields[0]?.label).toBe('Legal name');
    expect(result[0]).toMatchObject({ status: 'filled' });
  });

  it('discovers common native input types and reports custom controls for manual review', () => {
    dom.document.body.insertAdjacentHTML('beforeend', `
      <label for="website">Personal website</label>
      <input id="website" type="url" />
      <label for="start-date">Available start date</label>
      <input id="start-date" type="date" />
      <label for="terms-agree">I agree to the application terms</label>
      <input id="terms-agree" type="checkbox" />
      <div data-automation-id="formField">
        <div data-automation-id="formField-label">Weekend availability</div>
        <label><input id="weekends" type="checkbox" /> Available</label>
      </div>
      <button type="submit">Submit application</button>
      <button type="button">Continue</button>
      <div role="combobox" aria-label="Custom country picker"></div>
      <div role="combobox" hidden aria-label="Hidden picker"></div>
      <div role="checkbox" aria-label="Custom I agree control"></div>
    `);

    const scan = discoverWorkdayFields();
    const website = scan.fields.find((field) => field.label === 'Personal website');
    const startDate = scan.fields.find((field) => field.label === 'Available start date');
    const weekends = scan.fields.find((field) => field.label === 'Weekend availability');
    const terms = scan.fields.find((field) => field.label === 'I agree to the application terms');
    expect(website).toMatchObject({ controlType: 'text', nativeType: 'url' });
    expect(startDate).toMatchObject({ controlType: 'text', nativeType: 'date' });
    expect(weekends?.controlType).toBe('checkbox');
    expect(terms?.controlType).toBe('checkbox');
    expect(scan.fields.some((field) => ['Submit application', 'Continue'].includes(field.label))).toBe(false);
    expect(scan.unsupportedControlCount).toBe(2);

    expect(fillWorkdayFields([
      { id: startDate!.id, controlType: 'text', value: '2026-10-21' },
      { id: website!.id, controlType: 'text', value: 'https://example.test' },
    ]).map(({ status }) => status)).toEqual(['filled', 'filled']);
  });

  it('fills only the exact selected controls and preserves an existing value', () => {
    const scan = discoverWorkdayFields();
    const selected = scan.fields.filter((field) => ['Legal name', 'Country', 'Work arrangement'].includes(field.label));
    const results = fillWorkdayFields([
      { id: selected[0]!.id, controlType: 'text', value: 'Jordan Lee' },
      { id: selected[1]!.id, controlType: 'select', value: 'CA' },
      { id: selected[2]!.id, controlType: 'radio', value: 'hybrid' },
      { id: scan.fields[4]!.id, controlType: 'text', value: 'https://attacker.test' },
    ]);

    expect(results.map(({ status }) => status)).toEqual(['filled', 'filled', 'filled', 'skipped']);
    const name = dom.document.querySelector('#full-name');
    const country = dom.document.querySelector('#country');
    const hybrid = dom.document.querySelector('input[name="arrangement"][value="hybrid"]');
    const existing = dom.document.querySelector('#existing');
    expect(name instanceof dom.HTMLInputElement ? name.value : '').toBe('Jordan Lee');
    expect(country instanceof dom.HTMLSelectElement ? country.value : '').toBe('CA');
    expect(hybrid instanceof dom.HTMLInputElement ? hybrid.checked : false).toBe(true);
    expect(existing instanceof dom.HTMLInputElement ? existing.value : '').toBe('https://example.test');
  });

  it('discovers and clicks a Yes/No checkbox pair as one choice group', () => {
    dom.document.body.insertAdjacentHTML('beforeend', `
      <section class="amazon-question">
        <p>If offered employment by Amazon, would you be legally eligible to begin employment immediately?</p>
        <div>
          <label for="eligible-yes">If offered employment by Amazon, would you be legally eligible to begin employment immediately?</label>
          <input id="eligible-yes" type="checkbox" />
          <label for="eligible-no">No</label>
          <input id="eligible-no" type="checkbox" value="no" />
        </div>
      </section>
    `);
    const injectedDiscover = new Function(`return (${discoverWorkdayFields.toString()})`)() as typeof discoverWorkdayFields;
    const field = injectedDiscover().fields.find((candidate) =>
      candidate.label.startsWith('If offered employment by Amazon'));
    const yes = dom.document.querySelector('#eligible-yes');
    const no = dom.document.querySelector('#eligible-no');
    if (!field || !(yes instanceof dom.HTMLInputElement) || !(no instanceof dom.HTMLInputElement)) {
      throw new Error('Amazon-style Yes/No checkbox group was not discovered.');
    }

    let clickCount = 0;
    let changeCount = 0;
    no.addEventListener('click', () => { clickCount += 1; });
    no.addEventListener('change', () => { changeCount += 1; });
    const injectedFill = new Function(`return (${fillWorkdayFields.toString()})`)() as typeof fillWorkdayFields;
    const result = injectedFill([
      { id: field.id, controlType: 'radio', value: 'no' },
    ])[0];

    expect(field).toMatchObject({
      controlType: 'radio',
      alreadyFilled: false,
      options: [{ label: 'Yes', value: 'on' }, { label: 'No', value: 'no' }],
    });
    expect(result).toMatchObject({ status: 'filled' });
    expect(clickCount).toBe(1);
    expect(changeCount).toBe(1);
    expect(no.checked).toBe(true);
    expect(yes.checked).toBe(false);
  });

  it('activates the associated label and satisfies native required-radio validation', () => {
    dom.document.body.insertAdjacentHTML('beforeend', `
      <form id="eligibility-form">
        <fieldset>
          <legend>Would you be legally eligible to begin employment immediately?</legend>
          <label for="radio-yes">Would you be legally eligible to begin employment immediately?</label>
          <input id="radio-yes" type="radio" name="eligibility" value="1" />
          <label for="radio-no">No</label>
          <input id="radio-no" type="radio" name="eligibility" value="2" required />
        </fieldset>
      </form>
    `);
    const field = discoverWorkdayFields().fields.find((candidate) =>
      candidate.label === 'Would you be legally eligible to begin employment immediately?');
    const noLabel = dom.document.querySelector('label[for="radio-no"]');
    const form = dom.document.querySelector('#eligibility-form');
    if (!field || !(noLabel instanceof dom.HTMLLabelElement) || !(form instanceof dom.HTMLFormElement)) {
      throw new Error('Required radio group fixture was not discovered.');
    }
    let labelClickCount = 0;
    noLabel.addEventListener('click', () => { labelClickCount += 1; });

    const injectedFill = new Function(`return (${fillWorkdayFields.toString()})`)() as typeof fillWorkdayFields;
    const result = injectedFill([
      { id: field.id, controlType: 'radio', value: '2' },
    ])[0];

    expect(field).toMatchObject({
      label: 'Would you be legally eligible to begin employment immediately?',
      options: [{ label: 'Yes', value: '1' }, { label: 'No', value: '2' }],
    });
    expect(result).toMatchObject({ status: 'filled' });
    expect(labelClickCount).toBe(1);
    expect(form.checkValidity()).toBe(true);
    expect(new dom.FormData(form).get('eligibility')).toBe('2');
  });

  it('does not fill a field removed from the page after the scan', () => {
    const scan = discoverWorkdayFields();
    dom.document.querySelector('#full-name')?.remove();
    expect(fillWorkdayFields([
      { id: scan.fields[0]!.id, controlType: 'text', value: 'Jordan Lee' },
    ])[0]).toMatchObject({ status: 'skipped', message: 'The field changed since preview.' });
  });

  it('preserves a radio selection made on the page after scanning', () => {
    const group = discoverWorkdayFields().fields.find((field) => field.controlType === 'radio');
    const selected = dom.document.querySelector('input[name="arrangement"][value="remote"]');
    const target = dom.document.querySelector('input[name="arrangement"][value="hybrid"]');
    if (!group || !(selected instanceof dom.HTMLInputElement) || !(target instanceof dom.HTMLInputElement)) {
      throw new Error('Synthetic radio group fixture was not discovered.');
    }
    selected.checked = true;
    const result = fillWorkdayFields([
      { id: group.id, controlType: 'radio', value: 'hybrid' },
    ])[0];
    expect(result).toMatchObject({ status: 'skipped', message: 'Existing radio selection was preserved.' });
    expect(selected.checked).toBe(true);
    expect(target.checked).toBe(false);
  });

  it('preserves a checkbox already in the explicitly requested unchecked state', () => {
    const checkbox = discoverWorkdayFields().fields.find((field) => field.controlType === 'checkbox');
    expect(checkbox).toBeDefined();
    const input = dom.document.querySelector('input[type="checkbox"]');
    if (!checkbox || !(input instanceof dom.HTMLInputElement)) {
      throw new Error('Synthetic checkbox fixture was not discovered.');
    }
    const result = fillWorkdayFields([
      { id: checkbox.id, controlType: 'checkbox', value: 'unchecked', observedChecked: checkbox.alreadyFilled },
    ])[0];
    expect(result).toMatchObject({ status: 'skipped', message: 'Existing checkbox state was preserved.' });
    expect(input.checked).toBe(false);
  });

  it('preserves checkbox changes made on the page after scanning', () => {
    const checkbox = discoverWorkdayFields().fields.find((field) => field.controlType === 'checkbox');
    const input = dom.document.querySelector('input[type="checkbox"]');
    if (!checkbox || !(input instanceof dom.HTMLInputElement)) {
      throw new Error('Synthetic checkbox fixture was not discovered.');
    }
    input.checked = true;
    const result = fillWorkdayFields([
      { id: checkbox.id, controlType: 'checkbox', value: 'unchecked', observedChecked: checkbox.alreadyFilled },
    ])[0];
    expect(result).toMatchObject({ status: 'skipped', message: 'Checkbox state changed since preview.' });
    expect(input.checked).toBe(true);
  });
});
