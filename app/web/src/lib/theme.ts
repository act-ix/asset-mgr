/**
 * Theme choreography (P8-06, FR-176/177, NFR-211, D§11.3). The server value
 * (users.preferences.theme) is authoritative; localStorage holds a mirror
 * that the inline pre-hydration script in index.html reads to prevent a
 * flash of the wrong theme before React mounts.
 */
export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'theme';

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return pref;
}

/** Applies the preference to <html> and mirrors it for the pre-hydration
 *  script. Call whenever the authoritative value changes (FR-177). */
export function applyTheme(pref: ThemePreference): void {
  document.documentElement.classList.toggle('dark', resolveTheme(pref) === 'dark');
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Storage unavailable (private mode): the theme still applies this load.
  }
}

/** Re-resolve on OS scheme changes while the preference is `system`. */
export function watchSystemTheme(getPref: () => ThemePreference): () => void {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = (): void => {
    if (getPref() === 'system') applyTheme('system');
  };
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
