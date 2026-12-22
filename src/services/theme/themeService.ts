import { loadSettings, persistConfigToStorage, saveSettings } from 'services/settings/settingsStorage';
import { applyThemePalette, resolveThemePalette, type ThemeMode } from 'courthive-components';
import { context } from 'services/context';
import { t } from 'i18n';

type ThemePreference = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'tmx_theme'; // Fast-access key for FOIT script
// Fast-access palette keys, read by public/theme-init.js before the bundle loads
const PALETTE_STORAGE_KEYS: Record<ThemeMode, string> = { light: 'tmx_palette_light', dark: 'tmx_palette_dark' };

type FontOption = {
  label: string;
  value: string;
  /** Google Fonts family name — omit for system/locally-available fonts */
  googleFont?: string;
};

export const fontOptions = () => ({
  system: {
    label: t('theme.systemDefault'),
    value:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, 'Helvetica Neue', Helvetica, Arial, sans-serif",
  },
  inter: {
    label: 'Inter',
    value: "'Inter', system-ui, -apple-system, sans-serif",
    googleFont: 'Inter:wght@400;500;600;700',
  },
  poppins: {
    label: 'Poppins',
    value: "'Poppins', sans-serif",
    googleFont: 'Poppins:wght@400;500;600;700',
  },
  lato: {
    label: 'Lato',
    value: "'Lato', sans-serif",
    googleFont: 'Lato:wght@400;700',
  },
  roboto: {
    label: 'Roboto',
    value: "'Roboto', sans-serif",
    googleFont: 'Roboto:wght@400;500;700',
  },
  'open-sans': {
    label: 'Open Sans',
    value: "'Open Sans', sans-serif",
    googleFont: 'Open+Sans:wght@400;600;700',
  },
  'source-sans': {
    label: 'Source Sans 3',
    value: "'Source Sans 3', sans-serif",
    googleFont: 'Source+Sans+3:wght@400;600;700',
  },
  nunito: {
    label: 'Nunito',
    value: "'Nunito', sans-serif",
    googleFont: 'Nunito:wght@400;600;700',
  },
});

export const fontSizeOptions = () => ({
  xs: { label: t('theme.sizes.xs'), value: '13px' },
  sm: { label: t('theme.sizes.sm'), value: '14px' },
  md: { label: t('theme.sizes.md'), value: '16px' },
  lg: { label: t('theme.sizes.lg'), value: '18px' },
  xl: { label: t('theme.sizes.xl'), value: '20px' },
});

/** Track which fonts have already been injected so we don't add duplicate <link> tags. */
const loadedFonts = new Set<string>();

/**
 * Inject a Google Fonts <link> for on-demand loading.
 * Uses display=swap so text renders immediately in a fallback font,
 * then swaps to the web font once downloaded.
 */
