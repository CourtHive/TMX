import { burstChart, fromFactoryDrawData, createCourtSvg, CourtSport } from 'courthive-components';
import { requestTournamentUpdatedAt, sendTournament } from 'services/apis/servicesApi';
import { aggregateMatchUps, donutChart } from '@courthive/scoring-visualizations';
import { isActiveProviderAdmin } from 'services/authentication/isProviderAdmin';
import { consoleGrantsRoute, consoleUrl } from 'services/navigation/consoleUrl';
import { resolveActiveProvider } from 'services/provider/resolveActiveProvider';
import { confirmModal, openModal } from 'components/modals/baseModal/baseModal';
import { hasSchedulingDemoScript } from 'services/clock/schedulingDemoScript';
import { saveTournamentRecord } from 'services/storage/saveTournamentRecord';
import { openRegistrationProfileEditor } from './registrationProfileEditor';
import { navigateToEvent } from 'components/tables/common/navigateToEvent';
import { editTournamentImage } from 'components/modals/tournamentImage';
import { enterMatchUpScore } from 'services/transitions/scoreMatchUp';
import { reportSaveOutcome } from 'services/apis/reportSaveOutcome';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { getLoginState } from 'services/authentication/loginState';
import { printFactSheet } from 'components/modals/printFactSheet';
import { tournamentEngine } from 'services/factory/engine';
import { tmxToast } from 'services/notifications/tmxToast';
import { sanitizeHtml } from 'utilities/sanitizeHtml';
import { openNotesEditor } from './notesEditorModal';
import type { StructureInfo } from './dashboardData';
import { success } from 'components/notices/success';
import { failure } from 'components/notices/failure';
import { featureFlags } from 'config/featureFlags';
import { renderOverview } from './renderOverview';
import { tmx2db } from 'services/storage/tmx2db';
import { context } from 'services/context';
import { t } from 'i18n';
import {
  durableSave,
  forgetOfflineSyncPoint,
  rememberOfflineSyncPoint,
  saveConditionFor,
} from 'services/apis/durableSave';

// constants
import { ADD_TOURNAMENT_TIMEITEM, SET_TOURNAMENT_NOTES } from 'constants/mutationConstants';
import { FORMAT_WIZARD_ACTION_BUTTON, TOURNAMENT } from 'constants/tmxConstants';

const ICON_BTN_STYLE =
  'background:var(--tmx-bg-primary); border:1px solid var(--tmx-border-primary); border-radius:4px; padding:4px 8px; cursor:pointer; font-size:14px; color:var(--tmx-text-primary);';

export function createImagePanel(imageUrl?: string, courtSvgSport?: string): HTMLElement {
  const panel = document.createElement('div');
  panel.style.cssText =
    'border-radius:8px; overflow:hidden; cursor:pointer; display:flex; align-items:center; justify-content:center; min-height:200px;';

  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl;
    img.style.cssText = 'border-radius:8px; width:100%; object-fit:cover; max-height:300px;';
    img.alt = t('dashboard.tournamentImage');
    panel.appendChild(img);
    panel.style.background = '';
  } else if (courtSvgSport) {
    const svg = createCourtSvg(courtSvgSport as CourtSport);
    if (svg) {
      svg.style.width = '100%';
      svg.style.height = 'auto';
      svg.style.maxHeight = '300px';
      svg.style.opacity = '0.7';
      svg.style.padding = '16px';
      panel.appendChild(svg);
    }
  } else {
    const placeholder = document.createElement('div');
    placeholder.style.cssText = 'text-align:center; color:var(--tmx-text-muted); padding:24px; font-size:0.95rem;';
    placeholder.innerHTML = `<i class="fa fa-camera" style="font-size:48px; margin-bottom:8px; display:block;"></i>${t('dashboard.noTournamentImage')}`;
    panel.appendChild(placeholder);
  }

  panel.addEventListener('click', () => {
    editTournamentImage({
      callback: () => renderOverview(),
    });
  });

  return panel;
}

