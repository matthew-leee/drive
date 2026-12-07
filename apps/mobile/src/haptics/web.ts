import { WebPlugin } from '@capacitor/core';
import type { HapticClutchCommand } from '@hk-drive/contracts';
import type { HapticCapabilities, HkDriveHapticsPlugin } from './definitions.js';

declare const navigator: {
  readonly vibrate?: ((pattern: number | number[]) => boolean) | undefined;
} | undefined;

export class HkDriveHapticsWeb extends WebPlugin implements HkDriveHapticsPlugin {
  private isVibrateSupported(): boolean {
    try {
      const nav = (globalThis as unknown as { navigator?: unknown }).navigator;
      const candidate = (nav ?? (typeof navigator !== 'undefined' ? navigator : undefined)) as
        | { vibrate?: unknown }
        | undefined;
      return typeof candidate?.vibrate === 'function';
    } catch {
      return false;
    }
  }

  async getCapabilities(): Promise<HapticCapabilities> {
    // iOS Safari lacks navigator.vibrate -> audio_visual_only.
    // Android Chrome/WebView exposes navigator.vibrate -> web_vibration.
    const supported =
      typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
        ? true
        : this.isVibrateSupported();
    return {
      tier: supported ? 'web_vibration' : 'audio_visual_only',
      supported,
      hasAmplitudeControl: false,
      platform: 'web',
    };
  }

  async applyCommand(command: HapticClutchCommand): Promise<void> {
    const nav = (globalThis as unknown as { navigator?: { vibrate?: (pattern: number | number[]) => boolean } }).navigator;
    const vibrate = typeof nav?.vibrate === 'function' ? nav.vibrate.bind(nav) : undefined;
    // Fallback to ambient navigator when tests stub globalThis.navigator directly.
    const effectiveVibrate =
      vibrate ??
      (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
        ? navigator.vibrate.bind(navigator)
        : undefined);
    if (effectiveVibrate === undefined) {
      return;
    }
    switch (command.mode) {
      case 'off': {
        effectiveVibrate(0);
        break;
      }
      case 'stall_shudder': {
        effectiveVibrate([55, 30, 65, 30, 70]);
        break;
      }
      case 'kerb_impact': {
        effectiveVibrate(45);
        break;
      }
      case 'bite_continuous': {
        // Subtle pulse-width modulated vibration; never floods the bridge.
        if (command.intensity >= 0.05) {
          const clamped = Math.max(0, Math.min(1, command.intensity));
          effectiveVibrate(Math.round(10 + clamped * 26));
        }
        break;
      }
    }
  }

  async stop(): Promise<void> {
    const nav = (globalThis as unknown as { navigator?: { vibrate?: (pattern: number | number[]) => boolean } }).navigator;
    try {
      if (typeof nav?.vibrate === 'function') {
        nav.vibrate(0);
        return;
      }
    } catch {
      // Ignore and fall through to ambient check.
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {
        // Swallow: stop must never crash the driving loop.
      }
    }
  }
}
