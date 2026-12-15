/**
 * Column definitions for the unified entries table.
 * Superset of existing entry columns plus segment chip and hidden sort rank.
 */
import { ENTRY_POSITION_FIELD, entryPositionBadge, hasEntryPositions } from './entryPosition';
import { participantProfileModal } from 'components/modals/participantProfileModal';
import { formatParticipant } from '../../common/formatters/participantFormatter';
import { SELECT_ALL_FILTERED } from 'components/tables/common/selectAllHeader';
import { flightsFormatter } from '../../common/formatters/flightsFormatter';
import { teamProfileModal } from 'components/modals/teamProfileModal';
import { teamsFormatter } from '../../common/formatters/teamsFormatter';
import { createGroupedSorter, SEGMENT_LABELS } from './segmentSorter';
import { LOCK_VISIBLE_CLASS, applyColumnVisibility } from '../../common/columnIsVisible';
import { numericEditor } from '../../common/editors/numericEditor';
import { getRatingColumns } from '../../common/getRatingColumns';
import { cellBorder } from '../../common/formatters/cellBorder';
import { navigateToEvent } from '../../common/navigateToEvent';
import { isSeedingEnabled } from '../seeding/seedingState';
import { entryStatusConstants } from 'competition-factory';
import { qualifyingPathLabels } from './entryPath';
import { headerMenu } from '../../common/headerMenu';
import { GROUPED_RANK } from './rotatingPartners';
import type { SortState } from './segmentSorter';
import { t } from 'i18n';

// Constants
import { CENTER, LEFT } from 'constants/tmxConstants';

const { WILDCARD, SPECIAL_EXEMPT, JUNIOR_EXEMPT, ORGANISER_ACCEPTANCE } = entryStatusConstants;

// The Grouping column already conveys the segment (Accepted / Qualifying /
// Alternates / Ungrouped / Withdrawn). The Status column therefore only needs to
// surface the *special* acceptance types that Grouping collapses into "Accepted";
// plain direct acceptances (and alternate/ungrouped/withdrawn) render blank.
const SPECIAL_STATUS_LABELS: Record<string, string> = {
  [WILDCARD]: 'WC',
  [SPECIAL_EXEMPT]: 'SE',
  [JUNIOR_EXEMPT]: 'JE',
  [ORGANISER_ACCEPTANCE]: 'OA',
};

const SEGMENT_COLORS: Record<number, { bg: string; text: string }> = {
  // --chc-success / -info / -warning / -light / -danger were never defined, so only these fallbacks ever
  // rendered, in every theme. Palette fills with their inks instead.
  0: { bg: 'var(--chc-container-success)', text: 'var(--chc-on-success)' },
  1: { bg: 'var(--chc-container-info)', text: 'var(--chc-on-info)' },
  2: { bg: 'var(--chc-container-warning)', text: 'var(--chc-on-warning)' },
  3: { bg: 'var(--chc-bg-tertiary)', text: 'var(--chc-text-primary)' },
  4: { bg: 'var(--chc-container-danger)', text: 'var(--chc-on-danger)' },
};

function segmentFormatter(cell: any) {
  const rank = cell.getRow().getData()._segmentRank;
  const label = SEGMENT_LABELS[rank] ?? '?';
  const colors = SEGMENT_COLORS[rank] ?? SEGMENT_COLORS[4];
  const el = document.createElement('span');
  el.className = 'tag';
  el.style.cssText = `background:${colors.bg};color:${colors.text};font-size:0.7rem;padding:2px 6px;border-radius:4px`;
  // Grouped rows are virtual (never entries): an outline in the cell's own colour, not a filled chip,
  // sets them apart from the real segments in both light and dark themes
  if (rank === GROUPED_RANK) el.style.cssText = 'font-size:0.7rem;padding:1px 5px;border-radius:4px;border:1px dashed';
  el.textContent = label;
  return el;
}

// A Grouped row is an individual who is already partnered: say with whom, under the name.
function withPartnerNote(element: any, data: any) {
  if (!data._grouped || !data._partnerNames || !(element instanceof HTMLElement)) return element;
  const note = document.createElement('div');
  note.style.cssText = 'font-size:0.75rem;opacity:0.7';
  note.textContent = `${t('entries.pairedWith')} ${data._partnerNames}`;
  element.appendChild(note);
  return element;
}