export function createNotesPanel(notes?: string): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'dash-panel dash-panel-notes';
  panel.style.cssText = 'position:relative; min-height:200px; overflow:auto; max-height:300px;';

  const notesView = document.createElement('div');
  notesView.className = 'ql-container ql-snow content';
  notesView.style.border = 'none';

  const hasContent = notes && notes.replaceAll(/<[^>]*>/g, '').trim().length > 0;
  if (hasContent) {
    notesView.innerHTML = sanitizeHtml(notes);
  } else {
    const placeholder = document.createElement('div');
    placeholder.style.cssText =
      'display:flex; align-items:center; justify-content:center; height:100%; min-height:160px; color:var(--tmx-text-muted); text-align:center; font-size:0.95rem;';
    placeholder.innerHTML = `<div><i class="fa fa-file-alt" style="font-size:48px; margin-bottom:8px; display:block;"></i>${t('dashboard.noTournamentInfo')}</div>`;
    notesView.appendChild(placeholder);
  }
  panel.appendChild(notesView);

  const btnContainer = document.createElement('div');
  btnContainer.style.cssText = 'position:absolute; bottom:8px; right:8px; display:flex; gap:4px;';

  const factSheetBtn = document.createElement('button');
  factSheetBtn.style.cssText = ICON_BTN_STYLE;
  factSheetBtn.innerHTML = '<i class="fa fa-file-pdf"></i>';
  factSheetBtn.title = 'Print Fact Sheet';
  factSheetBtn.addEventListener('click', () => printFactSheet());
  btnContainer.appendChild(factSheetBtn);

  const profileBtn = document.createElement('button');
  profileBtn.style.cssText = ICON_BTN_STYLE;
  profileBtn.innerHTML = '<i class="fa fa-clipboard-list"></i>';
  profileBtn.title = 'Edit Registration Profile';
  profileBtn.addEventListener('click', () => openRegistrationProfileEditor());
  btnContainer.appendChild(profileBtn);

  const editBtn = document.createElement('button');
  editBtn.style.cssText = ICON_BTN_STYLE;
  editBtn.innerHTML = '<i class="fa fa-pencil"></i>';
  editBtn.title = t('dashboard.editNotes');
  editBtn.addEventListener('click', () => {
    const notes = tournamentEngine.q.tournamentInfo()?.notes || '';
    openNotesEditor({
      notes,
      onSave: (html) => {
        mutationRequest({ methods: [{ method: SET_TOURNAMENT_NOTES, params: { notes: html } }] });
        notesView.innerHTML = sanitizeHtml(html);
      },
    });
  });
  btnContainer.appendChild(editBtn);
  panel.appendChild(btnContainer);

  return panel;
}

const VALUE_STYLE =
  'font-size:1.5rem; font-weight:bold; margin-bottom:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
const LABEL_STYLE =
  'font-size:0.85rem; color:var(--tmx-text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
const CARD_BASE_STYLE = 'padding:12px 16px; min-width:0; overflow:hidden;';

export function createStatCard(
  label: string,
  value: string | number,
  icon?: string,
  rightLabel?: string,
  /** Render `rightLabel` in a muted/italic style — used for "Set …" prompts
   *  where the slot holds a call-to-action rather than a set value. */
  rightLabelPlaceholder?: boolean,
): HTMLElement {
  const card = document.createElement('div');
  card.className = 'dash-panel dash-panel-blue';
  card.style.cssText = CARD_BASE_STYLE;

  const valueEl = document.createElement('div');
  valueEl.style.cssText = VALUE_STYLE;
  valueEl.textContent = String(value);
  card.appendChild(valueEl);

  const labelEl = document.createElement('div');
  labelEl.style.cssText = LABEL_STYLE;
  if (rightLabel) {
    // Two-column layout for the bottom row: icon+label on the left, a
    // secondary annotation right-justified. Used for the Dates panel to
    // surface the tournament's local timezone alongside the "Dates" label.
    labelEl.style.cssText += ' display:flex; align-items:baseline; justify-content:space-between; gap:8px;';
  }

  const leftSpan = document.createElement('span');
  // flex-shrink:0 so the left label (e.g. "[] Dates") never gets crushed
  // when the right slot carries a longer label like a detected timezone.
  leftSpan.style.cssText = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; flex-shrink:0;';
  if (icon) {
    const iconEl = document.createElement('i');
    iconEl.className = `fa ${icon}`;
    iconEl.style.marginRight = '4px';
    leftSpan.appendChild(iconEl);
  }
  leftSpan.appendChild(document.createTextNode(label));
  labelEl.appendChild(leftSpan);

  if (rightLabel) {
    const rightSpan = document.createElement('span');
    const baseRightStyle = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0;';
    rightSpan.style.cssText = rightLabelPlaceholder
      ? `${baseRightStyle} opacity:0.65; font-style:italic;`
      : `${baseRightStyle} opacity:0.85;`;
    rightSpan.textContent = rightLabel;
    labelEl.appendChild(rightSpan);
  }

  card.appendChild(labelEl);

  return card;
}

