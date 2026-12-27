/**
 * Schedule2 — the court timing overlay (CA, 2026-12-19).
 *
 * Opens over the grid. The overview is every court on one time axis: a block per matchUp at its planned time,
 * coloured by how late it was called (blue early, grey on time, red late), and a dashed outline for one that is due
 * and not yet called. Clicking a court opens its line: lateness against the planned time through the day, dashed to
 * the matchUp still waiting. Each court header's menu opens the same line directly.
 *
 * The overview's axis is time, not court order: grid rows are court order, so only a time axis shows a whole site
 * slipping at once. Every figure is also in text (hover titles, the summary line, the table under the line), so
 * nothing depends on colour alone.
 */

import { latenessBand, LATENESS_BANDS, type CourtLateness, type LatenessBand } from './courtLateness';
import { venueCalendarDate, venueClock } from 'functions/venueTimeFrame';
import { openModal } from 'components/modals/baseModal/baseModal';
import { t } from 'i18n';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const BLOCK_DEFAULT_MINUTES = 60;
const BLOCK_MAX_MINUTES = 120;
const LABEL_WIDTH = 96;
const PLOT_WIDTH = 700;
const ROW_HEIGHT = 26;
const TEXT_SECONDARY = 'var(--tmx-text-secondary)';
const TEXT_PRIMARY = 'var(--tmx-text-primary)';
const GRID_LINE = 'var(--tmx-border-secondary)';

const BAND_TOKEN: Record<LatenessBand, string> = {
  early: 'var(--tmx-late-early)',
  onTime: 'var(--tmx-late-on-time)',
  late: 'var(--tmx-late-late)',
  veryLate: 'var(--tmx-late-very-late)',
};

export type CourtLatenessModel = {
  courts: CourtLateness[];
  scheduledDate: string;
  now: Date;
  timeZone?: string;
};

type Span = { startMs: number; endMs: number; x: (ms: number) => number };

function svg(tag: string, attrs: Record<string, string | number>, style?: string): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (style) el.setAttribute('style', style);
  return el;
}

function titled(el: SVGElement, text: string): SVGElement {
  const title = document.createElementNS(SVG_NS, 'title');
  title.textContent = text;
  el.appendChild(title);
  return el;
}

const signed = (minutes: number) => (minutes > 0 ? `+${minutes}` : minutes < 0 ? `−${-minutes}` : '0');

/** Whether the day shown is the venue's today: only then is there a "now" to draw. */
function nowOnDay(model: CourtLatenessModel): number | undefined {
  const { now, scheduledDate, timeZone } = model;
  return venueCalendarDate(now, timeZone) === scheduledDate ? now.getTime() : undefined;
}

/** The hours the chart spans: from the first planned time to past the last block (and now, when it is today). */
function daySpan(model: CourtLatenessModel, width: number): Span | undefined {
  const planned = model.courts.flatMap((c) => c.points.map((p) => p.plannedMs));
  if (!planned.length) return undefined;
  const nowMs = nowOnDay(model);
  const startMs = Math.floor(Math.min(...planned) / MS_PER_HOUR) * MS_PER_HOUR;
  const last = Math.max(...planned) + BLOCK_DEFAULT_MINUTES * MS_PER_MINUTE;
  const endMs = Math.ceil(Math.max(last, nowMs ?? 0) / MS_PER_HOUR) * MS_PER_HOUR;
  return { startMs, endMs, x: (ms: number) => ((ms - startMs) / (endMs - startMs)) * width };
}

function pointTitle(court: CourtLateness, p: CourtLateness['points'][number]): string {
  const minutes = Math.abs(p.lateMinutes);
  let status: string;
  if (p.waiting) status = t('schedule.lateness.pointWaiting', { count: minutes });
  else if (p.lateMinutes > 0) status = t('schedule.lateness.pointLate', { count: minutes });
  else if (p.lateMinutes < 0) status = t('schedule.lateness.pointEarly', { count: minutes });
  else status = t('schedule.lateness.pointOnTime');
  return [court.courtName, p.scheduledTime, p.label, status].filter(Boolean).join(' · ');
}

/** A planned court with nothing to draw: not started yet, or played with no call times to measure. */
function nothingToDraw(court: CourtLateness): string {
  if (court.uncalledCount) return t('schedule.lateness.noCallTimes', { count: court.uncalledCount });
  return t('schedule.lateness.nothingYet');
}

