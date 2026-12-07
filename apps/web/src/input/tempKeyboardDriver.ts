import {
  PHASE1_VEHICLE_SPECS,
  type ControlFrame,
  type GearPosition,
  type GlanceDirection,
  type TurnSignalState,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';

/**
 * Minimal temporary desktop keyboard input bridge for Session 2 Part B verification.
 * Replaced by the full Unified Input Hub (touch/gyro/gamepad/WebRTC) in DRV-006 (Session 3).
 *
 * Keymap:
 * - W / ArrowUp: Throttle
 * - S / ArrowDown: Brake
 * - A / ArrowLeft, D / ArrowRight: Smooth Steering
 * - Space: Toggle Handbrake
 * - Q / E (hold): 120° Left / Right Blind-Spot Glance
 * - Z / X / H: Left / Right / Hazard Turn Signals
 * - Auto gears: P / R / N / G (Drive)
 * - Manual gears: R / N / 1 / 2 / 3 / 4 / 5
 * - Manual clutch: Shift (hold to depress toward 0), C (depress), V (release), or slider override
 * - I: Ignition Starter (restart stalled manual engine in N or clutch < 0.25)
 */
export class TempKeyboardDriver {
  private readonly pressed = new Set<string>();
  private vehicleId: VehicleArchetypeId;
  private steer = 0;
  private clutch = 0;
  private clutchSliderOverride: number | null = null;
  private handbrake = false;
  private gear: GearPosition = 'D';
  private signal: TurnSignalState = 'off';
  private ignitionStarter = false;
  private seq = 0;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(initialVehicleId: VehicleArchetypeId) {
    this.vehicleId = initialVehicleId;
    this.resetForVehicle(initialVehicleId, false);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);
  }

  attach(): void {
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.pressed.clear();
  }

  resetForVehicle(vehicleId: VehicleArchetypeId, recommendedHandbrake: boolean): void {
    this.vehicleId = vehicleId;
    const spec = PHASE1_VEHICLE_SPECS[vehicleId];
    this.steer = 0;
    this.handbrake = recommendedHandbrake;
    this.signal = 'off';
    this.ignitionStarter = false;
    this.clutchSliderOverride = null;
    if (spec.transmission === 'auto') {
      this.gear = 'D';
      this.clutch = 1;
    } else {
      this.gear = 'N';
      this.clutch = 0;
    }
  }

  setGear(gear: GearPosition): void {
    this.gear = gear;
  }

  setHandbrake(engaged: boolean): void {
    this.handbrake = engaged;
  }

  setClutchOverride(e: number | null): void {
    this.clutchSliderOverride = e === null ? null : Math.max(0, Math.min(1, e));
    if (this.clutchSliderOverride !== null) {
      this.clutch = this.clutchSliderOverride;
    }
  }

  pulseIgnitionStarter(): void {
    this.ignitionStarter = true;
  }

  getGear(): GearPosition {
    return this.gear;
  }

  getHandbrake(): boolean {
    return this.handbrake;
  }

  getClutch(): number {
    return this.clutch;
  }

  private handleBlur(): void {
    this.pressed.clear();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    // Ignore typing in form controls
    if (
      e.target instanceof HTMLInputElement &&
      e.target.type !== 'range'
    ) {
      return;
    }
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    const isRepeat = this.pressed.has(code);
    this.pressed.add(code);

    if (isRepeat) {
      return;
    }

    const spec = PHASE1_VEHICLE_SPECS[this.vehicleId];
    if (code === 'Space') {
      this.handbrake = !this.handbrake;
    } else if (code === 'KeyZ') {
      this.signal = this.signal === 'left' ? 'off' : 'left';
    } else if (code === 'KeyX') {
      this.signal = this.signal === 'right' ? 'off' : 'right';
    } else if (code === 'KeyH') {
      this.signal = this.signal === 'hazard' ? 'off' : 'hazard';
    } else if (code === 'KeyI') {
      this.ignitionStarter = true;
    } else if (spec.transmission === 'auto') {
      if (code === 'KeyP') this.gear = 'P';
      else if (code === 'KeyR') this.gear = 'R';
      else if (code === 'KeyN') this.gear = 'N';
      else if (code === 'KeyG') this.gear = 'D';
    } else {
      if (code === 'KeyR') this.gear = 'R';
      else if (code === 'KeyN') this.gear = 'N';
      else if (code === 'Digit1') this.gear = '1';
      else if (code === 'Digit2') this.gear = '2';
      else if (code === 'Digit3') this.gear = '3';
      else if (code === 'Digit4') this.gear = '4';
      else if (code === 'Digit5') this.gear = '5';
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.pressed.delete(e.code);
  }

  sample(dtSec: number, nowMs: number): ControlFrame {
    const spec = PHASE1_VEHICLE_SPECS[this.vehicleId];

    // Smooth steering integration
    const left = this.pressed.has('KeyA') || this.pressed.has('ArrowLeft');
    const right = this.pressed.has('KeyD') || this.pressed.has('ArrowRight');
    const steerDir = (right ? 1 : 0) - (left ? 1 : 0);
    if (steerDir !== 0) {
      this.steer = Math.max(-1, Math.min(1, this.steer + steerDir * dtSec * 2.2));
    } else {
      const returnStep = dtSec * 3.0;
      if (Math.abs(this.steer) <= returnStep) {
        this.steer = 0;
      } else {
        this.steer -= Math.sign(this.steer) * returnStep;
      }
    }

    const throttle = this.pressed.has('KeyW') || this.pressed.has('ArrowUp') ? 1 : 0;
    const brake = this.pressed.has('KeyS') || this.pressed.has('ArrowDown') ? 1 : 0;

    // Manual clutch progressive control (C/V fine control, Shift full depress)
    if (spec.transmission === 'manual') {
      if (this.pressed.has('ShiftLeft') || this.pressed.has('ShiftRight')) {
        this.clutchSliderOverride = null;
        this.clutch = Math.max(0, this.clutch - dtSec * 2.6);
      } else if (this.pressed.has('KeyC')) {
        this.clutchSliderOverride = null;
        this.clutch = Math.max(0, this.clutch - dtSec * 0.85);
      } else if (this.pressed.has('KeyV')) {
        this.clutchSliderOverride = null;
        this.clutch = Math.min(1, this.clutch + dtSec * 0.85);
      } else if (this.clutchSliderOverride !== null) {
        this.clutch = this.clutchSliderOverride;
      }
    } else {
      this.clutch = 1;
    }

    let glance: GlanceDirection = 'center';
    if (this.pressed.has('KeyQ')) glance = 'left';
    else if (this.pressed.has('KeyE')) glance = 'right';

    const starterPulse = this.ignitionStarter;
    this.ignitionStarter = false;

    this.seq += 1;
    return {
      timestampMs: nowMs,
      seq: this.seq,
      steer: this.steer,
      throttle,
      brake,
      clutch: this.clutch,
      handbrake: this.handbrake,
      gear: this.gear,
      signal: this.signal,
      horn: false,
      glance,
      ...(starterPulse ? { ignitionStarter: true } : {}),
      source: 'keyboard',
    };
  }
}