function statusFormatter(cell: any) {
  const data = cell.getRow().getData();
  if (data._isSeparator) return '';
  const label = SPECIAL_STATUS_LABELS[data.entryStatus];
  if (!label) return ''; // conveyed by the Grouping chip (or a plain direct acceptance)
  const el = document.createElement('span');
  el.className = 'tag';
  el.style.cssText =
    'background:var(--tmx-accent-purple);color:var(--tmx-text-inverse);font-size:0.7rem;padding:2px 6px;border-radius:4px';
  // the entry's place within its own status, e.g. "WC 2"
  el.textContent = data._statusOrdinal ? `${label} ${data._statusOrdinal}` : label;
  el.title = data.entryStatus;
  return el;
}

// The "#" cell: the group position as a badge tinted by the entry's group, named in words for hover and
// assistive tech (title + aria-label). Rows with no position stay blank.
function entryPositionFormatter(cell: any) {
  const badge = entryPositionBadge(cell.getRow().getData());
  if (!badge) return '';
  const el = document.createElement('span');
  el.className = `tmx-entry-position-badge is-${badge.group}`;
  el.dataset.entryGroup = badge.group;
  el.textContent = badge.text;
  el.title = badge.tooltip;
  el.setAttribute('aria-label', badge.tooltip);
  return el;
}

type UnifiedColumnsParams = {
  entries: any[];
  hasDrawDefinitions?: boolean;
  sortState: SortState;
};