/** A court's one-line summary: the overview row's hover and label, the line's heading, the court menu's view. */
export function summary(court: CourtLateness): string {
  if (!court.planned) return t('schedule.lateness.noPlan');
  if (!court.points.length) return nothingToDraw(court);
  const current = court.current ?? 0;
  let now: string;
  if (current >= 5) now = t('schedule.lateness.behind', { count: current });
  else if (current <= -5) now = t('schedule.lateness.ahead', { count: -current });
  else now = t('schedule.lateness.onTimeNow');
  const parts = [now, t('schedule.lateness.worst', { value: signed(court.worst ?? 0) })];
  parts.push(t('schedule.lateness.calledCount', { count: court.calledCount }));
  if (court.waitingCount) parts.push(t('schedule.lateness.waitingCount', { count: court.waitingCount }));
  if (court.uncalledCount) parts.push(t('schedule.lateness.uncalledCount', { count: court.uncalledCount }));
  return parts.join(' · ');
}

function hourAxis(span: Span, width: number, timeZone?: string): SVGElement {
  const axis = svg('svg', { width: width + 40, height: 20, 'aria-hidden': 'true' });
  for (let ms = span.startMs; ms <= span.endMs; ms += MS_PER_HOUR) {
    const label = svg(
      'text',
      { x: span.x(ms) + 20, y: 14, 'text-anchor': 'middle', 'font-size': 11 },
      `fill: ${TEXT_SECONDARY}`,
    );
    label.textContent = venueClock(ms, timeZone);
    axis.appendChild(label);
  }
  return axis;
}

function legend(): HTMLElement {
  const el = document.createElement('div');
  el.style.cssText = `display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; font-size: 0.75rem; color: ${TEXT_SECONDARY}; margin-top: 10px;`;
  for (const band of LATENESS_BANDS) {
    const item = document.createElement('span');
    item.style.cssText = 'display: inline-flex; align-items: center; gap: 6px;';
    const swatch = document.createElement('span');
    swatch.style.cssText = `width: 18px; height: 10px; border-radius: 2px; background: ${BAND_TOKEN[band]}; border: 1px solid ${GRID_LINE};`;
    item.append(swatch, t(`schedule.lateness.band.${band}`));
    el.appendChild(item);
  }
  const waiting = document.createElement('span');
  waiting.style.cssText = 'display: inline-flex; align-items: center; gap: 6px;';
  const dash = document.createElement('span');
  dash.style.cssText = `width: 18px; height: 10px; border-radius: 2px; border: 1.5px dashed ${TEXT_SECONDARY};`;
  waiting.append(dash, t('schedule.lateness.band.waiting'));
  el.appendChild(waiting);
  return el;
}

function overviewRow(court: CourtLateness, span: Span | undefined, nowMs: number | undefined, onOpen: () => void) {
  const row = document.createElement('div');
  row.dataset.latenessCourt = court.courtId;
  row.style.cssText = `display: grid; grid-template-columns: ${LABEL_WIDTH}px 1fr; align-items: center; gap: 8px;`;

  const label = document.createElement('button');
  label.type = 'button';
  label.className = 'button font-medium';
  label.style.cssText =
    'font-size: 0.75rem; padding: 2px 6px; text-align: right; justify-content: flex-end; cursor: pointer;';
  label.textContent = court.courtName;
  label.title = summary(court);
  label.addEventListener('click', onOpen);
  row.appendChild(label);

  if (!court.planned || !span) {
    const note = document.createElement('span');
    note.style.cssText = `font-size: 0.75rem; color: ${TEXT_SECONDARY};`;
    note.textContent = court.planned ? nothingToDraw(court) : t('schedule.lateness.noPlan');
    row.appendChild(note);
    return row;
  }

  const strip = svg('svg', {
    width: PLOT_WIDTH,
    height: ROW_HEIGHT,
    role: 'img',
    'aria-label': `${court.courtName}: ${summary(court)}`,
  });
  strip.style.cursor = 'pointer';
  strip.addEventListener('click', onOpen);
  const points = court.points;
  points.forEach((p, i) => {
    const nextMs = points[i + 1]?.plannedMs;
    const cap = p.plannedMs + BLOCK_MAX_MINUTES * MS_PER_MINUTE;
    const endMs = nextMs ? Math.min(nextMs, cap) : p.plannedMs + BLOCK_DEFAULT_MINUTES * MS_PER_MINUTE;
    const x = span.x(p.plannedMs) + 1;
    const w = Math.max(6, span.x(endMs) - span.x(p.plannedMs) - 2);
    const color = BAND_TOKEN[latenessBand(p.lateMinutes)];
    const rect = p.waiting
      ? svg(
          'rect',
          { x, y: 2, width: w, height: ROW_HEIGHT - 4, rx: 4 },
          `fill: none; stroke: ${color}; stroke-width: 2; stroke-dasharray: 4 3;`,
        )
      : svg(
          'rect',
          { x, y: 2, width: w, height: ROW_HEIGHT - 4, rx: 4 },
          `fill: ${color}; stroke: ${GRID_LINE}; stroke-width: 1;`,
        );
    strip.appendChild(titled(rect, pointTitle(court, p)));
    if (p.waiting && w > 40) {
      const text = svg(
        'text',
        { x: x + 6, y: ROW_HEIGHT / 2 + 4, 'font-size': 11 },
        `fill: ${TEXT_PRIMARY}; pointer-events: none;`,
      );
      text.textContent = `${signed(p.lateMinutes)}`;
      strip.appendChild(text);
    }
  });
  if (nowMs !== undefined) {
    const x = span.x(nowMs);
    strip.appendChild(
      svg('line', { x1: x, x2: x, y1: 0, y2: ROW_HEIGHT }, `stroke: ${TEXT_PRIMARY}; stroke-dasharray: 2 3;`),
    );
  }
  row.appendChild(strip);
  return row;
}

