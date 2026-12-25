/**
 * Name an icon-only button (Mentat design standards, section 8): an `aria-label` for screen readers and a `title`
 * for the pointer, set together so a toggle that changes one cannot leave the other stale.
 */
export function nameIconButton(button: HTMLElement, label: string): void {
  button.title = label;
  button.setAttribute('aria-label', label);
}
