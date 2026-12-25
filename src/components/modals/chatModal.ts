/**
 * Tournament chat panel.
 * Floating panel (not a modal) so the user can keep it open while working.
 *
 * Under an own message: ✓ Sent once AMS stored it, then "Read by N" with the readers' names on hover; a message one may
 * delete (one's own; a super-admin, any) offers Delete, and a deleted one reads "Message deleted"
 * (Mentat/planning/CHAT_READ_RECEIPTS_AND_DELETION.md).
 */
import { confirmModal } from 'components/modals/baseModal/baseModal';
import { nameIconButton } from 'components/buttons/nameIconButton';
import { saveReadReceipts } from 'services/chat/amsChatTransport';
import { tmxToast } from 'services/notifications/tmxToast';
import { t } from 'i18n';
import {
  canDelete,
  deleteMessage,
  getMessages,
  getOnlineCount,
  getReadReceipts,
  onChatUpdate,
  readersOf,
  retryMessage,
  sendMessage,
  setChatModalOpen,
  type ChatMessage,
} from 'services/chat/chatService';

const DELETE_LABEL = 'chat.delete';

const PANEL_ID = 'chatPanel';
const PANEL_WIDTH = 340;
const POSITION_KEY = 'tmx.chatPanel.position';
// Minimum number of pixels of the panel that must stay inside the viewport
// after restore — if the saved spot leaves less than this on screen, we
// clamp instead. Lets the header stay grabbable after a monitor change.
const MIN_ONSCREEN = 80;

let unsubscribe: (() => void) | undefined;

interface PanelPosition {
  left: number;
  top: number;
}

function loadPanelPosition(): PanelPosition | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelPosition>;
    if (typeof parsed.left !== 'number' || typeof parsed.top !== 'number') return null;
    return { left: parsed.left, top: parsed.top };
  } catch {
    return null;
  }
}

function savePanelPosition(pos: PanelPosition): void {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify(pos));
  } catch {
    // Storage quota or disabled — silently ignore; the panel just won't
    // remember its position next session.
  }
}

function clampPosition(pos: PanelPosition): PanelPosition {
  const maxLeft = window.innerWidth - MIN_ONSCREEN;
  const maxTop = window.innerHeight - MIN_ONSCREEN;
  return {
    left: Math.max(0, Math.min(pos.left, maxLeft)),
    top: Math.max(0, Math.min(pos.top, maxTop)),
  };
}

/**
 * Delivery state on an own message: \u23f1 sending, \u2713 sent (AMS stored it; who read it is the read mark), \u26a0 not
 * delivered. A failed message's mark
 * names the reason (the server's refusal, or the transport's, e.g. `HTTP 405`) and resends it on click or Enter.
 */
function deliveryMark(msg: ChatMessage): HTMLElement {
  const mark = document.createElement('span');
  if (msg.deliveryState === 'sending') {
    mark.textContent = ' \u00b7 \u23f1';
    mark.title = t('chat.sending');
    return mark;
  }
  if (msg.deliveryState === 'accepted') {
    mark.textContent = ' \u00b7 \u2713';
    mark.title = t('chat.sent');
    return mark;
  }
  const reason = msg.deliveryError ? `: ${msg.deliveryError}` : '';
  mark.textContent = ` \u00b7 \u26a0 ${t('chat.retry')}`;
  mark.title = `${t('chat.notDelivered')}${reason}. ${t('chat.clickToRetry')}`;
  mark.setAttribute('role', 'button');
  mark.tabIndex = 0;
  mark.style.cssText = 'cursor: pointer; color: var(--chc-status-error); text-decoration: underline dotted;';
  const retry = () => msg.clientMsgId && retryMessage(msg.clientMsgId);
  mark.addEventListener('click', retry);
  mark.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      retry();
    }
  });
  return mark;
}

/** "Read by N" under an own message, the readers' names on hover; nothing until someone else has read it. */
function readMark(msg: ChatMessage): HTMLElement | undefined {
  const names = readersOf(msg);
  if (!names.length) return undefined;
  const mark = document.createElement('span');
  mark.className = 'chat-read-mark';
  mark.textContent = ` \u00b7 ${t('chat.readBy', { count: names.length })}`;
  mark.title = names.join(', ');
  mark.style.cssText = 'cursor: default; text-decoration: underline dotted;';
  return mark;
}

/** Delete, with a confirmation: its text is erased for everyone. */
function deleteControl(msg: ChatMessage): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chat-delete';
  button.title = t(DELETE_LABEL);
  button.setAttribute('aria-label', t(DELETE_LABEL));
  button.innerHTML = '<i class="fa-regular fa-trash-can"></i>';
  button.style.cssText =
    'background: none; border: none; padding: 0 0 0 6px; cursor: pointer; color: inherit; font-size: 0.7rem;';
  button.onclick = () =>
    confirmModal({
      title: t(DELETE_LABEL),
      query: t('chat.deleteConfirm'),
      okIntent: 'is-danger',
      okAction: () => {
        if (msg.seq === undefined) return;
        void deleteMessage(msg.seq).then((ok) => {
          if (!ok) tmxToast({ message: t('chat.deleteFailed'), intent: 'is-danger' });
        });
      },
    });
  return button;
}