function renderOverview(root: HTMLElement, model: CourtLatenessModel, openCourt: (courtId: string) => void): void {
  root.replaceChildren();
  const span = daySpan(model, PLOT_WIDTH);
  const nowMs = nowOnDay(model);

  const intro = document.createElement('div');
  intro.style.cssText = `font-size: 0.8125rem; color: ${TEXT_SECONDARY}; margin-bottom: 8px;`;
  intro.textContent = t('schedule.lateness.overviewIntro');
  root.appendChild(intro);

  if (span) {
    const axisRow = document.createElement('div');
    axisRow.style.cssText = `display: grid; grid-template-columns: ${LABEL_WIDTH - 20}px 1fr; gap: 8px;`;
    axisRow.append(document.createElement('span'), hourAxis(span, PLOT_WIDTH, model.timeZone));
    root.appendChild(axisRow);
  }

  const rows = document.createElement('div');
  rows.style.cssText = 'display: flex; flex-direction: column; gap: 4px;';
  for (const court of model.courts) rows.appendChild(overviewRow(court, span, nowMs, () => openCourt(court.courtId)));
  root.appendChild(rows);
  root.appendChild(legend());
}

function lineChart(court: CourtLateness, model: CourtLatenessModel): SVGElement {
  const W = PLOT_WIDTH;
  const H = 240;
  const [L, R, T, B] = [44, 16, 14, 28];
  const span = daySpan({ ...model, courts: [court] }, W - L - R) as Span;
  const lates = court.points.map((p) => p.lateMinutes);
  const lo = Math.min(-10, ...lates);
  const hi = Math.max(20, ...lates) + 5;
  const x = (ms: number) => L + span.x(ms);
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);

  const chart = svg('svg', { width: W, height: H, role: 'img', 'aria-label': `${court.courtName}: ${summary(court)}` });
  const step = hi - lo > 60 ? 20 : 10;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    chart.appendChild(
      svg(
        'line',
        { x1: L, x2: W - R, y1: y(v), y2: y(v) },
        `stroke: ${v === 0 ? TEXT_SECONDARY : GRID_LINE}; stroke-width: 1;`,
      ),
    );
    const tick = svg(
      'text',
      { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11 },
      `fill: ${TEXT_SECONDARY};`,
    );
    tick.textContent = signed(v);
    chart.appendChild(tick);
  }
  const onTime = svg('text', { x: L + 4, y: y(0) - 5, 'font-size': 11 }, `fill: ${TEXT_SECONDARY};`);
  onTime.textContent = t('schedule.lateness.onTimeLine');
  chart.appendChild(onTime);
  for (let ms = span.startMs; ms <= span.endMs; ms += MS_PER_HOUR * 2) {
    const tick = svg(
      'text',
      { x: x(ms), y: H - 8, 'text-anchor': 'middle', 'font-size': 11 },
      `fill: ${TEXT_SECONDARY};`,
    );
    tick.textContent = venueClock(ms, model.timeZone);
    chart.appendChild(tick);
  }

  const called = court.points.filter((p) => !p.waiting);
  if (called.length > 1) {
    const pts = called.map((p) => `${x(p.plannedMs)},${y(p.lateMinutes)}`).join(' ');
    chart.appendChild(svg('polyline', { points: pts }, 'fill: none; stroke: var(--tmx-accent-blue); stroke-width: 2;'));
  }
  const lastCalled = called.at(-1);
  for (const p of court.points.filter((q) => q.waiting)) {
    if (lastCalled) {
      chart.appendChild(
        svg(
          'line',
          { x1: x(lastCalled.plannedMs), y1: y(lastCalled.lateMinutes), x2: x(p.plannedMs), y2: y(p.lateMinutes) },
          'stroke: var(--tmx-accent-blue); stroke-width: 2; stroke-dasharray: 4 4;',
        ),
      );
    }
    const ring = svg(
      'circle',
      { cx: x(p.plannedMs), cy: y(p.lateMinutes), r: 5 },
      'fill: var(--tmx-bg-primary); stroke: var(--tmx-accent-blue); stroke-width: 2;',
    );
    chart.appendChild(titled(ring, pointTitle(court, p)));
  }
  for (const p of called) {
    const dot = svg(
      'circle',
      { cx: x(p.plannedMs), cy: y(p.lateMinutes), r: 4 },
      'fill: var(--tmx-accent-blue); stroke: var(--tmx-bg-primary); stroke-width: 2;',
    );
    chart.appendChild(titled(dot, pointTitle(court, p)));
  }

  const nowMs = nowOnDay(model);
  if (nowMs !== undefined && nowMs >= span.startMs && nowMs <= span.endMs) {
    chart.appendChild(
      svg(
        'line',
        { x1: x(nowMs), x2: x(nowMs), y1: T, y2: H - B },
        `stroke: ${TEXT_SECONDARY}; stroke-dasharray: 2 3;`,
      ),
    );
    const label = svg('text', { x: x(nowMs) + 4, y: H - B - 4, 'font-size': 11 }, `fill: ${TEXT_PRIMARY};`);
    label.textContent = `${t('schedule.lateness.now')} ${venueClock(nowMs, model.timeZone)}`;
    chart.appendChild(label);
  }
  return chart;
}