export function createDualStatCard(stats: { label: string; value: string | number; icon?: string }[]): HTMLElement {
  const card = document.createElement('div');
  card.className = 'dash-panel dash-panel-blue';
  card.style.cssText = `${CARD_BASE_STYLE} display:flex; gap:16px;`;

  for (const stat of stats) {
    const group = document.createElement('div');
    // min-width:0 lets the flex column shrink below its content's intrinsic
    // size so long labels/values truncate cleanly instead of overflowing.
    group.style.cssText = 'flex:1; min-width:0; overflow:hidden;';

    const valueEl = document.createElement('div');
    valueEl.style.cssText = VALUE_STYLE;
    valueEl.textContent = String(stat.value);
    group.appendChild(valueEl);

    const labelEl = document.createElement('div');
    labelEl.style.cssText = LABEL_STYLE;
    if (stat.icon) {
      const iconEl = document.createElement('i');
      iconEl.className = `fa ${stat.icon}`;
      iconEl.style.marginRight = '4px';
      labelEl.appendChild(iconEl);
    }
    labelEl.appendChild(document.createTextNode(stat.label));
    group.appendChild(labelEl);

    card.appendChild(group);
  }

  return card;
}

export function createTripleStatCard(stats: { label: string; value: string | number; icon?: string }[]): HTMLElement {
  return createDualStatCard(stats);
}

type SunburstView = 'burst' | 'donut';

// Per-user (not per-tournament) preference for the overview chart toggle.
const SUNBURST_VIEW_KEY = 'tmx:overview:sunburstView';
const SUNBURST_VIEW_DEFAULT: SunburstView = 'donut';

function readSunburstView(): SunburstView {
  try {
    const stored = localStorage.getItem(SUNBURST_VIEW_KEY);
    return stored === 'burst' || stored === 'donut' ? stored : SUNBURST_VIEW_DEFAULT;
  } catch {
    return SUNBURST_VIEW_DEFAULT;
  }
}

function writeSunburstView(view: SunburstView): void {
  try {
    localStorage.setItem(SUNBURST_VIEW_KEY, view);
  } catch {
    // storage unavailable
  }
}

// Burst coloring: 'progression' = seed/entry coloring; 'competitive' = winner
// rings colored by matchUp competitiveness. Per-user preference, only relevant
// while the burst (not donut) view is shown.
type BurstColor = 'progression' | 'competitive';

const BURST_COLOR_KEY = 'tmx:overview:burstColor';
const BURST_COLOR_DEFAULT: BurstColor = 'progression';

function readBurstColor(): BurstColor {
  try {
    const stored = localStorage.getItem(BURST_COLOR_KEY);
    return stored === 'progression' || stored === 'competitive' ? stored : BURST_COLOR_DEFAULT;
  } catch {
    return BURST_COLOR_DEFAULT;
  }
}

function writeBurstColor(color: BurstColor): void {
  try {
    localStorage.setItem(BURST_COLOR_KEY, color);
  } catch {
    // storage unavailable
  }
}

const ALL_STRUCTURES = 'all';

