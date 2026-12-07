import type { HapticClutchCommand } from '@hk-drive/contracts';

/**
 * Shared haptic hardware capability tiers across iOS Core Haptics, Android Vibrator,
 * Web Vibration API, and Audio/Visual fallback (ARCHITECTURE.md §4.2).
 */
export type HapticCapabilityTier =
  | 'ios_core_haptics'
  | 'android_amplitude'
  | 'android_pulse_fallback'
  | 'web_vibration'
  | 'audio_visual_only';

export interface HapticClutchBridge {
  readonly tier: HapticCapabilityTier;
  initialize(): Promise<HapticCapabilityTier>;
  dispatch(command: HapticClutchCommand): void;
  stop(): void;
  dispose(): void;
}

export interface VibrateNavigatorLike {
  vibrate?(pattern: number | number[]): boolean;
}

/**
 * Zero-dependency Web / Desktop / iOS Safari fallback haptic bridge.
 * On Android Chrome/WebView where `navigator.vibrate` exists, translates 15-20 Hz
 * HapticClutchCommands into brief non-flooding pulse patterns. On Desktop and iOS Safari
 * (no Web Vibration API), gracefully reports `'audio_visual_only'` so the procedural audio
 * lugging synth + visual bite-point arc carry the clutch feedback.
 */
export class WebFallbackHapticBridge implements HapticClutchBridge {
  private currentTier: HapticCapabilityTier;
  private readonly nav: VibrateNavigatorLike | undefined;
  private lastContinuousMs = -Infinity;
  private readonly minContinuousIntervalMs = 45;

  constructor(nav?: VibrateNavigatorLike) {
    this.nav = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
    this.currentTier =
      typeof this.nav?.vibrate === 'function' ? 'web_vibration' : 'audio_visual_only';
  }

  get tier(): HapticCapabilityTier {
    return this.currentTier;
  }

  async initialize(): Promise<HapticCapabilityTier> {
    this.currentTier =
      typeof this.nav?.vibrate === 'function' ? 'web_vibration' : 'audio_visual_only';
    return this.currentTier;
  }

  dispatch(command: HapticClutchCommand): void {
    if (typeof this.nav?.vibrate !== 'function') {
      return;
    }

    try {
      if (command.mode === 'off') {
        this.nav.vibrate(0);
        return;
      }
      if (command.mode === 'stall_shudder') {
        this.lastContinuousMs = command.timestampMs;
        this.nav.vibrate([55, 30, 65, 30, 70]);
        return;
      }
      if (command.mode === 'kerb_impact') {
        this.nav.vibrate(45);
        return;
      }
      // bite_continuous: guard against >20 Hz vibration calls, resetting on sim-clock rewind
      if (command.timestampMs < this.lastContinuousMs) {
        this.lastContinuousMs = -Infinity;
      }
      if (command.timestampMs - this.lastContinuousMs < this.minContinuousIntervalMs) {
        return;
      }
      if (command.intensity < 0.05) {
        return;
      }
      this.lastContinuousMs = command.timestampMs;
      const pulseMs = Math.round(10 + Math.max(0, Math.min(1, command.intensity)) * 26);
      this.nav.vibrate(pulseMs);
    } catch {
      // Never throw into the driving control loop
    }
  }

  stop(): void {
    this.lastContinuousMs = -Infinity;
    if (typeof this.nav?.vibrate === 'function') {
      try {
        this.nav.vibrate(0);
      } catch {
        // Ignore vibration cancel errors
      }
    }
  }

  dispose(): void {
    this.stop();
  }
}
