import { tournamentEngine } from 'services/factory/engine';

const SCORE = 'SCORE';

// Hydrated matchUp -> every hydrated matchUp of its draw, as one read of the tournament returned them. Held weakly:
// the pairing lasts exactly as long as the hydrated objects a table holds, so a refresh replaces it.
const hydratedDraws = new WeakMap<object, any[]>();
// Hydrated matchUp -> whether the factory offers SCORE on it. One answer per hydrated object.
const offers = new WeakMap<object, boolean>();

/** Scoring and removing a recorded result are separate factory permissions. */
export function scoreActionPermitted(matchUp: { drawId?: string; matchUpId?: string }): boolean {
  const { drawId, matchUpId } = matchUp;
  if (!drawId || !matchUpId) return false;
  const { validActions } = tournamentEngine.matchUpActions({ drawId, matchUpId });
  return !!validActions?.some(({ type }) => type === SCORE);
}

/**
 * Keep the matchUps one read of the tournament hydrated, so a later question about one of them does not hydrate its
 * draw again. Pass every matchUp the read returned, BYEs included: the factory walks the whole draw.
 */
export function rememberHydratedDraws(matchUps: any[]): void {
  const byDraw = new Map<string, any[]>();
  for (const matchUp of matchUps) {
    const drawMatchUps = byDraw.get(matchUp.drawId) ?? [];
    if (!drawMatchUps.length) byDraw.set(matchUp.drawId, drawMatchUps);
    drawMatchUps.push(matchUp);
    hydratedDraws.set(matchUp, drawMatchUps);
  }
}

/**
 * Whether an empty score cell may offer entry: the factory's SCORE action, nothing inferred here.
 *
 * Asked by the cell's formatter, so only for rows a table renders, and once per hydrated matchUp. The click handler
 * does not use this: it asks `scoreActionPermitted` against the tournament as it stands at the click.
 */
export function scoreEntryPermitted(matchUp: any): boolean {
  if (!matchUp?.drawId || !matchUp?.matchUpId) return false;
  const known = offers.get(matchUp);
  if (known !== undefined) return known;
  const { drawId, matchUpId } = matchUp;
  const inContextDrawMatchUps = hydratedDraws.get(matchUp);
  const params: any = { drawId, matchUpId, ...(inContextDrawMatchUps && { inContextDrawMatchUps }) };
  const { validActions } = tournamentEngine.matchUpActions(params);
  const offered = !!validActions?.some(({ type }) => type === SCORE);
  offers.set(matchUp, offered);
  return offered;
}
