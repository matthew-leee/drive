import type { GearPosition, GlanceDirection, TurnSignalState, VehicleSpec } from '@hk-drive/contracts';

export interface KeyboardDiscreteCallbacks {
  readonly onToggleHandbrake?: () => void;
  readonly onToggleSignal?: (signal: Exclude<TurnSignalState, 'off'>) => void;
  readonly onSelectGear?: (gear: GearPosition) => void;
  readonly onPulseStarter?: () => void;
}

export interface KeyboardSample {
  readonly active: boolean;
  readonly steerActive: boolean;
  readonly steer: number;
  readonly throttle: number;
  readonly brake: number;
  readonly clutchDelta: number;
  readonly clutchDepressFast: boolean;
  readonly horn: boolean;
  readonly glance: GlanceDirection;
}

const PREVENT_DEFAULT_CODES: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/**
 * Pure desktop keyboard input adapter (DRV-006) replacing TempKeyboardDriver.
 *
 * Keymap:
 * - W / ArrowUp: Throttle
 * - S / ArrowDown: Brake
 * - A / ArrowLeft, D / ArrowRight: Smooth Steering
 * - Space: Toggle Handbrake
 * - Q / E (hold): 120° Left / Right Blind-Spot Glance
 * - Z / X / H: Left / Right / Hazard Turn Signals
 * - B: Horn (hold)
 * - Auto gears: P / R / N / G (Drive)
 * - Manual gears: R / N / 1 / 2 / 3 / 4 / 5
 * - Manual clutch: Shift (fast depress), C (depress), V (release)
 * - I: Ignition Starter (one-shot latched pulse)
 */
export class KeyboardInputAdapter {
  private readonly pressed = new Set<string>();
  private steer = 0;
  private onKeyDownBound: ((e: KeyboardEvent) => void) | null = null;
  private onKeyUpBound: ((e: KeyboardEvent) => void) | null = null;
  private onBlurBound: (() => void) | null = null;
  private attachedTarget: Window | null = null;

  reset(): void {
    this.pressed.clear();
    this.steer = 0;
  }

  handleKeyDown(
    code: string,
    spec: VehicleSpec,
    callbacks: KeyboardDiscreteCallbacks,
    isRepeat = false,
  ): boolean {
    const alreadyDown = this.pressed.has(code);
    this.pressed.add(code);
    if (isRepeat || alreadyDown) {
      return false;
    }

    if (code === 'Space') {
      callbacks.onToggleHandbrake?.();
      return true;
    }
    if (code === 'KeyZ') {
      callbacks.onToggleSignal?.('left');
      return true;
    }
    if (code === 'KeyX') {
      callbacks.onToggleSignal?.('right');
      return true;
    }
    if (code === 'KeyH') {
      callbacks.onToggleSignal?.('hazard');
      return true;
    }
    if (code === 'KeyI') {
      callbacks.onPulseStarter?.();
      return true;
    }

    if (spec.transmission === 'auto') {
      if (code === 'KeyP') callbacks.onSelectGear?.('P');
      else if (code === 'KeyR') callbacks.onSelectGear?.('R');
      else if (code === 'KeyN') callbacks.onSelectGear?.('N');
      else if (code === 'KeyG') callbacks.onSelectGear?.('D');
    } else {
      if (code === 'KeyR') callbacks.onSelectGear?.('R');
      else if (code === 'KeyN') callbacks.onSelectGear?.('N');
      else if (code === 'Digit1') callbacks.onSelectGear?.('1');
      else if (code === 'Digit2') callbacks.onSelectGear?.('2');
      else if (code === 'Digit3') callbacks.onSelectGear?.('3');
      else if (code === 'Digit4') callbacks.onSelectGear?.('4');
      else if (code === 'Digit5') callbacks.onSelectGear?.('5');
    }
    return false;
  }

  handleKeyUp(code: string): void {
    this.pressed.delete(code);
  }

  attach(
    getSpec: () => VehicleSpec,
    callbacks: KeyboardDiscreteCallbacks,
    target: Window = window,
  ): void {
    this.detach();
    this.attachedTarget = target;
    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement &&
        e.target.type !== 'range'
      ) {
        return;
      }
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (
        e.code === 'Space' &&
        (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)
      ) {
        return;
      }
      if (PREVENT_DEFAULT_CODES.has(e.code)) {
        e.preventDefault();
      }
      this.handleKeyDown(e.code, getSpec(), callbacks, e.repeat);
    };
    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.handleKeyUp(e.code);
    };
    this.onBlurBound = () => {
      this.pressed.clear();
    };
    target.addEventListener('keydown', this.onKeyDownBound);
    target.addEventListener('keyup', this.onKeyUpBound);
    target.addEventListener('blur', this.onBlurBound);
  }

  detach(): void {
    if (this.attachedTarget && this.onKeyDownBound && this.onKeyUpBound && this.onBlurBound) {
      this.attachedTarget.removeEventListener('keydown', this.onKeyDownBound);
      this.attachedTarget.removeEventListener('keyup', this.onKeyUpBound);
      this.attachedTarget.removeEventListener('blur', this.onBlurBound);
    }
    this.attachedTarget = null;
    this.onKeyDownBound = null;
    this.onKeyUpBound = null;
    this.onBlurBound = null;
    this.pressed.clear();
  }

  sample(dtSec: number): KeyboardSample {
    const safeDt = Math.max(0.001, Math.min(dtSec, 0.05));
    const left = this.pressed.has('KeyA') || this.pressed.has('ArrowLeft');
    const right = this.pressed.has('KeyD') || this.pressed.has('ArrowRight');
    const steerDir = (right ? 1 : 0) - (left ? 1 : 0);

    if (steerDir !== 0) {
      const counterSteering = steerDir * this.steer < -1e-4;
      const steerRate = counterSteering ? 2.9 : 1.85;
      this.steer = Math.max(-1, Math.min(1, this.steer + steerDir * safeDt * steerRate));
    } else if (Math.abs(this.steer) > 0) {
      const returnStep = Math.max(
        Math.abs(this.steer) * (1 - Math.exp(-safeDt * 6.8)),
        safeDt * 0.85,
      );
      if (Math.abs(this.steer) <= returnStep) {
        this.steer = 0;
      } else {
        this.steer -= Math.sign(this.steer) * returnStep;
      }
    }

    const throttle = this.pressed.has('KeyW') || this.pressed.has('ArrowUp') ? 1 : 0;
    const brake = this.pressed.has('KeyS') || this.pressed.has('ArrowDown') ? 1 : 0;
    const clutchDepressFast =
      this.pressed.has('ShiftLeft') || this.pressed.has('ShiftRight');
    let clutchDelta = 0;
    if (clutchDepressFast) {
      clutchDelta = -safeDt * 2.6;
    } else if (this.pressed.has('KeyC')) {
      clutchDelta = -safeDt * 0.85;
    } else if (this.pressed.has('KeyV')) {
      clutchDelta = safeDt * 0.85;
    }

    let glance: GlanceDirection = 'center';
    if (this.pressed.has('KeyQ')) glance = 'left';
    else if (this.pressed.has('KeyE')) glance = 'right';

    const horn = this.pressed.has('KeyB');
    const steerActive = steerDir !== 0 || Math.abs(this.steer) > 1e-4;
    const active =
      steerActive ||
      throttle > 0 ||
      brake > 0 ||
      clutchDelta !== 0 ||
      horn ||
      glance !== 'center';

    return {
      active,
      steerActive,
      steer: this.steer,
      throttle,
      brake,
      clutchDelta,
      clutchDepressFast,
      horn,
      glance,
    };
  }
}
