/**
 * The matchUp notes dialog: read, enter, change and (where the engine can) remove the note on one matchUp.
 *
 * Every write goes through `saveMatchUpNote`. Save stays disabled while the text is empty or unchanged. Remove is
 * shown only for a stored note and only where the engine can remove one (`noteRemovable`); elsewhere the dialog says
 * the note can be changed but not removed.
 */
import { noteRemovable, readMatchUpNote, saveMatchUpNote } from 'services/transitions/saveMatchUpNote';
import { openModal, closeModal } from 'components/modals/baseModal/baseModal';
import { tournamentEngine } from 'services/factory/engine';
import { t } from 'i18n';

// constants
import { MATCHUP_NOTES_REMOVE, MATCHUP_NOTES_SAVE, MATCHUP_NOTES_TEXT, NONE } from 'constants/tmxConstants';

/**
 * Published event data and the published schedule still carry matchUp notes until TMX and the server both run factory
 * 8.9.0, which leaves them out of published reads. While true, the dialog says a note may be visible to others; set to
 * false (or remove it) then.
 */
const NOTES_IN_PUBLISHED_DATA = true;

/** "Side 1 vs Side 2" for the dialog's heading line, from the in-context matchUp. */
function sidesLabel({ drawId, matchUpId }: { drawId: string; matchUpId: string }): string {
  const matchUp: any = tournamentEngine.findMatchUp({ drawId, matchUpId, inContext: true })?.matchUp;
  const names = (matchUp?.sides ?? []).map((side: any) => side?.participant?.participantName).filter(Boolean);
  const round = matchUp?.roundName ? `${matchUp.roundName}: ` : '';
  const versus = ` ${t('matchUpNotes.versus')} `;
  return names.length ? `${round}${names.join(versus)}` : round.replace(/: $/, '');
}

export function openMatchUpNotes({
  drawId,
  matchUpId,
  callback,
}: {
  drawId: string;
  matchUpId: string;
  callback?: () => void;
}): void {
  const stored = readMatchUpNote({ drawId, matchUpId });
  const removable = !!stored && noteRemovable();
  let modalHandle: any;

  const text = document.createElement('textarea');
  text.id = MATCHUP_NOTES_TEXT;
  text.value = stored;
  text.rows = 5;
  text.maxLength = 2000;
  text.className = 'textarea';
  text.style.width = '100%';

  const canSave = () => {
    const value = text.value.trim();
    return !!value && value !== stored.trim();
  };
  text.addEventListener('input', () => modalHandle?.setButtonState(MATCHUP_NOTES_SAVE, { disabled: !canSave() }));

  const content = (elem: HTMLElement) => {
    const heading = sidesLabel({ drawId, matchUpId });
    if (heading) {
      const line = document.createElement('p');
      line.textContent = heading;
      line.style.marginBottom = '0.5rem';
      line.style.fontWeight = '600';
      elem.appendChild(line);
    }
    const label = document.createElement('label');
    label.htmlFor = MATCHUP_NOTES_TEXT;
    label.textContent = t('matchUpNotes.label');
    label.style.display = 'block';
    label.style.marginBottom = '0.25rem';
    elem.append(label, text);
    if (NOTES_IN_PUBLISHED_DATA) {
      const visibility = document.createElement('p');
      visibility.textContent = t('matchUpNotes.visibility');
      visibility.style.marginTop = '0.5rem';
      visibility.style.fontSize = '0.875rem';
      visibility.style.color = 'var(--chc-text-secondary)';
      elem.appendChild(visibility);
    }
    if (stored && !removable) {
      const keep = document.createElement('p');
      keep.textContent = t('matchUpNotes.noRemoval');
      keep.style.fontSize = '0.875rem';
      keep.style.color = 'var(--chc-text-secondary)';
      elem.appendChild(keep);
    }
    setTimeout(() => text.focus(), 0);
  };

  const write = (notes: string) =>
    saveMatchUpNote({
      drawId,
      matchUpId,
      notes,
      callback: (result: any) => {
        if (!result?.success) return;
        closeModal();
        callback?.();
      },
    });
  const onClick = () => write(text.value);
  const remove = () => write('');

  modalHandle = openModal({
    title: t(stored ? 'matchUpNotes.editTitle' : 'matchUpNotes.addTitle'),
    content,
    buttons: [
      { label: t('common.cancel'), intent: NONE, close: true },
      ...(removable
        ? [
            {
              label: t('matchUpNotes.remove'),
              id: MATCHUP_NOTES_REMOVE,
              intent: 'is-danger',
              onClick: remove,
              close: false,
            },
          ]
        : []),
      { label: t('common.save'), id: MATCHUP_NOTES_SAVE, disabled: true, intent: 'is-primary', onClick, close: false },
    ],
  });
}
