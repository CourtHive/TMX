import { t } from 'i18n';

import './catalogSend.css';

interface CourtChoice {
  courtId: string;
  label: string;
  disabled: boolean;
  now: boolean;
}

/** Keep the existing catalog drag payload on the card body. The adjacent button owns its pointer and keyboard input. */
export function attachCatalogSend(
  card: HTMLElement,
  matchUpName: string,
  getCourts: () => CourtChoice[],
  onSend: (courtId: string) => void,
): void {
  const body = card.querySelector<HTMLElement>('.spl-matchup-card__activate');
  if (!body || !card.draggable) return;
  card.draggable = false;
  body.draggable = true;
  body.style.cursor = 'grab';

  const send = document.createElement('button');
  send.type = 'button';
  send.className = 'tmx-catalog-send sp-btn sp-btn--sm';
  send.textContent = t('common.send');
  send.setAttribute('aria-label', t('schedule.sendMatchUp', { matchUp: matchUpName }));
  send.setAttribute('aria-haspopup', 'menu');

  const menu = document.createElement('div');
  menu.className = 'tmx-catalog-courts';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('schedule.sendMatchUp', { matchUp: matchUpName }));
  send.popoverTargetElement = menu;
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    menu.replaceChildren();
    for (const court of getCourts()) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.setAttribute('role', 'menuitem');
      choice.dataset.courtId = court.courtId;
      choice.disabled = court.disabled;
      const destination = court.disabled
        ? t('courtUse.disabled')
        : t(court.now ? 'schedule.now' : 'schedule.courtQueue');
      choice.textContent = `${court.label} · ${destination}`;
      choice.onclick = () => {
        menu.hidePopover();
        onSend(court.courtId);
      };
      menu.append(choice);
    }
    if (!menu.children.length) menu.textContent = t('schedule.noSendCourts');
    const first = menu.querySelector<HTMLButtonElement>('button:enabled');
    if (first) first.autofocus = true;
  });
  menu.addEventListener('keydown', (event) => {
    const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
    if (!buttons.length || !['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowUp' ? -1 : 1;
    const next = (current + step + buttons.length) % buttons.length;
    buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : next].focus();
  });

  const footer = card.querySelector('.spl-card-extra') ?? card.appendChild(document.createElement('div'));
  footer.classList.add('spl-card-extra');
  footer.append(send, menu);
}