export function createSunburstPanel(structures: StructureInfo[], registration: () => HTMLElement): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'dash-panel dash-panel-green';

  let view: SunburstView = readSunburstView();
  let burstColor: BurstColor = readBurstColor();
  let burstInstance: { setColorMode: (m: 'default' | 'competitiveness') => void } | undefined;
  const burstColorOption = (): 'default' | 'competitiveness' =>
    burstColor === 'competitive' ? 'competitiveness' : 'default';

  // Header row: structure dropdown + view toggle
  const header = document.createElement('div');
  header.style.cssText = 'display:flex; align-items:center; gap:8px; margin-bottom:12px;';

  const select = document.createElement('select');
  select.style.cssText =
    'flex:1; min-width:0; padding:4px 8px; border-radius:4px; border:1px solid var(--tmx-border-primary); background:var(--tmx-bg-primary); color:var(--tmx-text-primary);';

  const allOption = document.createElement('option');
  allOption.value = ALL_STRUCTURES;
  allOption.textContent = t('dashboard.allStructures');
  select.appendChild(allOption);

  const registrationOption = new Option(t('dashboard.registration'), 'registration');
  select.append(registrationOption);
  select.setAttribute('aria-label', t('dashboard.chartView'));

  for (const s of structures) {
    const option = document.createElement('option');
    option.value = s.structureId;
    option.textContent = `${s.eventName} — ${s.drawName} — ${s.structureName}`;
    select.appendChild(option);
  }
  header.appendChild(select);

  const toggleBtn = document.createElement('button');
  toggleBtn.style.cssText = ICON_BTN_STYLE;
  const setToggleAppearance = () => {
    const showingBurst = view === 'burst';
    toggleBtn.innerHTML = `<i class="fa ${showingBurst ? 'fa-chart-pie' : 'fa-circle-notch'}"></i>`;
    toggleBtn.title = showingBurst ? t('dashboard.viewCompetitiveness') : t('dashboard.viewBracket');
  };
  setToggleAppearance();
  header.appendChild(toggleBtn);

  const setToggleVisibility = (visible: boolean) => {
    toggleBtn.style.display = visible ? '' : 'none';
  };

  // Burst color toggle (progression ↔ competitive) — only shown in burst view.
  const colorToggleBtn = document.createElement('button');
  colorToggleBtn.style.cssText = ICON_BTN_STYLE;
  const setColorToggleAppearance = () => {
    const competitive = burstColor === 'competitive';
    colorToggleBtn.innerHTML = `<i class="fa ${competitive ? 'fa-fire' : 'fa-seedling'}"></i>`;
    colorToggleBtn.title = competitive
      ? t('dashboard.burstColorCompetitive', { defaultValue: 'Coloring: competitiveness — click for progression' })
      : t('dashboard.burstColorProgression', { defaultValue: 'Coloring: progression — click for competitiveness' });
  };
  setColorToggleAppearance();
  header.appendChild(colorToggleBtn);

  const setColorToggleVisibility = (visible: boolean) => {
    colorToggleBtn.style.display = visible ? '' : 'none';
  };

  panel.appendChild(header);

  const chartDiv = document.createElement('div');
  chartDiv.style.cssText = 'display:flex; justify-content:center;';
  panel.appendChild(chartDiv);

  const renderBurst = (info: StructureInfo) => {
    const eventData = tournamentEngine.q.eventData({ eventId: info.eventId });
    const drawData = eventData?.drawsData
      ?.find((d: any) => d.drawId === info.drawId)
      ?.structures?.find((s: any) => s.structureId === info.structureId);
    if (!drawData) return;

    chartDiv.innerHTML = '';
    const title = `${info.eventName}\n${info.drawName}`;
    const eventHandlers = {
      clickSegment: (data: any) => {
        const matchUp = data?.matchUp;
        if (matchUp?.readyToScore || matchUp?.scoreString) {
          enterMatchUpScore({ matchUpId: matchUp.matchUpId, callback: () => renderStructure(select.value) });
        }
      },
      clickCenter: () => {
        navigateToEvent({
          eventId: info.eventId,
          drawId: info.drawId,
          structureId: info.structureId,
          renderDraw: true,
        });
      },
    };
    burstInstance = burstChart({ width: 500, height: 500, colorMode: burstColorOption(), eventHandlers }).render(
      chartDiv,
      fromFactoryDrawData(drawData),
      title,
    );
  };

  const renderDonut = (info: StructureInfo | null) => {
    const matchUpFilters = info ? { drawIds: [info.drawId], structureIds: [info.structureId] } : undefined;
    const { matchUps = [] } = tournamentEngine.allTournamentMatchUps({
      contextProfile: { withCompetitiveness: true },
      inContext: false,
      matchUpFilters,
    });

    chartDiv.innerHTML = '';
    const title = info ? `${info.eventName} — ${info.drawName}` : t('dashboard.allStructures');
    const slices = aggregateMatchUps(matchUps);
    if (!info) {
      const hasResults = slices.some(({ count }) => count > 0);
      registrationOption.hidden = !hasResults;
      header.style.display = structures.length || hasResults ? 'flex' : 'none';
      if (!hasResults) {
        chartDiv.replaceChildren(registration());
        return;
      }
    }
    donutChart(chartDiv, slices, { width: 500, height: 500, title });
  };

  const renderStructure = (value: string) => {
    if (value === ALL_STRUCTURES || value === registrationOption.value) {
      setToggleVisibility(false);
      setColorToggleVisibility(false);
      if (value === ALL_STRUCTURES) renderDonut(null);
      else chartDiv.replaceChildren(registration());
      return;
    }
    const info = structures.find((s) => s.structureId === value);
    if (!info) return;
    setToggleVisibility(true);
    if (view === 'donut') {
      setColorToggleVisibility(false);
      renderDonut(info);
    } else {
      setColorToggleVisibility(true);
      renderBurst(info);
    }
  };

  toggleBtn.addEventListener('click', () => {
    view = view === 'burst' ? 'donut' : 'burst';
    writeSunburstView(view);
    setToggleAppearance();
    renderStructure(select.value);
  });

  colorToggleBtn.addEventListener('click', () => {
    burstColor = burstColor === 'competitive' ? 'progression' : 'competitive';
    writeBurstColor(burstColor);
    setColorToggleAppearance();
    // Instant recolor without rebuilding the chart.
    burstInstance?.setColorMode(burstColorOption());
  });

  select.addEventListener('change', () => renderStructure(select.value));

  select.value = ALL_STRUCTURES;
  requestAnimationFrame(() => renderStructure(ALL_STRUCTURES));

  return panel;
}

