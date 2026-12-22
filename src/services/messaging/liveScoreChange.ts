// Compare only visible score fields. Session versions, clock ticks and fresh REST objects
// can all change without a single game or point changing.
const visibleScore = (score: any): string | undefined => {
  if (!Array.isArray(score?.sets) || !score.sets.length) return score?.scoreStringSide1 || undefined;
  return JSON.stringify(
    score.sets.map((set: any) => [
      set?.side1Score ?? 0,
      set?.side2Score ?? 0,
      set?.side1TiebreakScore,
      set?.side2TiebreakScore,
      set?.side1PointScore,
      set?.side2PointScore,
    ]),
  );
};

export function scoreChangeTime(before: unknown, after: unknown, previous?: number): number | undefined {
  const oldScore = visibleScore(before);
  const newScore = visibleScore(after);
  if (!oldScore || !newScore) return undefined;
  return oldScore === newScore ? previous : Date.now();
}

const duration = 2400;

// Reformatting a table row or morphing a draw may replace the DOM before the cue ends.
// Resume at its actual age. Repeated renders never start another full pulse.
export function highlightLiveChange(element: HTMLElement, changedAt?: number): void {
  if (!changedAt || !element.animate) return;
  const age = Math.max(0, Date.now() - changedAt);
  if (age >= duration) return;
  const id = 'tmx-score-change-' + changedAt;
  for (const current of element.getAnimations()) {
    if (current.id === id) return;
    if (current.id.startsWith('tmx-score-change-')) current.cancel();
  }
  const reduced = globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mark = 'inset 0 -0.15rem 0 currentColor';
  const tint = 'inset 0 0 0 10rem color-mix(in srgb, var(--chc-text-primary) 8%, transparent)';
  const initial = { boxShadow: mark + ', ' + tint };
  element.animate([initial, reduced ? initial : { boxShadow: 'none' }], {
    id,
    duration,
    delay: -age,
    easing: reduced ? 'linear' : 'ease-out',
  });
}
