import { removeAllChildNodes } from 'services/dom/transformers';
import { SETTINGS_GRID_COLUMNS } from './settingsLayout';
import { renderSettingsGrid } from './settingsGrid';

import { TOURNAMENT_SETTINGS } from 'constants/tmxConstants';

const STYLE_ID = 'settings-tab-styles';

export function ensureSettingsStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* ${SETTINGS_GRID_COLUMNS} columns; getSettingsLayout sizes each panel so every row fills the grid. */
    .settings-grid {
      display: grid;
      grid-template-columns: repeat(${SETTINGS_GRID_COLUMNS}, minmax(0, 1fr));
      gap: 16px;
      padding: 16px;
      /* room for the fixed version bar, so it never covers the last panel */
      padding-bottom: calc(16px + var(--settings-version-footer-height, 0px));
    }
    /* Neutral: one surface and border for every panel. Only the Danger Zone keeps a colour. */
    .settings-panel {
      border-radius: 8px;
      padding: 20px;
      border: 1px solid var(--tmx-border-primary);
      background: var(--tmx-bg-elevated);
      color: var(--tmx-text-primary);
    }
    .settings-panel h3 {
      margin: 0 0 12px 0;
      font-size: 1rem;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .settings-panel h3 i {
      font-size: 0.9rem;
      color: var(--tmx-text-secondary);
    }

    /* Danger Zone (journey 82 selects the delete button by this class). */
    .settings-panel.panel-red {
      border-color: var(--tmx-status-error);
      border-left-width: 4px;
    }
    .settings-panel.panel-red h3,
    .settings-panel.panel-red h3 i {
      color: var(--tmx-status-error);
    }

    /* Version bar: what a director reads out to support, without the browser console. Fixed to the window: the
       settings containers do not stretch to its height, so a sticky bar would float under short content. It hides
       with its container when another page or tab is shown. */
    .settings-version-footer {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 16px;
      border-top: 1px solid var(--tmx-border-primary);
      background: var(--tmx-bg-elevated);
      color: var(--tmx-text-secondary);
      font-size: 0.8rem;
    }
    .settings-version-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
    }
    .settings-version-item {
      display: inline-flex;
      gap: 6px;
    }
    .settings-version-value {
      color: var(--tmx-text-primary);
      font-variant-numeric: tabular-nums;
      font-weight: 600;
    }
    .settings-version-item--mismatch .settings-version-value {
      color: var(--tmx-status-error);
    }
    .settings-version-copy {
      flex: none;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid var(--tmx-border-primary);
      background: transparent;
      color: var(--tmx-text-primary);
      font-size: 0.8rem;
      cursor: pointer;
    }
    .settings-version-copy:hover {
      background: var(--tmx-bg-secondary);
    }

    @media (max-width: 900px) {
      .settings-grid { grid-template-columns: 1fr; }
      .settings-grid > * { grid-column: 1 / -1 !important; }
    }
  `;
  document.head.appendChild(style);
}

export function renderSettingsTab(): void {
  const settingsContent = document.getElementById(TOURNAMENT_SETTINGS);
  if (!settingsContent) return;

  ensureSettingsStyles();
  removeAllChildNodes(settingsContent);
  void renderSettingsGrid(settingsContent);
}
