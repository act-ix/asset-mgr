/**
 * User Profile (P8-06, FR-176/177, D§11.3): read-only account details plus
 * preferences — theme (light/dark/system) and email notification opt-in.
 * Preferences persist server-side via PATCH /me/preferences (audited); the
 * theme applies immediately and mirrors to localStorage for the
 * pre-hydration script.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  useSessionUser,
  useUpdateSessionPreferences,
  type UserPreferences,
} from '@/features/auth/session-provider';
import { apiPatch, ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import { applyTheme, isThemePreference, type ThemePreference } from '@/lib/theme';
import { cn } from '@/lib/utils';

const ROLE_LABELS: Record<string, string> = {
  VIEW_ONLY: 'View Only',
  HR_ADMIN: 'HR Admin',
  APP_ADMIN: 'App Admin',
};

const THEME_OPTIONS: { value: ThemePreference; label: string; hint: string }[] = [
  { value: 'light', label: 'Light', hint: 'Always use the light theme' },
  { value: 'dark', label: 'Dark', hint: 'Always use the navy dark theme' },
  { value: 'system', label: 'Follow system', hint: 'Match your OS appearance setting' },
];

function patchPreferences(patch: UserPreferences): Promise<{ preferences: UserPreferences }> {
  return apiPatch('/api/v1/me/preferences', patch);
}

export function ProfilePage() {
  const user = useSessionUser();
  const updateSession = useUpdateSessionPreferences();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Optimistic local state: controls respond instantly; a failed PATCH
  // rolls back to the server value (NFR-215 — input never silently lost).
  const prefTheme = user?.preferences?.theme;
  const serverTheme: ThemePreference = isThemePreference(prefTheme) ? prefTheme : 'system';
  const serverEmailOptIn = user?.preferences?.emailNotifications !== false;
  const [theme, setTheme] = useState<ThemePreference>(serverTheme);
  const [emailOptIn, setEmailOptIn] = useState(serverEmailOptIn);

  const mutation = useMutation({
    mutationFn: patchPreferences,
    onSuccess: (res) => {
      setError(null);
      setSaved(true);
      updateSession(res.preferences);
    },
    onError: (err) => {
      setSaved(false);
      setError(err instanceof ApiError ? messageForProblem(err.problem) : 'Request failed.');
      // Roll back the optimistic state to the authoritative server value.
      setTheme(serverTheme);
      setEmailOptIn(serverEmailOptIn);
      applyTheme(serverTheme);
    },
  });

  if (!user) return null;
  const emailEffective = user.role === 'HR_ADMIN' || user.role === 'APP_ADMIN';

  const changeTheme = (value: ThemePreference): void => {
    setTheme(value);
    applyTheme(value); // instant feedback; server confirm follows
    mutation.mutate({ theme: value });
  };
  const changeEmailOptIn = (value: boolean): void => {
    setEmailOptIn(value);
    mutation.mutate({ emailNotifications: value });
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold text-text">Profile</h1>

      <section
        aria-labelledby="account-heading"
        className="space-y-3 rounded-lg border border-border-token bg-surface p-4"
      >
        <h2 id="account-heading" className="text-lg font-semibold text-text">
          Account
        </h2>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium text-text-muted">Name</dt>
            <dd className="text-text">{user.displayName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-text-muted">Email</dt>
            <dd className="text-text">{user.email}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-text-muted">Role</dt>
            <dd className="text-text">{ROLE_LABELS[user.role] ?? user.role}</dd>
          </div>
        </dl>
        <p className="text-xs text-text-muted">
          Account details come from your identity provider and are read-only here. Role changes are
          made by an App Admin in System Settings.
        </p>
      </section>

      <section
        aria-labelledby="prefs-heading"
        className="space-y-4 rounded-lg border border-border-token bg-surface p-4"
      >
        <h2 id="prefs-heading" className="text-lg font-semibold text-text">
          Preferences
        </h2>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-text">Theme</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {THEME_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={cn(
                  'flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm',
                  theme === option.value
                    ? 'border-primary bg-surface-raised'
                    : 'border-border-token hover:bg-surface-raised',
                )}
              >
                <span className="flex items-center gap-2 font-medium text-text">
                  <input
                    type="radio"
                    name="theme"
                    value={option.value}
                    checked={theme === option.value}
                    onChange={() => changeTheme(option.value)}
                  />
                  {option.label}
                </span>
                <span className="text-xs text-text-muted">{option.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1 border-t border-border-token pt-3">
          <label className="flex items-center gap-2 text-sm font-medium text-text">
            <input
              type="checkbox"
              checked={emailOptIn}
              onChange={(e) => changeEmailOptIn(e.target.checked)}
            />
            Email notifications
          </label>
          <p className="text-xs text-text-muted">
            Daily digest of new warranty and lifecycle notifications.
            {!emailEffective &&
              ' Emails are sent to HR Admins and App Admins only (FR-143) — this setting takes effect if your role changes.'}
          </p>
        </div>

        {saved && (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
            Preferences saved. They apply on every browser you sign in from.
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