function changeOnlineState({
  postMutation,
  state,
  offline,
}: {
  postMutation?: (result: any) => void;
  state: any;
  offline: boolean;
}): void {
  const itemValue = {
    ...(tournamentEngine.q.tournamentTimeItem({ itemType: 'TMX' })?.itemValue as Record<string, any> | undefined),
  };
  if (offline) {
    itemValue.offline = { email: state.email };
  } else {
    delete itemValue.offline;
  }
  const timeItem = { itemType: 'TMX', itemValue };
  mutationRequest({
    methods: [{ method: ADD_TOURNAMENT_TIMEITEM, params: { removePriorValues: true, timeItem } }],
    callback: postMutation,
  });
}

/**
 * Re-mark the tournament offline in THIS tab only, after a go-online save that did not land. The
 * offline flag was cleared to send the copy, so a `changeOnlineState` here would run server-first and
 * write this copy's TMX time item over the server's record, which on a conflict is someone else's
 * newer one. Local engine and IndexedDB only; repeating go-online reuses the save's commandId.
 */
function restoreOfflineLocally(state: any): void {
  const prior = tournamentEngine.q.tournamentTimeItem({ itemType: 'TMX' })?.itemValue as
    Record<string, unknown> | undefined;
  const itemValue = { ...prior, offline: { email: state.email } };
  tournamentEngine.addTournamentTimeItem({ removePriorValues: true, timeItem: { itemType: 'TMX', itemValue } });
  saveTournamentRecord();
}

/**
 * Going online sends the offline copy, conditional on the write it went offline at (C3). With none
 * known (it went offline before C3 recorded one) the director decides, with the server's write time
 * in front of them; cancelling or dismissing stays offline. When the server cannot say, nothing is
 * sent and it stays offline. Only a save known to have landed deletes the offline copy.
 */
async function goOnlineSave(state: any): Promise<void> {
  const updated = tournamentEngine.q.tournament();
  if (!updated) return;
  const tournamentId = updated.tournamentId;
  const condition = await saveConditionFor('goOnline', tournamentId, probeServerCopy);

  const landed = () => {
    forgetOfflineSyncPoint(tournamentId);
    tmx2db.deleteTournament(tournamentId);
    const dnav = document.getElementById('dnav');
    if (dnav) dnav.style.backgroundColor = '';
    tmxToast({ message: t('modals.tournamentActions.online'), intent: 'is-info' });
    renderOverview();
  };
  const save = () =>
    durableSave({
      tournamentRecord: updated,
      flow: 'goOnline',
      send: sendTournament,
      expectedServerUpdatedAt: condition.expected,
    }).then(
      (result) => {
        if (result.status === 'saved') return landed();
        // A conflict, a refusal, nothing sent or an unknown outcome keeps it, offline.
        restoreOfflineLocally(state);
        reportSaveOutcome(result, 'goOnline', tournamentId);
      },
      (err: any) => {
        console.log({ err });
        restoreOfflineLocally(state);
      },
    );

  if (!condition.serverCopyAt) return void save();
  confirmModal({
    title: t('modals.tournamentActions.goOnline'),
    query: t('modals.tournamentActions.goOnlineUnchecked', { time: serverCopyTime(condition.serverCopyAt) }),
    okIntent: 'is-danger',
    okAction: () => void save(),
    cancelAction: () => restoreOfflineLocally(state),
  });
}

