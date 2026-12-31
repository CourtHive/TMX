/**
 * Create matchUps table with scoring and predictive accuracy.
 * Dynamically calculates predictive accuracy for all rating types present in participant data.
 */
import { refreshTournamentCrowdActivity } from 'services/crowd/tournamentCrowdPoller';
import { refreshReconciliationIndex } from 'services/crowd/delegatedReconciliation';
import { rememberHydratedDraws } from 'services/transitions/scoreActionPermitted';
import { createTabHeaderTitle, trackSelectedRows } from '../common/tabHeaderTitle';
import { fitTableToViewportBottom } from 'functions/heightToViewportBottom';
import { subscribeCrowdActivity } from 'services/crowd/crowdActivityIndex';
import { mapMatchUp } from 'pages/tournament/tabs/matchUpsTab/mapMatchUp';
import { headerSortElement } from '../common/sorters/headerSortElement';
import { dropHiddenSelection } from '../common/dropHiddenSelection';
import { TabulatorFull as Tabulator } from 'tabulator-tables';
import { destroyTable } from 'pages/tournament/destroyTable';
import { tournamentEngine } from 'services/factory/engine';
import { findAncestor } from 'services/dom/parentAndChild';
import { venueTimeZone } from 'functions/venueTimeFrame';
import { fixtures, unwrapOr } from 'competition-factory';
import { getMatchUpColumns } from './getMatchUpColumns';
import { getPresentRatings } from './getPresentRatings';
import { displayConfig } from 'config/displayConfig';
import { HOTKEY_FIELD } from './hotkeyScoreField';
import { hotKeyScoring } from './hotKeyScoring';
import { t } from 'i18n';

// constants
import { NONE, TOURNAMENT_MATCHUPS } from 'constants/tmxConstants';

const { ratingsParameters } = fixtures;

/** `footerElement`: Tabulator's own footer slot, which the matchUps tab fills with its status chips. */
export function createMatchUpsTable({ footerElement }: { footerElement?: HTMLElement } = {}): {
  table: any;
  data: any[];
  presentRatings: Set<string>;
  replaceTableData: () => void;
} {
  let table: any;
  let presentRatings = new Set<string>();

  const { setFocusData } = hotKeyScoring();

  const getTableData = () => {
    const hydrated =
      tournamentEngine.allTournamentMatchUps({
        participantsProfile: { withISO2: true, withScaleValues: true },
        contextProfile: { withCompetitiveness: true },
      }).matchUps || [];
    // score cells ask the factory about their matchUp as they render; this read is handed back, not repeated
    rememberHydratedDraws(hydrated);
    const matchUps = hydrated.filter(({ matchUpStatus }: any) => matchUpStatus !== 'BYE');

    // Recompute which completed matchUps carry an unconfirmed delegated outcome
    // from a non-participant scorekeeper (feeds the reconciliation badge).
    const participants =
      tournamentEngine.getParticipants({ withIndividualParticipants: true, withScaleValues: true }).participants ?? [];
    presentRatings = getPresentRatings(participants);
    refreshReconciliationIndex(matchUps, participants);

    const participantNames = new Map(participants.map((p) => [p.participantId, p.participantName]));
    // An empty zone means the Factory refused the frame. Passing undefined would resolve it again per cell.
    const timeZone = venueTimeZone() ?? '';
    const rowContext = { participantNames, timeZone };
    return matchUps.map((matchUp) => mapMatchUp(matchUp, rowContext));
  };

  const replaceTableData = () => {
    table.replaceData(getTableData());
  };

  const data = getTableData();
  const columns = (getMatchUpColumns as any)({ data, replaceTableData, setFocusData });

  const render = (data: any[]) => {
    destroyTable({ anchorId: TOURNAMENT_MATCHUPS });
    const element = document.getElementById(TOURNAMENT_MATCHUPS)!;
    const headerElement = findAncestor(element, 'section')?.querySelector('.tabHeader') as HTMLElement;

    table = new Tabulator(element, {
      headerSortElement: headerSortElement(['complete', 'duration', 'score', 'scheduledTime']),
      height: window.innerHeight * (displayConfig.get().tableHeightMultiplier ?? 0.85),
      placeholder: t('ui.noMatches'),
      layout: 'fitColumns',
      ...(footerElement && { footerElement }),
      reactiveData: true,
      index: 'matchUpId',
      columns,
      data,
    });
    // to the window's bottom, footer chips and all — not a fraction of the window (fitTableToViewportBottom)
    table.on('tableBuilt', () => fitTableToViewportBottom(table, element, { gap: 8 }));
    const title = createTabHeaderTitle({ label: t('pages.matchUps.title'), count: data.length, selected: 0 });
    headerElement?.replaceChildren(title.element);
    trackSelectedRows(table, title);
    // a bulk action must not reach a matchUp the filters hide
    dropHiddenSelection(table);
    table.on('dataFiltered', (_filters: any, rows: any[]) => {
      const matchUps = rows.map((row) => row.getData().matchUp);
      title.setCount(matchUps.length);

      // Calculate predictive accuracy for each present rating type
      for (const scaleName of presentRatings) {
        const params = ratingsParameters[scaleName];
        if (!params) continue;

        const elementId = `${scaleName.toLowerCase()}PredictiveAccuracy`;
        const element = document.getElementById(elementId);
        if (!element) continue;

        const [rangeA, rangeB] = params.range || [0, 100];
        const rangeSpan = Math.abs(rangeB - rangeA);
        const zoneMargin = rangeSpan * 0.05;

        const { accuracy } = unwrapOr(
          tournamentEngine.getPredictiveAccuracy({
            valueAccessor: params.accessor,
            scaleName,
            zoneMargin,
            matchUps,
          }),
          { accuracy: undefined as any },
        );
        if (accuracy?.percent) {
          element.style.display = '';
          element.innerHTML = `${scaleName} ${accuracy.percent}%`;
        } else {
          element.style.display = NONE;
        }
      }
    });
  };

  render(data);

  // ─── Crowd activity → row reformat ──────────────────────────────────────
  // The tournament owns the poll (services/crowd/tournamentCrowdPoller, started in
  // tournamentDisplay) so the draw view gets crowd data too. This table only
  // reformats the rows whose count moved, so the score-cell badge and the
  // "View crowd trackers (N)" menu item stay current.
  const unsubscribeCrowd = subscribeCrowdActivity((matchUpId: string) => {
    try {
      const row = table.getRow(matchUpId);
      if (!row) return;
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused.classList.contains(HOTKEY_FIELD) &&
        row.getElement()?.contains(focused)
      ) {
        // Keep focus and a partially typed result intact while scores arrive.
        if (focused.dataset.refreshOnBlur) return;
        focused.dataset.refreshOnBlur = 'true';
        focused.addEventListener(
          'blur',
          () => {
            delete focused.dataset.refreshOnBlur;
            if (focused.isConnected) row.reformat();
          },
          { once: true },
        );
      } else row.reformat();
    } catch {
      // Row may not exist on this table view; ignore.
    }
  });
  table.on('tableDestroyed', () => unsubscribeCrowd());
  // Opening the view asks for current crowd state now rather than on the next poll tick — the relay or the
  // provider's crowd-scoring setting may have become available after the tournament opened.
  void refreshTournamentCrowdActivity();

  return { table, data, presentRatings, replaceTableData };
}
