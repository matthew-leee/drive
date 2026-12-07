import type { HudStorageLike } from '../hud/hudLayoutStore.js';
import type { AppLocale } from './dictionary.js';

export const LOCALE_STORAGE_KEY = 'hk_drive_locale_v1' as const;

function resolveStorage(storage?: HudStorageLike): HudStorageLike | null {
  if (storage) {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined') {
      const g = globalThis as unknown as { localStorage?: HudStorageLike };
      if (g.localStorage) {
        return g.localStorage;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isAppLocale(value: unknown): value is AppLocale {
  return value === 'zhHK' || value === 'en';
}

export function loadLocale(storage?: HudStorageLike): AppLocale {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return 'zhHK';
  }
  try {
    const raw = resolved.getItem(LOCALE_STORAGE_KEY);
    if (raw === null || raw === '') {
      return 'zhHK';
    }
    const trimmed = raw.trim();
    if (isAppLocale(trimmed)) {
      return trimmed;
    }
    // Tolerate JSON-wrapped values (e.g. `"en"`) from other writers.
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isAppLocale(parsed)) {
        return parsed;
      }
    } catch {
      // Fall through to default.
    }
    return 'zhHK';
  } catch {
    return 'zhHK';
  }
}

export function saveLocale(locale: AppLocale, storage?: HudStorageLike): void {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return;
  }
  try {
    resolved.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    return;
  }
}

export function toggleLocale(current: AppLocale): AppLocale {
  return current === 'zhHK' ? 'en' : 'zhHK';
}
