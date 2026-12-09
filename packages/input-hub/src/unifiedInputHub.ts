import {
  PHASE1_VEHICLE_SPECS,
  type ControlFrame,
  type GearPosition,
  type GlanceDirection,
  type HapticClutchCommand,
  type SteeringInputMode,
  type TurnSignalState,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';
import {
  GamepadInputAdapter,
  type GamepadAdapterOptions,
  type GamepadSnapshot,
} from './gamepadAdapter.js';
import {
  GyroLowPassFilter,
  extractLandscapeTiltDeg,
  type GyroFilterOptions,
} from './gyroFilter.js';
import {
  WebFallbackHapticBridge,
  type HapticCapabilityTier,
  type HapticClutchBridge,
} from './hapticsBridge.js';
import { KeyboardInputAdapter } from './keyboardAdapter.js';

export type TouchSteeringMode = 'wheel' | 'gyro' | 'buttons';

export interface DiscreteInputState {
  readonly vehicleId: VehicleArchetypeId;
  readonly gear: GearPosition;
  readonly handbrake: boolean;
  readonly signal: TurnSignalState;
  readonly touchSteeringMode: TouchSteeringMode;
  readonly clutch: number;
  readonly hapticTier: HapticCapabilityTier;
}

export interface UnifiedInputHubOptions {
  readonly initialTouchSteeringMode?: TouchSteeringMode;
  readonly initialHandbrake?: boolean;
  readonly gyro?: GyroFilterOptions;
  readonly gamepad?: GamepadAdapterOptions;
  readonly hapticsBridge?: HapticClutchBridge;
  /** Emitted ONLY on discrete state changes (never at 60 Hz) so React HUD avoids 60 Hz re-renders. */
  readonly onDiscreteStateChange?: (state: DiscreteInputState) => void;
}

const AUTO_GEAR_ORDER: readonly GearPosition[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEAR_ORDER: readonly GearPosition[] = ['R', 'N', '1', '2', '3', '4', '5'];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/**
 * Unified Input Hub (DRV-006):
 * Normalizes Touch Steering Wheel, 4 Hz Low-Pass Filtered Gyroscope Tilt, Touch Left/Right
 * Buttons, Progressive Pedals, Progressive Clutch Slider, Desktop Keyboard, and Gamepad API
 * into a single deterministic `ControlFrame` stream — while also managing the HapticClutchBridge
 * and latching one-shot `ignitionStarter` pulses cleanly.
 */
export class UnifiedInputHub {
  private vehicleId: VehicleArchetypeId;
  private touchSteeringMode: TouchSteeringMode;
  private readonly gyroFilter: GyroLowPassFilter;
  private readonly keyboard = new KeyboardInputAdapter();
  private readonly gamepad: GamepadInputAdapter;
  private hapticsBridge: HapticClutchBridge;
  private readonly onDiscreteStateChange?: (state: DiscreteInputState) => void;

  // Discrete vehicle controls
  private gear: GearPosition = 'D';
  private handbrake = false;
  private signal: TurnSignalState = 'off';
  private clutch = 1;
  private starterLatched = false;
  private seq = 0;

  // Touch steering & pedal state
  private wheelSteer = 0;
  private wheelEngaged = false;
  private touchSteerLeft = false;
  private touchSteerRight = false;
  private buttonSteer = 0;
  private touchThrottle = 0;
  private touchBrake = 0;
  private touchHorn = false;
  private touchGlance: GlanceDirection = 'center';

  // Gyro listener bookkeeping
  private gyroListenerBound: ((e: DeviceOrientationEvent) => void) | null = null;
  private lastGyroEventMs = -Infinity;
  private attachedGyroWindow: Window | null = null;

  constructor(initialVehicleId: VehicleArchetypeId, options?: UnifiedInputHubOptions) {
    this.vehicleId = initialVehicleId;
    this.touchSteeringMode = options?.initialTouchSteeringMode ?? 'wheel';
    this.gyroFilter = new GyroLowPassFilter(options?.gyro);
    this.gamepad = new GamepadInputAdapter(options?.gamepad);
    this.hapticsBridge = options?.hapticsBridge ?? new WebFallbackHapticBridge();
    if (options?.onDiscreteStateChange) {
      this.onDiscreteStateChange = options.onDiscreteStateChange;
    }
    this.resetForVehicle(initialVehicleId, options?.initialHandbrake ?? false);
  }

  getVehicleSpec(): VehicleSpec {
    return PHASE1_VEHICLE_SPECS[this.vehicleId];
  }

  getGyroFilter(): GyroLowPassFilter {
    return this.gyroFilter;
  }

  getKeyboardAdapter(): KeyboardInputAdapter {
    return this.keyboard;
  }

  getGamepadAdapter(): GamepadInputAdapter {
    return this.gamepad;
  }

  setHapticsBridge(bridge: HapticClutchBridge): void {
    this.hapticsBridge = bridge;
    this.emitDiscreteState();
  }

  getHapticsBridge(): HapticClutchBridge {
    return this.hapticsBridge;
  }

  dispatchHaptic(command: HapticClutchCommand): void {
    this.hapticsBridge.dispatch(command);
  }

  async initializeHaptics(): Promise<HapticCapabilityTier> {
    const tier = await this.hapticsBridge.initialize();
    this.emitDiscreteState();
    return tier;
  }

  attachBrowserListeners(target: Window = window): void {
    this.keyboard.attach(
      () => this.getVehicleSpec(),
      {
        onToggleHandbrake: () => this.toggleHandbrake(),
        onToggleSignal: (s) => this.toggleSignal(s),
        onSelectGear: (g) => this.setGear(g),
        onPulseStarter: () => this.pulseIgnitionStarter(),
      },
      target,
    );
    this.attachGyroListener(target);
  }

  detachBrowserListeners(): void {
    this.keyboard.detach();
    this.detachGyroListener();
  }

  /**
   * Requests iOS 13+ DeviceOrientationEvent permission inside a user gesture when required.
   */
  async requestGyroPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      return 'unsupported';
    }
    const maybeIosCtor = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof maybeIosCtor.requestPermission === 'function') {
      try {
        const res = await maybeIosCtor.requestPermission();
        return res === 'granted' ? 'granted' : 'denied';
      } catch {
        return 'denied';
      }
    }
    return 'granted';
  }

  private attachGyroListener(target: Window): void {
    this.detachGyroListener();
    if (typeof target.addEventListener !== 'function') {
      return;
    }
    this.attachedGyroWindow = target;
    this.lastGyroEventMs = -Infinity;
    this.gyroListenerBound = (e: DeviceOrientationEvent) => {
      if (this.touchSteeringMode !== 'gyro') {
        return;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dtSec =
        Number.isFinite(this.lastGyroEventMs) && now > this.lastGyroEventMs
          ? (now - this.lastGyroEventMs) / 1000
          : 1 / 60;
      this.lastGyroEventMs = now;
      const screenAngle =
        typeof target.screen?.orientation?.angle === 'number'
          ? target.screen.orientation.angle
          : 90;
      const rawTiltDeg = extractLandscapeTiltDeg(e.beta, e.gamma, screenAngle);
      this.gyroFilter.update(rawTiltDeg, dtSec);
    };
    target.addEventListener('deviceorientation', this.gyroListenerBound);
  }

  private detachGyroListener(): void {
    if (this.attachedGyroWindow && this.gyroListenerBound) {
      this.attachedGyroWindow.removeEventListener('deviceorientation', this.gyroListenerBound);
    }
    this.attachedGyroWindow = null;
    this.gyroListenerBound = null;
  }

  resetForVehicle(vehicleId: VehicleArchetypeId, recommendedHandbrake: boolean): void {
    this.vehicleId = vehicleId;
    const spec = PHASE1_VEHICLE_SPECS[vehicleId];
    this.handbrake = recommendedHandbrake;
    this.signal = 'off';
    this.starterLatched = false;
    this.wheelSteer = 0;
    this.wheelEngaged = false;
    this.touchSteerLeft = false;
    this.touchSteerRight = false;
    this.buttonSteer = 0;
    this.touchThrottle = 0;
    this.touchBrake = 0;
    this.touchHorn = false;
    this.touchGlance = 'center';
    this.keyboard.reset();
    this.gamepad.reset();

    if (spec.transmission === 'auto') {
      this.gear = 'D';
      this.clutch = 1;
    } else {
      this.gear = 'N';
      this.clutch = 0;
    }
    this.emitDiscreteState();
  }

  setTouchSteeringMode(mode: TouchSteeringMode): void {
    if (this.touchSteeringMode === mode) {
      return;
    }
    this.touchSteeringMode = mode;
    this.wheelSteer = 0;
    this.wheelEngaged = false;
    this.buttonSteer = 0;
    this.touchSteerLeft = false;
    this.touchSteerRight = false;
    if (mode === 'gyro') {
      this.gyroFilter.recalibrate();
    }
    this.emitDiscreteState();
  }

  recalibrateGyro(referenceRawDeg?: number): void {
    this.gyroFilter.recalibrate(referenceRawDeg);
  }

  pushGyroReading(rawTiltDeg: number, dtSec: number, gyroRateDegPerSec?: number): number {
    return this.gyroFilter.update(rawTiltDeg, dtSec, gyroRateDegPerSec);
  }

  getWheelSteer(): number {
    return this.wheelSteer;
  }

  setWheelSteer(normalizedSteer: number, engaged = true): void {
    this.wheelSteer = clamp(normalizedSteer, -1, 1);
    this.wheelEngaged = engaged;
  }

  releaseWheel(): void {
    this.wheelEngaged = false;
  }

  setSteerButton(direction: 'left' | 'right', pressed: boolean): void {
    if (direction === 'left') this.touchSteerLeft = pressed;
    else this.touchSteerRight = pressed;
  }

  setTouchThrottle(value: number): void {
    this.touchThrottle = clamp01(value);
  }

  setTouchBrake(value: number): void {
    this.touchBrake = clamp01(value);
  }

  setTouchClutch(engagement: number): void {
    const spec = this.getVehicleSpec();
    if (spec.transmission === 'auto') {
      this.clutch = 1;
      return;
    }
    const next = clamp01(engagement);
    if (Math.abs(next - this.clutch) > 1e-4) {
      this.clutch = next;
      this.emitDiscreteState();
    }
  }

  setGear(gear: GearPosition): void {
    const spec = this.getVehicleSpec();
    const allowed = spec.transmission === 'auto' ? AUTO_GEAR_ORDER : MANUAL_GEAR_ORDER;
    if (!allowed.includes(gear) || this.gear === gear) {
      return;
    }
    this.gear = gear;
    this.emitDiscreteState();
  }

  shiftGear(delta: 1 | -1): void {
    const spec = this.getVehicleSpec();
    const order = spec.transmission === 'auto' ? AUTO_GEAR_ORDER : MANUAL_GEAR_ORDER;
    const idx = order.indexOf(this.gear);
    const nextIdx = clamp(idx + delta, 0, order.length - 1);
    const nextGear = order[nextIdx];
    if (nextGear && nextGear !== this.gear) {
      this.gear = nextGear;
      this.emitDiscreteState();
    }
  }

  setHandbrake(engaged: boolean): void {
    if (this.handbrake === engaged) {
      return;
    }
    this.handbrake = engaged;
    this.emitDiscreteState();
  }

  toggleHandbrake(): void {
    this.setHandbrake(!this.handbrake);
  }

  setSignal(signal: TurnSignalState): void {
    if (this.signal === signal) {
      return;
    }
    this.signal = signal;
    this.emitDiscreteState();
  }

  toggleSignal(target: Exclude<TurnSignalState, 'off'>): void {
    this.setSignal(this.signal === target ? 'off' : target);
  }

  setHorn(pressed: boolean): void {
    this.touchHorn = pressed;
  }

  setTouchGlance(direction: GlanceDirection): void {
    this.touchGlance = direction;
  }

  /**
   * Latches a one-shot ignition starter pulse so it is guaranteed to be delivered
   * in the next sampled ControlFrame.
   */
  pulseIgnitionStarter(): void {
    this.starterLatched = true;
  }

  getDiscreteState(): DiscreteInputState {
    return {
      vehicleId: this.vehicleId,
      gear: this.gear,
      handbrake: this.handbrake,
      signal: this.signal,
      touchSteeringMode: this.touchSteeringMode,
      clutch: this.clutch,
      hapticTier: this.hapticsBridge.tier,
    };
  }

  private emitDiscreteState(): void {
    this.onDiscreteStateChange?.(this.getDiscreteState());
  }

  /**
   * Produces the next unified `ControlFrame` merging Touch HUD, Gyroscope, Keyboard, and Gamepad.
   * Accepts an optional `gamepadSnapshot` override for deterministic unit tests.
   */
  sample(
    dtSec: number,
    nowMs: number,
    gamepadSnapshot?: GamepadSnapshot | null,
  ): ControlFrame {
    const safeDt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.05);
    const spec = this.getVehicleSpec();

    // 1. Sample keyboard & gamepad adapters
    const kb = this.keyboard.sample(safeDt);
    const padSnap =
      gamepadSnapshot !== undefined ? gamepadSnapshot : this.gamepad.readBrowserGamepad();
    const gp = this.gamepad.sample(padSnap, {
      onToggleHandbrake: () => this.toggleHandbrake(),
      onToggleSignal: (s) => this.toggleSignal(s),
      onShiftGear: (d) => this.shiftGear(d),
      onPulseStarter: () => this.pulseIgnitionStarter(),
    });

    // 2. Step touch steering smooth spring recentering / button integration
    if (!this.wheelEngaged && Math.abs(this.wheelSteer) > 0) {
      const springStep = Math.max(
        Math.abs(this.wheelSteer) * (1 - Math.exp(-safeDt * 7.2)),
        safeDt * 0.6,
      );
      if (Math.abs(this.wheelSteer) <= springStep) {
        this.wheelSteer = 0;
      } else {
        this.wheelSteer -= Math.sign(this.wheelSteer) * springStep;
      }
    }

    const btnDir = (this.touchSteerRight ? 1 : 0) - (this.touchSteerLeft ? 1 : 0);
    if (btnDir !== 0) {
      this.buttonSteer = clamp(this.buttonSteer + btnDir * safeDt * 2.3, -1, 1);
    } else {
      const returnStep = safeDt * 3.1;
      if (Math.abs(this.buttonSteer) <= returnStep) {
        this.buttonSteer = 0;
      } else {
        this.buttonSteer -= Math.sign(this.buttonSteer) * returnStep;
      }
    }

    // 3. Arbitrate steering & source cleanly (active touch > active gamepad > keyboard > selected touch mode)
    let steer = 0;
    let source: SteeringInputMode = this.touchSteeringMode;

    const touchWheelActive = this.touchSteeringMode === 'wheel' && (this.wheelEngaged || Math.abs(this.wheelSteer) > 1e-4);
    const touchButtonsActive =
      this.touchSteeringMode === 'buttons' && (btnDir !== 0 || Math.abs(this.buttonSteer) > 1e-4);

    if (touchWheelActive) {
      steer = this.wheelSteer;
      source = 'wheel';
    } else if (touchButtonsActive) {
      steer = this.buttonSteer;
      source = 'buttons';
    } else if (gp.active && Math.abs(gp.steer) > 1e-3) {
      steer = gp.steer;
      source = 'gamepad';
    } else if (kb.steerActive) {
      steer = kb.steer;
      source = 'keyboard';
    } else if (this.touchSteeringMode === 'gyro') {
      steer = this.gyroFilter.getNormalizedSteer();
      source = 'gyro';
    } else if (gp.active) {
      steer = gp.steer;
      source = 'gamepad';
    } else if (kb.active) {
      steer = kb.steer;
      source = 'keyboard';
    }

    // 4. Merge progressive throttle & brake (max across touch, keyboard, gamepad)
    const throttle = clamp01(Math.max(this.touchThrottle, kb.throttle, gp.throttle));
    const brake = clamp01(Math.max(this.touchBrake, kb.brake, gp.brake));

    // 5. Merge manual clutch (auto vehicles locked to 1)
    if (spec.transmission === 'auto') {
      this.clutch = 1;
    } else {
      if (gp.clutchOverride !== null) {
        this.clutch = gp.clutchOverride;
      } else if (kb.clutchDelta !== 0) {
        this.clutch = clamp01(this.clutch + kb.clutchDelta);
      }
    }

    // 6. Merge blind-spot glance (touch button/swipe > keyboard Q/E > gamepad right stick)
    let glance: GlanceDirection = 'center';
    if (this.touchGlance !== 'center') {
      glance = this.touchGlance;
    } else if (kb.glance !== 'center') {
      glance = kb.glance;
    } else if (gp.glance !== 'center') {
      glance = gp.glance;
    }

    const horn = this.touchHorn || kb.horn || gp.horn;

    // 7. Consume latched one-shot starter pulse
    const starterPulse = this.starterLatched;
    this.starterLatched = false;

    this.seq += 1;
    return {
      timestampMs: nowMs,
      seq: this.seq,
      steer: clamp(steer, -1, 1),
      throttle,
      brake,
      clutch: this.clutch,
      handbrake: this.handbrake,
      gear: this.gear,
      signal: this.signal,
      horn,
      glance,
      ...(starterPulse ? { ignitionStarter: true } : {}),
      source,
    };
  }

  dispose(): void {
    this.detachBrowserListeners();
    this.hapticsBridge.dispose();
  }
}
