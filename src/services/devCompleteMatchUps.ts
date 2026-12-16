/**
 * Dev utility to complete all matchUps in the currently viewed structure.
 * Auto-detects drawId/structureId from the URL hash.
 * Uses mutationRequest so it works in client/server environments.
 * Completes every matchUp that CAN be completed. In a lucky draw that stops before a lucky loser choice by
 * itself: the round the lucky loser is fed into keeps an open position until one is placed, so none of its
 * matchUps is ready (measured in the factory on lucky draws of 5 to 48, and pinned there).
 *
 * ## This used to be a hand-rolled loop, and the loop had a defect
 *
 * It selected work with `readyToScore && !winningSide && matchUpStatus !== 'BYE'`. A
 * `DOUBLE_WALKOVER` has **no winningSide** — both sides exited — so a director's deliberate entry
 * passed that filter and was OVERWRITTEN with a generated result, with `allowChangePropagation:
 * true` to let it override. Found by CA 2026-09-23 while investigating exit propagation, where the
 * button was quietly replacing the very statuses under investigation.
 *
 * The factory's `completeDrawMatchUps` has always refused that (it skips `DOUBLE_WALKOVER` and
 * `DOUBLE_DEFAULT` explicitly). The only reason this file existed was that the factory method
 * filtered by stage and round but never by STRUCTURE, and this control is scoped to the structure a
 * director is looking at. `structureIds` was added there instead — competition-factory#4971 — so the
 * duplicate could go away rather than be repaired.
 *
 * Also gone with it: the multi-pass loop (the factory method has its own), and the CONTAINER →
 * children expansion for round robin. The factory accepts either the container id or a child id;
 * passing children to a version that only matched top-level ids completed NOTHING and said nothing,
 * which is why that behaviour is pinned by a test there.
 */
import { renderEventsTab } from 'pages/tournament/tabs/eventsTab/eventsTab';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { logMutationError } from 'functions/logMutationError';

// constants
import { COMPLETE_DRAW_MATCHUPS } from 'constants/mutationConstants';

function getHashSegment(name: string): string | undefined {
  const hash = globalThis.location.hash.replace('#/', '').split('/');
  const idx = hash.indexOf(name);
  return idx >= 0 ? hash[idx + 1] : undefined;
}

type CompleteMatchUpsArgs = {
  drawId?: string;
  structureId?: string;
  /** stop after this many rounds, counted from the structure's first round still to play (`completionRounds.ts`) */
  roundsToComplete?: number;
};

export function completeMatchUps({ drawId, structureId, roundsToComplete }: CompleteMatchUpsArgs = {}): void {
  // Auto-detect from current route: .../draw/:drawId/structure/:structureId
  if (!drawId) drawId = getHashSegment('draw');
  if (!structureId) structureId = getHashSegment('structure');

  if (!drawId) return console.log('No drawId — navigate to a draw view first');

  const params: any = { drawId };
  // omitted, the factory completes every structure in the draw — which is what the dev console
  // wants when it is invoked from outside a structure view
  if (structureId) params.structureIds = [structureId];
  if (roundsToComplete) params.roundsToComplete = roundsToComplete;

  mutationRequest({
    methods: [{ method: COMPLETE_DRAW_MATCHUPS, params }],
    callback: (result: any) => {
      if (!result?.success) {
        logMutationError('devCompleteMatchUps', result);
        return;
      }
      // factory versions that name it: the round whose lucky loser is still to be chosen
      if (result.awaitingLuckySelection?.length) console.log('Lucky draw — awaiting lucky loser selection');
      reRenderCurrentView(drawId, structureId);
    },
  });
}

/**
 * Render the draw again where the operator is: the same structure and view, from the updated record.
 *
 * Navigo does not re-run a route whose hash is unchanged, so this used to navigate to the event and back, the
 * return trip in a `setTimeout(0)` so Navigo would resolve it. That trip rendered the event's ENTRIES first, and the
 * browser is free to paint between two tasks: once a draw took long enough to render, the entries table flashed on
 * screen before the completed structure (CA, 2026-12-16). Rendering the events tab directly, with the route's own
 * params, draws nothing else, and the hash never changes, so there is no route to re-resolve.
 */
function reRenderCurrentView(drawId?: string, structureId?: string): void {
  const eventId = getHashSegment('event');
  const roundsView = getHashSegment('view');
  renderEventsTab({ eventId, drawId, structureId, renderDraw: true, roundsView });
}
