import type { HapticClutchCommand } from '@hk-drive/contracts';

/**
 * Throttles continuous clutch haptic commands to 15-20 Hz (~18.2 Hz / 55 ms interval)
 * so Capacitor iOS Core Haptics / Android VibrationEffect bridges are never flooded at 60 Hz
 * (ARCHITECTURE.md §4.2), while forwarding transient stall shudders immediately.
 */
export const STALL_SHUDDER_DURATION_MS = 250;

export class HapticClutchEmitter {
  private readonly minContinuousIntervalMs: number;
  private lastEmitMs = -Infinity;
  private lastMode: HapticClutchCommand['mode'] = 'off';
  private stallShudderUntilMs = -Infinity;
  private pendingResetOff = false;

  constructor(targetHz = 18) {
    const clampedHz = Math.max(15, Math.min(20, targetHz));
    this.minContinuousIntervalMs = 1000 / clampedHz;
  }

  reset(): void {
    // Only arm a one-shot 'off' emission if haptics were previously active,
    // avoiding spurious navigator.vibrate(0) browser console warnings on cold start.
    const wasActive = this.lastMode !== 'off';
    this.lastEmitMs = -Infinity;
    this.lastMode = 'off';
    this.stallShudderUntilMs = -Infinity;
    this.pendingResetOff = wasActive;
  }

  /**
   * Evaluates current physics state and returns a HapticClutchCommand if one should be emitted
   * on this tick, or null if throttled / unchanged off state.
   */
  evaluate(params: {
    readonly timestampMs: number;
    readonly justStalled: boolean;
    readonly biteIntensity: number;
    readonly engineRpm: number;
    readonly idleRpm: number;
  }): HapticClutchCommand | null {
    const { timestampMs, justStalled, biteIntensity, engineRpm, idleRpm } = params;

    // Guard against sim-clock rewind across worker resets.
    if (timestampMs < this.lastEmitMs) {
      this.lastEmitMs = -Infinity;
      this.stallShudderUntilMs = -Infinity;
    }

    // Immediate 250 ms shudder burst on stall (never delayed by continuous throttle)
    if (justStalled) {
      this.lastEmitMs = timestampMs;
      this.lastMode = 'stall_shudder';
      this.stallShudderUntilMs = timestampMs + STALL_SHUDDER_DURATION_MS;
      this.pendingResetOff = false;
      return {
        mode: 'stall_shudder',
        intensity: 1.0,
        sharpness: 0.9,
        frequencyHz: 35,
        durationMs: STALL_SHUDDER_DURATION_MS,
        timestampMs,
      };
    }

    // Hold off emitting 'off' or continuous updates during the 250 ms stall shudder
    // so native iOS/Android haptic bridges don't cancel the stall shudder on the next 16.7 ms tick!
    if (timestampMs < this.stallShudderUntilMs) {
      return null;
    }

    const activeBite = biteIntensity >= 0.03;
    if (!activeBite) {
      if (this.lastMode !== 'off' || this.pendingResetOff) {
        this.lastEmitMs = timestampMs;
        this.lastMode = 'off';
        this.pendingResetOff = false;
        return {
          mode: 'off',
          intensity: 0,
          sharpness: 0,
          frequencyHz: 0,
          timestampMs,
        };
      }
      return null;
    }

    this.pendingResetOff = false;

    // Continuous bite-point updates throttled strictly to 15-20 Hz
    if (
      this.lastMode === 'bite_continuous' &&
      timestampMs - this.lastEmitMs < this.minContinuousIntervalMs
    ) {
      return null;
    }

    const rpmNorm = Math.max(0.3, Math.min(1.5, engineRpm / Math.max(idleRpm, 500)));
    const frequencyHz = Math.round(28 + biteIntensity * 52 * rpmNorm);
    const sharpness = Math.max(0.15, Math.min(0.95, 0.25 + biteIntensity * 0.65));

    this.lastEmitMs = timestampMs;
    this.lastMode = 'bite_continuous';
    return {
      mode: 'bite_continuous',
      intensity: Math.max(0, Math.min(1, biteIntensity)),
      sharpness,
      frequencyHz,
      timestampMs,
    };
  }
}