export function getUnifiedColumns({ entries, hasDrawDefinitions, sortState }: UnifiedColumnsParams): any[] {
  const teams = entries.find((entry) => entry.participant?.teams?.length);
  const ratingColumns = getRatingColumns(entries, 'entry');
  const hasDrawPosition = entries.some((entry) => entry.drawPosition);
  const seeding = entries.find((entry) => entry.seedNumber);
  const ranking = entries.find((entry) => entry.ranking);
  const showPositions = hasEntryPositions(entries);
  // each QUALIFYING entry's path to MAIN, as Generate wrote it (read-only; the builder decides it)
  const paths = qualifyingPathLabels(entries);
  const pathOf = (data: any) => (data?._isSeparator ? '' : (paths.get(data?.participantId) ?? ''));

  return applyColumnVisibility([
    {
      // No cellClick here: this table uses `selectableRows: true`, so a row-level
      // click listener already toggles selection for clicks anywhere in the row
      // (including this cell). The checkbox formatter handles direct checkbox
      // clicks (it stopPropagations). Adding cellClick: toggleSelect on top would
      // double-toggle (net-zero) on clicks in the cell area outside the checkbox.
      ...SELECT_ALL_FILTERED,
      formatter: 'rowSelection',
      headerSort: false,
      responsive: false,
      hozAlign: LEFT,
      width: 5,
    },
    {
      // Each entry's entryPosition, as the record holds it, plus the column-selector menu (matches the
      // participants / matchUps tables). The header is drawn by titleFormatter, not `title`, so the
      // column stays out of the toggle menu and the saved visibility map: hiding it would take the menu
      // with it. A record with no positions at all keeps the row number, so the column never goes blank.
      formatter: showPositions ? entryPositionFormatter : 'rownum',
      headerMenu: headerMenu({}),
      field: ENTRY_POSITION_FIELD,
      titleFormatter: () => '#',
      headerSort: showPositions,
      headerHozAlign: CENTER,
      hozAlign: CENTER,
      responsive: false,
      width: 65,
    },
    {
      title: t('ui.grouping'),
      field: 'segment',
      cssClass: LOCK_VISIBLE_CLASS,
      formatter: segmentFormatter,
      hozAlign: CENTER,
      headerHozAlign: CENTER,
      headerSort: false,
      // 120 fits the longest labels ("Qualifying", "Alternates") with their
      // 6px chip padding + Tabulator's own cell padding, with breathing
      // room for the slightly wider rendering when the row is selected.
      // Was 95, which clipped even the shorter "Accepted" badge into "..."
      width: 120,
    },
    {
      formatter: (cell: any) => {
        if (cell.getRow().getData()._isSeparator) return '';
        const onClick = (params: any) => {
          const clickedParticipant = params?.individualParticipant || params?.participant;
          const participantId = clickedParticipant?.participantId || cell.getRow().getData().participantId;
          if (!participantId) return;
          const table = cell.getTable();
          const participantIds = (table.getData() as any[])
            .filter((r: any) => !r._isSeparator)
            .map((r: any) => r.participant?.participantId || r.participantId)
            .filter(Boolean);
          participantProfileModal({ participantId, participantIds, readOnly: true });
        };
        const element = (formatParticipant(onClick, { participantDetail: 'ADDRESS' }) as any)(
          cell,
          undefined,
          'sideBySide',
        );
        return withPartnerNote(element, cell.getRow().getData());
      },
      sorter: (a: any, b: any) =>
        (a?.participantName ?? '').localeCompare(b?.participantName ?? '', undefined, { numeric: true }),
      field: 'participant',
      cssClass: LOCK_VISIBLE_CLASS,
      responsive: false,
      resizable: false,
      minWidth: 200,
      widthGrow: 1,
      title: t('tables.entries.name'),
    },
    {
      sorterParams: { alignEmptyValues: 'bottom' },
      visible: !!ranking,
      resizable: false,
      sorter: 'number',
      field: 'ranking',
      title: t('tables.entries.rank'),
      width: 70,
    },
    ...ratingColumns,
    {
      sorter: (a: any, b: any) => a?.[0]?.participantName?.localeCompare(b?.[0]?.participantName),
      // The pill names one team, so it opens that team's card, as on the participants page,
      // rather than navigating away to the whole TEAM list.
      formatter: teamsFormatter(({ participantId }) => {
        if (participantId) teamProfileModal({ participantId });
      }),
      field: 'participant.teams',
      visible: !!teams,
      title: t('tables.entries.teams'),
      responsive: false,
      resizable: false,
      minWidth: 100,
    },
    {
      editor: numericEditor({ maxValue: entries?.length || 0, decimals: false, field: 'seedNumber' }),
      formatter: (cell: any) => {
        if (cell.getRow().getData()._isSeparator) return '';
        if (isSeedingEnabled(cell.getTable())) return cellBorder(cell);
        const value = cell.getValue();
        return value ?? '';
      },
      editable: (cell: any) => {
        const data = cell.getRow().getData();
        if (data._isSeparator) return false;
        if (!isSeedingEnabled(cell.getTable())) return false;
        // Only seedable segments (accepted=0, qualifying=1)
        return data._segmentRank <= 1;
      },
      sorterParams: { alignEmptyValues: 'bottom' },
      visible: !!seeding,
      field: 'seedNumber',
      hozAlign: CENTER,
      resizable: false,
      sorter: 'number',
      title: t('tables.entries.seed'),
      maxWidth: 70,
    },
    {
      sorterParams: { alignEmptyValues: 'bottom' },
      visible: !!hasDrawPosition,
      field: 'drawPosition',
      hozAlign: CENTER,
      resizable: false,
      sorter: 'number',
      title: t('tables.entries.drawPosition'),
      maxWidth: 70,
    },
    {
      formatter: (cell: any) => pathOf(cell.getRow().getData()),
      sorter: (_a: any, _b: any, aRow: any, bRow: any) => pathOf(aRow.getData()).localeCompare(pathOf(bRow.getData())),
      title: t('tables.entries.path'),
      visible: paths.size > 0,
      field: 'qualifyingPath',
      headerSort: true,
      minWidth: 120,
    },
    {
      formatter: (cell: any) => {
        if (cell.getRow().getData()._isSeparator) return '';
        return (flightsFormatter(navigateToEvent) as any)(cell);
      },
      sorter: (a: any, b: any) =>
        (a?.[0]?.drawName ?? '').localeCompare(b?.[0]?.drawName ?? '', undefined, { numeric: true }),
      title: t('tables.entries.flights'),
      visible: !!hasDrawDefinitions,
      responsive: true,
      field: 'flights',
      minWidth: 100,
      widthGrow: 1,
    },
    {
      formatter: statusFormatter,
      responsive: false,
      resizable: false,
      sorter: 'string',
      title: t('tables.entries.status'),
      field: 'status',
      hozAlign: CENTER,
      headerHozAlign: CENTER,
      maxWidth: 80,
    },
    {
      field: '_segmentRank',
      sorter: createGroupedSorter(sortState),
      visible: false,
    },
  ]);
}