/** The same figures as the line, as a table: nothing on the chart is colour or position only. */
function pointsTable(court: CourtLateness): HTMLElement {
  const table = document.createElement('table');
  table.style.cssText = 'width: 100%; font-size: 0.75rem; border-collapse: collapse; margin-top: 8px;';
  const head = table.createTHead().insertRow();
  for (const key of ['planned', 'match', 'status']) {
    const th = document.createElement('th');
    th.style.cssText = `text-align: left; padding: 4px 6px; color: ${TEXT_SECONDARY}; border-bottom: 1px solid ${GRID_LINE};`;
    th.textContent = t(`schedule.lateness.table.${key}`);
    head.appendChild(th);
  }
  const body = table.createTBody();
  for (const p of court.points) {
    const row = body.insertRow();
    const status = pointTitle({ ...court, courtName: '' }, { ...p, scheduledTime: '', label: '' });
    for (const text of [p.scheduledTime, p.label, status]) {
      const td = row.insertCell();
      td.style.cssText = `padding: 4px 6px; border-bottom: 1px solid ${GRID_LINE};`;
      td.textContent = text;
    }
  }
  return table;
}

function renderCourt(root: HTMLElement, model: CourtLatenessModel, courtId: string, back: () => void): void {
  root.replaceChildren();
  const court = model.courts.find((c) => c.courtId === courtId);
  if (!court) return back();

  const head = document.createElement('div');
  head.style.cssText = 'display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; flex-wrap: wrap;';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'button font-medium';
  backBtn.style.cssText = 'font-size: 0.75rem; padding: 2px 8px; cursor: pointer;';
  backBtn.textContent = `← ${t('schedule.lateness.allCourts')}`;
  backBtn.addEventListener('click', back);
  const name = document.createElement('strong');
  name.textContent = court.courtName;
  const text = document.createElement('span');
  text.dataset.latenessSummary = 'true';
  text.style.cssText = `font-size: 0.8125rem; color: ${TEXT_SECONDARY};`;
  text.textContent = summary(court);
  head.append(backBtn, name, text);
  root.appendChild(head);

  if (!court.planned || !court.points.length) return;
  root.appendChild(lineChart(court, model));
  const caption = document.createElement('div');
  caption.style.cssText = `font-size: 0.75rem; color: ${TEXT_SECONDARY};`;
  caption.textContent = t('schedule.lateness.lineCaption');
  root.appendChild(caption);
  root.appendChild(pointsTable(court));
}

/** Open the court timing overlay: on the overview, or on one court's line when `courtId` is given. */
export function openCourtLateness(model: CourtLatenessModel, courtId?: string): void {
  const root = document.createElement('div');
  root.dataset.courtLateness = 'true';
  root.style.cssText = 'overflow-x: auto;';
  const showOverview = () => renderOverview(root, model, showCourt);
  const showCourt = (id: string) => renderCourt(root, model, id, showOverview);
  if (courtId) showCourt(courtId);
  else showOverview();

  openModal({
    title: t('schedule.lateness.title'),
    content: root,
    buttons: [{ label: t('common.close'), intent: 'none', close: true }],
    config: { padding: '.5', content: { padding: '1' }, maxWidth: 920 },
  });
}