/** The server's write time for a tournament, for a save whose copy has no known sync point. */
const probeServerCopy = (tournamentId: string) => requestTournamentUpdatedAt({ tournamentId, silent: true });

const serverCopyTime = (iso: string) => new Date(iso).toLocaleString();

function createActionButton(label: string, icon: string, onClick: () => void, id?: string): HTMLElement {
  const btn = document.createElement('button');
  btn.className = 'dash-action-btn';
  if (id) btn.id = id;
  btn.innerHTML = `<i class="fa ${icon}"></i> ${label}`;
  btn.addEventListener('click', onClick);
  return btn;
}

// The format wizard is most useful early in tournament setup —
// before flighting / event-entry decisions have been made. Show
// the launch button when there are no events at all, or when
// participants exist but no event has been populated with entries
// yet.
/**
 * @param participants optional pre-fetched participants list to skip the
 *   internal `getParticipants` call.
 * @param events optional pre-fetched events list to skip the internal
 *   `getEvents` call. The overview render shares both with the dashboard
 *   data + scalings panel paths so a single render only fans out one
 *   getParticipants and zero extra getEvents calls for this check.
 */
export function shouldShowFormatWizard(participants?: any[], events?: any[]): boolean {
  if (!featureFlags.get().formatWizard) return false;
  const eventList = events ?? (tournamentEngine.getEvents?.() as any)?.events ?? [];
  if (eventList.length === 0) return true;
  const list = participants ?? (tournamentEngine.getParticipants?.({}) as any)?.participants ?? [];
  if (list.length === 0) return false;
  const totalEntries = eventList.reduce((sum: number, e: any) => sum + ((e?.entries as any[])?.length ?? 0), 0);
  return totalEntries === 0;
}

function navigateToFormatWizard(): void {
  const tournamentId = tournamentEngine.q.tournament()?.tournamentId;
  if (!tournamentId) return;
  context.router?.navigate(`/${TOURNAMENT}/${tournamentId}/format-wizard`);
}