function loadGoogleFont(option: FontOption): void {
  if (!option.googleFont || loadedFonts.has(option.googleFont)) return;
  loadedFonts.add(option.googleFont);

  // Preconnect (idempotent — browser deduplicates)
  if (!document.querySelector('link[href="https://fonts.gstatic.com"]')) {
    const preconnect = document.createElement('link');
    preconnect.rel = 'preconnect';
    preconnect.href = 'https://fonts.gstatic.com';
    preconnect.crossOrigin = '';
    document.head.appendChild(preconnect);
  }

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${option.googleFont}&display=swap`;
  document.head.appendChild(link);
}

let mediaQuery: MediaQueryList | null = null;

/**
 * Resolve the effective theme from a preference value.
 */
function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return pref;
}

/** The palette chosen for `mode`, resolved to a valid id (unset, unknown or retired → the mode's default). */
export function getPalettePreference(mode: ThemeMode): string {
  const settings = loadSettings();
  return resolveThemePalette(mode, mode === 'dark' ? settings?.darkPalette : settings?.lightPalette);
}

/**
 * Choose the palette for one mode. Applies immediately when that mode is showing; otherwise it is stored and
 * takes effect the next time the mode switches (including an OS switch under `system`).
 */
export function setPalettePreference(mode: ThemeMode, paletteId: string): void {
  const resolved = resolveThemePalette(mode, paletteId);
  saveSettings(mode === 'dark' ? { darkPalette: resolved } : { lightPalette: resolved });
  localStorage.setItem(PALETTE_STORAGE_KEYS[mode], resolved);
  if (resolveTheme(getThemePreference()) === mode) applyTheme(getThemePreference());
}

/**
 * Apply the given theme to the DOM.
 * - Sets `data-theme` on <html> (drives CSS variable theming)
 * - Sets `data-palette` to the palette chosen for that mode
 * - Toggles `tmx-dark` class on <body> (for custom selectors)
 */
export function applyTheme(pref: ThemePreference): void {
  const theme = resolveTheme(pref);
  document.documentElement.setAttribute('data-theme', theme);
  const palette = applyThemePalette(theme, getPalettePreference(theme));
  localStorage.setItem(PALETTE_STORAGE_KEYS[theme], palette);
  document.body.classList.toggle('tmx-dark', theme === 'dark');

  // Persist for FOIT prevention script
  localStorage.setItem(THEME_STORAGE_KEY, pref);

  // Persist in TMXSettings
  persistConfigToStorage({ theme: pref });

  // Notify live components
  context.ee?.emit('THEME_CHANGE', { theme, preference: pref, palette });
}

/**
 * Cycle through theme preferences: light → dark → system → light.
 * Returns the new preference.
 */
export function cycleTheme(): ThemePreference {
  const current = getThemePreference();
  const next: ThemePreference = current === 'light' ? 'dark' : current === 'dark' ? 'system' : 'light';
  applyTheme(next);
  return next;
}

/**
 * Get the Font Awesome icon class for the current theme preference.
 */
export function getThemeIcon(pref?: ThemePreference): string {
  const p = pref ?? getThemePreference();
  if (p === 'light') return 'fa-sun';
  if (p === 'dark') return 'fa-moon';
  return 'fa-circle-half-stroke';
}

/**
 * Wire up a navbar icon to cycle through theme preferences on click.
 * Updates the icon class to reflect the current preference.
 */
export function initThemeToggle(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;

  const updateIcon = () => {
    const icon = getThemeIcon();
    // tmx-nav-button: the toggle is a navbar <button> (rootBlock.ts), reset by that class
    el.className = `tmx-nav-button fa-solid ${icon}`;
    const pref = getThemePreference();
    const modeKey = { light: 'themeLight', dark: 'themeDark' }[pref as string] ?? 'themeSystem';
    const modeLabel = t('modals.settings.' + modeKey);
    const label = `${t('modals.settings.theme')}: ${modeLabel}`;
    el.title = label;
    el.setAttribute('aria-label', label);
  };

  updateIcon();

  el.addEventListener('click', () => {
    cycleTheme();
    updateIcon();
  });

  // Also update when theme changes from elsewhere (e.g. settings still open in another context)
  context.ee?.on('THEME_CHANGE', () => updateIcon());
}

/**
 * Initialize theme and font on app startup. Call from setupTMX().
 */
export function initTheme(): void {
  const settings = loadSettings();
  const pref: ThemePreference = settings?.theme ?? 'dark';

  applyTheme(pref);

  // Apply saved font preference (loads web font on demand if needed)
  const fontKey = settings?.fontFamily ?? 'system';
  const fontOption = fontOptions()[fontKey] ?? fontOptions().system;
  loadGoogleFont(fontOption);
  document.documentElement.style.setProperty('--tmx-font-family', fontOption.value);

  // Apply saved font size preference
  const fontSizeKey = settings?.fontSize ?? 'md';
  const fontSizeOption = fontSizeOptions()[fontSizeKey] ?? fontSizeOptions().md;
  document.documentElement.style.setProperty('--tmx-font-size', fontSizeOption.value);

  // Listen for OS preference changes when in 'system' mode
  mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  mediaQuery.addEventListener('change', () => {
    const currentPref = loadSettings()?.theme ?? 'dark';
    if (currentPref === 'system') {
      applyTheme('system');
    }
  });
}

/**
 * Get the current theme preference.
 */
export function getThemePreference(): ThemePreference {
  return loadSettings()?.theme ?? 'dark';
}

/**
 * Apply a font-family to the document by setting --tmx-font-family.
 * Loads the web font on demand if needed, then persists the choice.
 */
export function applyFont(key: string): void {
  const option = fontOptions()[key] ?? fontOptions().system;
  loadGoogleFont(option);
  document.documentElement.style.setProperty('--tmx-font-family', option.value);

  persistConfigToStorage({ fontFamily: key });
}

/**
 * Apply a font-size to the document by setting --tmx-font-size.
 * Persists the choice in settings.
 */
export function applyFontSize(key: string): void {
  const option = fontSizeOptions()[key] ?? fontSizeOptions().md;
  document.documentElement.style.setProperty('--tmx-font-size', option.value);

  persistConfigToStorage({ fontSize: key });
}

/**
 * Get the current font preference key.
 */
export function getFontPreference(): string {
  return loadSettings()?.fontFamily ?? 'system';
}

/**
 * Get the current font size preference key.
 */
export function getFontSizePreference(): string {
  return loadSettings()?.fontSize ?? 'md';
}