/** The user's choice to send read receipts, saved to AMS; reverts when it could not be saved. */
function readReceiptsToggle(): HTMLElement {
  const label = document.createElement('label');
  label.className = 'chat-read-receipts';
  label.title = t('chat.readReceiptsHint');
  label.style.cssText =
    'display: flex; align-items: center; gap: 6px; padding: 4px 10px 0; font-size: 0.72rem; color: var(--chc-text-secondary); cursor: pointer; user-select: none;';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = getReadReceipts();
  box.onchange = () => {
    const wanted = box.checked;
    void saveReadReceipts(wanted).then((saved) => {
      if (saved) return;
      box.checked = !wanted;
      tmxToast({ message: t('chat.readReceiptsFailed'), intent: 'is-danger' });
    });
  };
  const text = document.createElement('span');
  text.textContent = t('chat.readReceipts');
  label.append(box, text);
  return label;
}

export function openChatModal(): void {
  // Toggle — if already open, close it
  if (document.getElementById(PANEL_ID)) {
    closeChatPanel();
    return;
  }

  setChatModalOpen(true);

  let messagesContainer: HTMLElement;
  let input: HTMLInputElement;
  let presenceLabel: HTMLElement;

  const renderPresence = () => {
    if (!presenceLabel) return;
    const count = getOnlineCount();
    if (count > 0) {
      presenceLabel.style.display = 'inline-flex';
      presenceLabel.title = `${count} online`;
      presenceLabel.querySelector('span')!.textContent = String(count);
    } else {
      presenceLabel.style.display = 'none';
    }
  };

  const renderMessages = () => {
    if (!messagesContainer) return;
    const messages = getMessages();
    messagesContainer.innerHTML = '';

    for (const msg of messages) {
      const row = document.createElement('div');
      row.style.cssText = `display: flex; flex-direction: column; align-items: ${msg.isOwn ? 'flex-end' : 'flex-start'}; margin-bottom: 8px;`;

      const bubble = document.createElement('div');
      bubble.style.cssText = [
        `background: ${msg.isOwn ? 'var(--tmx-fill-accent)' : 'var(--chc-bg-secondary)'}`,
        `color: ${msg.isOwn ? 'var(--chc-on-link)' : 'var(--chc-text-primary)'}`,
        'padding: 6px 12px',
        'border-radius: 12px',
        'max-width: 85%',
        'word-break: break-word',
        'font-size: 0.9rem',
      ].join('; ');
      if (msg.deleted) {
        bubble.textContent = t('chat.deleted');
        bubble.classList.add('chat-deleted');
        bubble.style.fontStyle = 'italic';
        bubble.style.opacity = '0.7';
      } else {
        bubble.textContent = msg.message;
      }

      const meta = document.createElement('div');
      meta.style.cssText = 'font-size: 0.7rem; color: var(--chc-text-secondary); margin-top: 2px; padding: 0 4px;';
      const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      meta.textContent = msg.isOwn ? time : `${msg.userName} \u00b7 ${time}`;
      if (msg.isOwn && msg.deliveryState && !msg.deleted) meta.appendChild(deliveryMark(msg));
      const read = readMark(msg);
      if (read) meta.appendChild(read);
      if (canDelete(msg)) meta.appendChild(deleteControl(msg));
      row.appendChild(bubble);
      row.appendChild(meta);
      messagesContainer.appendChild(row);
    }

    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  };

  const handleSend = () => {
    const text = input?.value;
    if (!text?.trim()) return;
    sendMessage(text);
    input.value = '';
    input.focus();
  };

  // Restore saved position if there is one and it's still on screen;
  // otherwise fall back to "near the chat icon" for first-time users.
  const savedPosition = loadPanelPosition();
  const positionStyles: string[] = [];
  if (savedPosition) {
    const clamped = clampPosition(savedPosition);
    positionStyles.push(`left: ${clamped.left}px`, `top: ${clamped.top}px`);
  } else {
    const chatIcon = document.getElementById('chatIndicator');
    const iconRect = chatIcon?.getBoundingClientRect();
    const topPos = iconRect ? `${iconRect.bottom + 8}px` : '60px';
    const rightPos = iconRect ? `${window.innerWidth - iconRect.right}px` : '16px';
    positionStyles.push(`top: ${topPos}`, `right: ${rightPos}`);
  }

  const panel = document.createElement('div');
  panel.id = PANEL_ID;
  panel.style.cssText = [
    'position: fixed',
    ...positionStyles,
    `width: ${PANEL_WIDTH}px`,
    'max-height: 480px',
    'display: flex',
    'flex-direction: column',
    'background: var(--chc-bg-primary)',
    'border: 1px solid var(--chc-border-primary)',
    'border-radius: 12px',
    'box-shadow: 0 4px 24px color-mix(in srgb, var(--tmx-shade) 15%, transparent)',
    'z-index: 1000',
    'overflow: hidden',
  ].join('; ');

  // Header
  const header = document.createElement('div');
  header.style.cssText = [
    'display: flex',
    'align-items: center',
    'justify-content: space-between',
    'padding: 10px 14px',
    'border-bottom: 1px solid var(--chc-border-primary)',
    'background: var(--chc-bg-secondary)',
    'cursor: move',
  ].join('; ');

  // Make header draggable
  enableDrag(header, panel);

  const titleGroup = document.createElement('div');
  titleGroup.style.cssText = 'display: flex; align-items: center; gap: 8px; min-width: 0;';

  const title = document.createElement('span');
  title.textContent = t('chat.tournamentChat');
  title.style.cssText = 'font-weight: 600; font-size: 0.9rem; user-select: none;';

  presenceLabel = document.createElement('span');
  presenceLabel.style.cssText = [
    'display: none',
    'align-items: center',
    'gap: 4px',
    'font-size: 0.72rem',
    'color: var(--chc-text-secondary)',
    'background: var(--chc-bg-primary)',
    'border: 1px solid var(--chc-border-primary)',
    'border-radius: 999px',
    'padding: 1px 8px',
    'user-select: none',
  ].join('; ');
  const presenceIcon = document.createElement('i');
  presenceIcon.className = 'fa-solid fa-user-group';
  presenceIcon.style.cssText = 'font-size: 0.65rem;';
  const presenceCount = document.createElement('span');
  presenceCount.textContent = '0';
  presenceLabel.appendChild(presenceIcon);
  presenceLabel.appendChild(presenceCount);

  titleGroup.appendChild(title);
  titleGroup.appendChild(presenceLabel);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '&times;';
  nameIconButton(closeBtn, t('common.close'));
  closeBtn.style.cssText =
    'background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--chc-text-secondary); line-height: 1;';
  closeBtn.onclick = closeChatPanel;

  header.appendChild(titleGroup);
  header.appendChild(closeBtn);
  panel.appendChild(header);

  // Messages area
  messagesContainer = document.createElement('div');
  messagesContainer.style.cssText = [
    'flex: 1',
    'overflow-y: auto',
    'padding: 8px',
    'min-height: 200px',
    'max-height: 340px',
  ].join('; ');
  panel.appendChild(messagesContainer);

  // Input row
  const inputRow = document.createElement('div');
  // `align-items: stretch` makes the send button match the input's height
  // exactly — the `.button.is-small` and `.input.is-small` rules compute
  // slightly different intrinsic heights (different padding stacks), so
  // without stretch the button reads as floating above the input baseline.
  inputRow.style.cssText =
    'display: flex; align-items: stretch; gap: 6px; padding: 8px; border-top: 1px solid var(--chc-border-primary);';

  input = document.createElement('input');
  input.type = 'text';
  input.className = 'input is-small';
  input.placeholder = 'Type a message...';
  input.style.cssText = 'flex: 1;';
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSend();
  });

  const sendBtn = document.createElement('button');
  sendBtn.className = 'button is-primary is-small';
  sendBtn.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i>';
  sendBtn.title = t('common.send');
  sendBtn.setAttribute('aria-label', t('common.send'));
  sendBtn.onclick = handleSend;

  inputRow.appendChild(input);
  inputRow.appendChild(sendBtn);
  const receipts = readReceiptsToggle();
  panel.appendChild(receipts);
  panel.appendChild(inputRow);

  document.body.appendChild(panel);

  renderMessages();
  renderPresence();
  const receiptsBox = receipts.querySelector('input') as HTMLInputElement;
  unsubscribe = onChatUpdate(() => {
    renderMessages();
    renderPresence();
    // AMS's answer to the preferences load may arrive after the panel opened
    receiptsBox.checked = getReadReceipts();
  });
  requestAnimationFrame(() => input.focus());
}

function closeChatPanel(): void {
  setChatModalOpen(false);
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = undefined;
  }
  const el = document.getElementById(PANEL_ID);
  if (el) el.remove();
}

function enableDrag(handle: HTMLElement, panel: HTMLElement): void {
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  const onMouseMove = (e: MouseEvent) => {
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    panel.style.left = `${startLeft + dx}px`;
    panel.style.top = `${startTop + dy}px`;
    panel.style.right = 'auto';
  };

  const onMouseUp = () => {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
    // Save the panel's final on-screen position so the next open lands
    // where the user left it.
    const rect = panel.getBoundingClientRect();
    savePanelPosition({ left: rect.left, top: rect.top });
  };

  handle.addEventListener('mousedown', (e) => {
    // Don't drag if clicking the close button
    if ((e.target as HTMLElement).tagName === 'BUTTON') return;
    e.preventDefault();
    startX = e.clientX;
    startY = e.clientY;
    const rect = panel.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  });
}
