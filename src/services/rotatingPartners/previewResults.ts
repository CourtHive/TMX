import type { DryRunResult, RotatingPartnerContribution, RotatingPartnerStanding } from 'tods-competition-factory';

type MethodResult = { error?: unknown; info?: unknown; [key: string]: unknown };
type StandingsResult = { contributions: RotatingPartnerContribution[]; standings: RotatingPartnerStanding[] };

/** A preview's per-method results have the executionQueue shape: one object per method. */
function isMethodResult(value: unknown): value is MethodResult {
  return typeof value === 'object' && value !== null;
}

/** Why a preview was refused: the refusing method's info, else the queue's own error. */
export function previewRefusal(preview: DryRunResult): string | undefined {
  const refusal = preview.results.find((entry) => isMethodResult(entry) && !!entry.error);
  const info = isMethodResult(refusal) ? refusal.info : undefined;
  return typeof info === 'string' ? info : preview.error?.message;
}

/** The rotating partner standings a preview's last method read; empty when that method returned none. */
export function previewStandings(preview: DryRunResult): StandingsResult {
  const result = preview.results.at(-1);
  if (!isMethodResult(result) || result.error) return { contributions: [], standings: [] };
  const { contributions, standings } = result;
  return {
    contributions: Array.isArray(contributions) ? contributions : [],
    standings: Array.isArray(standings) ? standings : [],
  };
}
