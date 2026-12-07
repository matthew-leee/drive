import type { GlanceDirection, TurnSignalState } from '@hk-drive/contracts';

/**
 * Structural subset of the standard W3C Gamepad interface so tests can inject
 * deterministic snapshots in Node without requiring browser DOM Gamepad instances.
 */
export interface GamepadButtonSnapshot {
  readonly pressed: boolean;
  readonly value: number;
}

export interface GamepadSnapshot {
  readonly connected: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly GamepadButtonSnapshot[];
}

export interface GamepadDiscreteCallbacks {
  readonly onToggleHandbrake?: () => void;
  readonly onToggleSignal?: (signal: Exclude<TurnSignalState, 'off'>) => void;
  readonly onShiftGear?: (delta: 1 | -1) => void;
  readonly onPulseStarter?: () => void;
}

export interface GamepadSample {
  readonly connected: boolean;
  readonly active: boolean;
  readonly steer: number;
  readonly throttle: number;
  readonly brake: number;
  /** Optional clutch engagement override when clutch button/axis is actively pressed. */
  readonly clutchOverride: number | null;
  readonly horn: boolean;
  readonly glance: GlanceDirection;
}

export interface GamepadAdapterOptions {
  /** Stick center deadzone in [0, 0.35] (default 0.08). */
  readonly deadzone?: number;
  /** Non-linear curve exponent >= 1 for low-speed parking micro-precision (default 1.35). */
  readonly steerExponent?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Standard W3C Gamepad API adapter (DRV-006):
 * - Left Stick X (axis 0): Precision curved steering
 * - RT (button 7): Progressive throttle
 * - LT (button 6): Progressive brake
 * - LB (button 4) / Right Stick Y down: Manual clutch depress
 * - Right Stick X (axis 2): 120° Left / Right blind-spot glance
 * - A (button 0): Toggle handbrake
 * - D-Pad Left / Right (buttons 14 / 15): Left / Right turn signals
 * - D-Pad Down (button 13): Hazard lights
 * - Y / X (buttons 3 / 2): Shift gear up / down
 * - Start (button 9): Ignition starter pulse
 * - R3 / L3 (button 11 / 10): Horn
 */
export class GamepadInputAdapter {
  private readonly deadzone: number;
  private readonly steerExponent: number;
  private readonly prevButtonPressed = new Map<number, boolean>();
  private clutchWasPressed = false;

  constructor(options?: GamepadAdapterOptions) {
    this.deadzone = Math.max(0, Math.min(0.35, options?.deadzone ?? 0.08));
    this.steerExponent = Math.max(1.0, Math.min(2.5, options?.steerExponent ?? 1.35));
  }

  reset(): void {
    this.prevButtonPressed.clear();
    this.clutchWasPressed = false;
  }

  private isRisingEdge(buttons: readonly GamepadButtonSnapshot[], index: number): boolean {
    const now = Boolean(buttons[index]?.pressed);
    const prev = this.prevButtonPressed.get(index) ?? false;
    this.prevButtonPressed.set(index, now);
    return now && !prev;
  }

  private shapeAxis(raw: number): number {
    if (!Number.isFinite(raw)) {
      return 0;
    }
    const abs = Math.abs(raw);
    if (abs <= this.deadzone) {
      return 0;
    }
    const norm = Math.min(1, (abs - this.deadzone) / Math.max(1e-4, 1 - this.deadzone));
    return Math.sign(raw) * Math.pow(norm, this.steerExponent);
  }

  /**
   * Reads the first connected browser Gamepad if running in a browser environment.
   */
  readBrowserGamepad(): GamepadSnapshot | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      if (pad && pad.connected) {
        return pad;
      }
    }
    return null;
  }

  sample(
    snapshot: GamepadSnapshot | null,
    callbacks: GamepadDiscreteCallbacks,
  ): GamepadSample {
    if (!snapshot || !snapshot.connected) {
      this.prevButtonPressed.clear();
      return {
        connected: false,
        active: false,
        steer: 0,
        throttle: 0,
        brake: 0,
        clutchOverride: null,
        horn: false,
        glance: 'center',
      };
    }

    const buttons = snapshot.buttons;
    const axes = snapshot.axes;

    // Discrete edge-triggered actions
    if (this.isRisingEdge(buttons, 0)) callbacks.onToggleHandbrake?.();
    if (this.isRisingEdge(buttons, 14)) callbacks.onToggleSignal?.('left');
    if (this.isRisingEdge(buttons, 15)) callbacks.onToggleSignal?.('right');
    if (this.isRisingEdge(buttons, 13)) callbacks.onToggleSignal?.('hazard');
    if (this.isRisingEdge(buttons, 3)) callbacks.onShiftGear?.(1);
    if (this.isRisingEdge(buttons, 2)) callbacks.onShiftGear?.(-1);
    if (this.isRisingEdge(buttons, 9)) callbacks.onPulseStarter?.();

    const steer = this.shapeAxis(axes[0] ?? 0);
    const throttle = clamp01(buttons[7]?.value ?? 0);
    const brake = clamp01(buttons[6]?.value ?? 0);

    // Manual clutch: LB (button 4) depresses clutch toward 0 when held and cleanly re-engages to 1 on release
    const lbVal = clamp01(buttons[4]?.value ?? 0);
    let clutchOverride: number | null = null;
    if (lbVal > 0.05) {
      this.clutchWasPressed = true;
      clutchOverride = clamp01(1 - lbVal);
    } else if (this.clutchWasPressed) {
      this.clutchWasPressed = false;
      clutchOverride = 1;
    }

    // Right stick X (axis 2) drives 120° blind-spot glance
    const rightStickX = axes[2] ?? 0;
    let glance: GlanceDirection = 'center';
    if (rightStickX <= -0.55) glance = 'left';
    else if (rightStickX >= 0.55) glance = 'right';

    const horn = Boolean(buttons[10]?.pressed || buttons[11]?.pressed);
    const active =
      Math.abs(steer) > 1e-3 ||
      throttle > 0.02 ||
      brake > 0.02 ||
      clutchOverride !== null ||
      horn ||
      glance !== 'center';

    return {
      connected: true,
      active,
      steer,
      throttle,
      brake,
      clutchOverride,
      horn,
      glance,
    };
  }
}
