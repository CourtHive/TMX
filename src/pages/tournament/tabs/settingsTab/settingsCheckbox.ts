/**
 * A checkbox for a Settings panel built by hand, drawn as the form renderer draws its own (`renderField`'s
 * `checkbox: true`): an `is-checkradio` input, then the label that draws its box. A bare input showed the browser's
 * own checkbox, a different size and look from every other checkbox in Settings (CA, 27 December 2026).
 */
export function settingsCheckbox(id: string, text: string): { row: HTMLElement; input: HTMLInputElement } {
  const row = document.createElement('div');
  row.className = 'settings-checkbox';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'is-checkradio is-success';
  input.id = id;
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = text;
  row.append(input, label);
  return { row, input };
}
