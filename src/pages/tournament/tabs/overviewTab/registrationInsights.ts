import { genderAccent } from 'components/tables/common/formatters/genderAccent';
import { cleanCode } from './categoryDefinition';
import { t } from 'i18n';
import './registrationInsights.css';

// constants and types
import {
  entryStatusConstants,
  genderConstants,
  participantConstants,
  participantRoles,
  type Event,
  type Participant,
} from 'tods-competition-factory';

type Player = Participant & { signedIn?: boolean };
type Slice = { label: string; count: number; color: string };
const palette = ['blue', 'orange', 'purple', 'green', 'pink'].map((color) => `var(--tmx-accent-${color})`);

function increment<K>(counts: Map<K, number>, key: K, value = 1) {
  counts.set(key, (counts.get(key) ?? 0) + value);
}

function summarizeRegistration(participants: Player[], events: Event[], startDate: string) {
  const sexes = new Map<string, number>();
  const categories = new Map<string, number>();
  const ages = new Map<number, number>();
  let signedIn = 0;
  let total = 0;
  const year = Number(startDate.slice(0, 4));
  for (const player of participants) {
    if (player.participantType !== participantConstants.INDIVIDUAL) continue;
    if ((player.participantRole ?? participantRoles.COMPETITOR) !== participantRoles.COMPETITOR) continue;
    total++;
    if (player.signedIn) signedIn++;
    increment(sexes, player.person?.sex || '');
    // Calendar-year age also covers registrations that supply only a birth year.
    const birthYear = Number(player.person?.birthDate?.slice(0, 4) || player.person?.birthYear);
    if (Number.isInteger(birthYear) && birthYear > 0 && birthYear <= year) {
      increment(ages, Math.floor((year - birthYear) / 5) * 5);
    }
  }
  for (const event of events) {
    const count = event.entries?.filter(
      (entry) => entry.participantId && entry.entryStatus !== entryStatusConstants.WITHDRAWN,
    ).length;
    if (count)
      increment(categories, event.category?.categoryName || cleanCode(event.category?.ageCategoryCode) || '', count);
  }
  return { total, signedIn, sexes, categories, ages, year };
}

function figure(title: string) {
  const el = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = title;
  el.append(caption);
  return el;
}

function pie(slices: Pick<Slice, 'color' | 'count'>[]) {
  const circle = document.createElement('div');
  circle.className = 'dash-registration-pie';
  circle.setAttribute('aria-hidden', 'true');
  const total = slices.reduce((sum, slice) => sum + slice.count, 0);
  let end = 0;
  const stops = slices.map(({ color, count }) => {
    const start = end;
    end += (count / total) * 100;
    return `${color} ${start}% ${end}%`;
  });
  circle.style.background = `conic-gradient(${stops.join(', ')})`;
  return circle;
}

function distribution(title: string, slices: Slice[]) {
  const el = figure(title);
  const legend = document.createElement('ul');
  for (const { label, count, color } of slices) {
    const item = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dash-registration-dot';
    dot.style.background = color;
    const name = document.createElement('span');
    name.textContent = label;
    const value = document.createElement('strong');
    value.textContent = String(count);
    item.append(dot, name, value);
    legend.append(item);
  }
  el.append(pie(slices), legend);
  return el;
}

export function registrationInsights(participants: Player[], events: Event[], startDate: string): HTMLElement {
  const { total, signedIn, sexes, categories, ages, year } = summarizeRegistration(participants, events, startDate);
  const section = document.createElement('section');
  section.className = 'dash-registration';
  const heading = document.createElement('h3');
  heading.textContent = t('dashboard.registration');
  section.append(heading);
  if (!total) {
    const empty = document.createElement('p');
    empty.textContent = t('dashboard.noRegisteredPlayers');
    section.append(empty);
    return section;
  }

  const signIn = figure(t('dashboard.playersSignedIn'));
  const dial = pie([
    { count: signedIn, color: 'var(--tmx-accent-green)' },
    { count: total - signedIn, color: 'var(--tmx-border-primary)' },
  ]);
  const percent = document.createElement('strong');
  percent.textContent = `${Math.round((100 * signedIn) / total)}%`;
  dial.append(percent);
  const count = document.createElement('span');
  count.textContent = t('dashboard.signInCount', { signedIn, total });
  signIn.append(dial, count);
  section.append(signIn);

  const sexSlices = Array.from(sexes, ([sex, count]) => {
    const known = sex === genderConstants.FEMALE || sex === genderConstants.MALE;
    const label = known ? t(`genders.${sex.toLowerCase()}`) : sex || t('dashboard.unspecified');
    return { label, count, color: genderAccent(sex) || 'var(--tmx-text-muted)' };
  });
  section.append(distribution(t('dashboard.playersBySex'), sexSlices));

  if (categories.size) {
    const sorted = [...categories].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }),
    );
    section.append(
      distribution(
        t('dashboard.entriesByCategory'),
        sorted.map(([name, count], index) => ({
          label: name || t('dashboard.unspecified'),
          count,
          color: palette[index % palette.length],
        })),
      ),
    );
  }

  if (ages.size) {
    const ageChart = figure(t('dashboard.ageInYear', { year }));
    const rows = document.createElement('ul');
    const max = Math.max(...ages.values());
    for (const [min, amount] of [...ages].sort((a, b) => a[0] - b[0])) {
      const row = document.createElement('li');
      row.className = 'dash-age-band';
      const bar = document.createElement('span');
      bar.style.width = `${(100 * amount) / max}%`;
      const value = document.createElement('strong');
      value.textContent = String(amount);
      row.append(document.createTextNode(`${min}–${min + 4}`), bar, value);
      rows.append(row);
    }
    ageChart.append(rows);
    section.append(ageChart);
  }
  return section;
}