export function createActionsPanel(): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'dash-panel dash-panel-red';

  const header = document.createElement('div');
  header.style.cssText =
    'font-size:1rem; font-weight:600; display:flex; align-items:center; gap:8px; margin-bottom:12px;';
  const headerIcon = document.createElement('i');
  headerIcon.className = 'fa fa-bolt';
  headerIcon.style.fontSize = '0.9rem';
  header.appendChild(headerIcon);
  header.appendChild(document.createTextNode(t('loginMenu.actions')));
  panel.appendChild(header);

  const btnContainer = document.createElement('div');
  btnContainer.className = 'dash-action-buttons';
  panel.appendChild(btnContainer);

  const tournamentRecord = tournamentEngine.q.tournament();
  const offline = (
    tournamentRecord?.timeItems?.find(({ itemType }: any) => itemType === 'TMX')?.itemValue as
      { offline?: unknown } | undefined
  )?.offline;
  const provider = tournamentRecord?.parentOrganisation;
  const providerId = provider?.organisationId;
  const state = getLoginState();
  const admin = isActiveProviderAdmin();
  const activeProvider = resolveActiveProvider(state, context.provider);

  if (tournamentRecord && admin && shouldShowFormatWizard()) {
    btnContainer.appendChild(
      createActionButton(t('formatWizard.title'), 'fa-magic', navigateToFormatWizard, FORMAT_WIZARD_ACTION_BUTTON),
    );
  }

  // Manage access itself lives in the admin console (provider admin work belongs
  // there, not in TMX which is end-user-only). What is here is a DEEP LINK, not
  // a return of that UI: grants are per-tournament, and this panel is the only
  // place in TMX that already knows which tournament — the avatar menu does not,
  // which is why the general console icon in homeNavigation cannot serve this.
  if (tournamentRecord && admin && providerId) {
    btnContainer.appendChild(
      createActionButton(t('modals.tournamentActions.scopedAccess'), 'fa-user-shield', () => {
        const route = consoleGrantsRoute(tournamentRecord.tournamentId);
        globalThis.open(consoleUrl(globalThis.location.origin, route), '_blank', 'noopener');
      }),
    );
  }

  if (providerId) {
    btnContainer.appendChild(
      createActionButton(t('modals.tournamentActions.uploadTournament'), 'fa-upload', async () => {
        const record = tournamentEngine.q.tournament();
        if (!record) return;
        // Every upload is conditional (C3): on this copy's sync point, or, with none, on the server's
        // write time as shown to the director here. Nothing is sent when the server cannot say.
        const condition = await saveConditionFor('upload', record.tournamentId, probeServerCopy);
        if (!condition.expected) {
          reportSaveOutcome(
            { status: 'notSent', reason: condition.reason ?? 'no precondition', commandId: '', attempts: 0 },
            'upload',
            record.tournamentId,
          );
          return;
        }
        const expectedServerUpdatedAt = condition.expected;
        const warning = t('modals.tournamentActions.uploadWarning');
        const unchecked =
          condition.serverCopyAt &&
          t('modals.tournamentActions.serverCopyUnchecked', { time: serverCopyTime(condition.serverCopyAt) });
        openModal({
          title: t('modals.tournamentActions.uploadTournament'),
          content: unchecked ? `${warning}. ${unchecked}` : warning,
          buttons: [
            { label: t('common.cancel'), close: true },
            {
              label: t('common.send'),
              intent: 'is-danger',
              close: true,
              onClick: () => {
                durableSave({
                  tournamentRecord: record,
                  flow: 'upload',
                  send: sendTournament,
                  expectedServerUpdatedAt,
                }).then((result) => {
                  if (result.status === 'saved') return success();
                  reportSaveOutcome(result, 'upload', record.tournamentId);
                }, failure);
              },
            },
          ],
        });
      }),
    );
  }

  // A demo tournament carries simulated clock times (demoClock): never claim it into a provider's records.
  if (tournamentRecord && !providerId && activeProvider && !hasSchedulingDemoScript(tournamentRecord)) {
    btnContainer.appendChild(
      createActionButton(t('modals.tournamentActions.claimTournament'), 'fa-hand-paper', () => {
        const record = tournamentEngine.q.tournament();
        if (record && !record.parentOrganisation) {
          record.parentOrganisation = activeProvider;
          tournamentEngine.setState(record);
          durableSave({ tournamentRecord: record, flow: 'claim', send: sendTournament }).then(
            (result) => {
              if (result.status !== 'saved') {
                // Not claimed (or not known to be): back to the unclaimed copy, which is what
                // IndexedDB still holds, so the claim can be repeated. An unchanged repeat of an
                // uncertain claim reuses its commandId, and the server answers whether it landed.
                delete record.parentOrganisation;
                tournamentEngine.setState(record);
                reportSaveOutcome(result, 'claim', record.tournamentId);
                return;
              }
              tmx2db.deleteTournament(record.tournamentId);
              tmxToast({ message: t('modals.tournamentActions.tournamentClaimed'), intent: 'is-info' });
              renderOverview();
            },
            (error: any) => {
              tmxToast({ message: error.message || t('modals.tournamentActions.notClaimed'), intent: 'is-danger' });
            },
          );
        }
      }),
    );
  }

  if (providerId && !offline) {
    btnContainer.appendChild(
      createActionButton(t('modals.tournamentActions.goOffline'), 'fa-wifi', () => {
        changeOnlineState({
          state,
          offline: true,
          postMutation: (result: any) => {
            if (result?.success) {
              saveTournamentRecord();
              // The write it went offline at: going online sends it as the precondition (C3).
              if (tournamentRecord) rememberOfflineSyncPoint(tournamentRecord.tournamentId);
              const dnav = document.getElementById('dnav');
              if (dnav) dnav.style.backgroundColor = 'var(--tmx-bg-highlight)';
              tmxToast({ message: t('modals.tournamentActions.offline'), intent: 'is-info' });
              renderOverview();
            }
          },
        });
      }),
    );
  }

  if (providerId && offline) {
    btnContainer.appendChild(
      createActionButton(t('modals.tournamentActions.goOnline'), 'fa-wifi', () => {
        changeOnlineState({
          state,
          offline: false,
          postMutation: (result: any) => {
            if (result?.success) goOnlineSave(state);
          },
        });
      }),
    );
  }

  if (!btnContainer.children.length) {
    const noActions = document.createElement('div');
    noActions.style.cssText = 'font-size:0.85rem; color:var(--tmx-text-secondary); font-style:italic;';
    noActions.textContent = t('modals.tournamentActions.noActions');
    btnContainer.appendChild(noActions);
  }

  return panel;
}
