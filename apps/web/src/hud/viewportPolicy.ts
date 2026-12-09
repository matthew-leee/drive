export type TouchHudPreference = 'auto' | 'show' | 'hide';

export const PORTRAIT_GUARD_MAX_WIDTH = 520;
export const DESKTOP_MIN_WIDTH = 900;
export const DESKTOP_MIN_HEIGHT = 520;

export interface ViewportEnvironment {
  readonly width: number;
  readonly height: number;
  readonly coarsePointer: boolean;
  readonly maxTouchPoints: number;
}

/**
 * DRV-045 / UX-P0-05: Show animated Rotate-to-Landscape guard on narrow portrait viewports
 * (`width < 520 && height > width`) unless the user explicitly chose "Continue in Portrait".
 */
export function shouldShowPortraitGuard(
  width: number,
  height: number,
  dismissed: boolean,
): boolean {
  if (dismissed) {
    return false;
  }
  return width > 0 && height > 0 && width < PORTRAIT_GUARD_MAX_WIDTH && height > width;
}

/**
 * DRV-046 / UX-P1-01: Adaptive Desktop vs. Touch HUD detection.
 * - On fine-pointer desktop viewports (>= 900x520 without coarse touch pointer): defaults to
 *   clean Desktop Telemetry & Keycap Bar (auto-hides touch wheel & pedals).
 * - On touch devices (`pointer: coarse` or `maxTouchPoints > 0`) or compact mobile viewports
 *   (e.g. 844x390 landscape phone, 390x844 portrait phone): defaults to Sculpted Touch Controls.
 */
export function detectDefaultTouchHud(env: ViewportEnvironment): boolean {
  if (env.coarsePointer || env.maxTouchPoints > 0) {
    return true;
  }
  return env.width < DESKTOP_MIN_WIDTH || env.height < DESKTOP_MIN_HEIGHT;
}

export function resolveTouchHudVisible(
  preference: TouchHudPreference,
  env: ViewportEnvironment,
): boolean {
  if (preference === 'show') {
    return true;
  }
  if (preference === 'hide') {
    return false;
  }
  return detectDefaultTouchHud(env);
}

export function readBrowserViewportEnvironment(): ViewportEnvironment {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720, coarsePointer: false, maxTouchPoints: 0 };
  }
  const coarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const maxTouchPoints =
    typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
      ? navigator.maxTouchPoints
      : 0;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    coarsePointer,
    maxTouchPoints,
  };
}
