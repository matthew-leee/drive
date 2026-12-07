import type { GearPosition, GlanceDirection, TurnSignalState } from './vehicle.js';

export type SteeringInputMode =
  | 'wheel'
  | 'gyro'
  | 'buttons'
  | 'keyboard'
  | 'gamepad'
  | 'companion';

export interface ControlFrame {
  readonly timestampMs: number;
  readonly seq: number;
  /** Normalized steering input in [-1, 1] (-1 = full left, +1 = full right). */
  readonly steer: number;
  /** Normalized accelerator pedal in [0, 1]. */
  readonly throttle: number;
  /** Normalized foot brake pedal in [0, 1]. */
  readonly brake: number;
  /**
   * Normalized manual clutch engagement e in [0, 1] (ARCHITECTURE.md §4.2):
   * - e < 0.25: free play (pedal depressed, engine decoupled)
   * - 0.25 <= e <= 0.65: friction bite zone (吊極力子)
   * - e > 0.65: fully engaged (pedal released)
   * Ignored for automatic transmissions (1A / 2A).
   */
  readonly clutch: number;
  readonly handbrake: boolean;
  readonly gear: GearPosition;
  readonly signal: TurnSignalState;
  readonly horn: boolean;
  readonly glance: GlanceDirection;
  /** Pulse true to crank starter after an engine stall. */
  readonly ignitionStarter?: boolean;
  readonly source: SteeringInputMode;
}

export type HapticClutchMode = 'off' | 'bite_continuous' | 'stall_shudder' | 'kerb_impact';

/**
 * Throttled (15-20 Hz) command sent from physics/audio layer to native
 * Capacitor iOS Core Haptics / Android VibrationEffect bridge.
 */
export interface HapticClutchCommand {
  readonly mode: HapticClutchMode;
  /** Normalized intensity in [0, 1]. */
  readonly intensity: number;
  /** Normalized sharpness/crispness in [0, 1]. */
  readonly sharpness: number;
  /** Target modulation frequency in Hz (e.g. 25..120 Hz). */
  readonly frequencyHz: number;
  /** Optional pulse duration in ms for transient bursts (e.g. 250 ms stall shudder). */
  readonly durationMs?: number;
  readonly timestampMs: number;
}
