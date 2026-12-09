import {
  PHASE1_VEHICLE_SPECS,
  type GearPosition,
  type HapticClutchCommand,
} from '@hk-drive/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  CumulativeWheelTracker,
  DEFAULT_GYRO_CUTOFF_HZ,
  GyroLowPassFilter,
  UnifiedInputHub,
  WHEEL_CENTER_DEADZONE_PX,
  WHEEL_MAX_LOCK_DEG,
  WebFallbackHapticBridge,
  extractLandscapeTiltDeg,
  wrapToPi,
  type GamepadSnapshot,
} from '../index.js';

function makePad(overrides?: {
  axes?: number[];
  buttons?: Record<number, { pressed: boolean; value: number }>;
}): GamepadSnapshot {
  const buttons = Array.from({ length: 16 }, (_, idx) => overrides?.buttons?.[idx] ?? {
    pressed: false,
    value: 0,
  });
  return {
    connected: true,
    axes: overrides?.axes ?? [0, 0, 0, 0],
    buttons,
  };
}

describe('DRV-006: GyroLowPassFilter (4 Hz Haptic Vibration Rejection)', () => {
  it('heavily attenuates 30 Hz haptic motor vibration while preserving low-frequency steering', () => {
    const filter = new GyroLowPassFilter({ cutoffHz: DEFAULT_GYRO_CUTOFF_HZ, deadzoneDeg: 0 });
    expect(filter.getCutoffHz()).toBe(4.0);

    // Feed 30 Hz ±10 deg motor vibration noise at 60 Hz sampling
    const dt = 1 / 60;
    let maxNoiseDeg = 0;
    filter.recalibrate(0);
    for (let i = 0; i < 180; i += 1) {
      const t = i * dt;
      const noiseDeg = 10 * Math.sin(2 * Math.PI * 30 * t);
      filter.update(noiseDeg, dt);
      if (i > 60) {
        maxNoiseDeg = Math.max(maxNoiseDeg, Math.abs(filter.getState().filteredDeg));
      }
    }
    // 4 Hz RC filter attenuates 30 Hz jitter dramatically (< 25% of input amplitude)
    expect(maxNoiseDeg).toBeLessThan(2.5);

    // Steady 19 deg right tilt converges cleanly to ~+0.5 normalized steer
    filter.recalibrate(0);
    for (let i = 0; i < 60; i += 1) {
      filter.update(19, dt);
    }
    expect(filter.getNormalizedSteer()).toBeCloseTo(0.5, 1);
  });

  it('recalibrates zero-point and compensates landscape screen orientation cleanly', () => {
    const filter = new GyroLowPassFilter({ maxTiltDeg: 40, deadzoneDeg: 2 });
    filter.update(12, 1 / 60);
    filter.recalibrate(); // 12 deg becomes neutral 0
    expect(filter.getNormalizedSteer()).toBe(0);

    for (let i = 0; i < 90; i += 1) {
      filter.update(32, 1 / 60); // +20 deg relative to zeroOffset
    }
    expect(filter.getNormalizedSteer()).toBeGreaterThan(0.42);
    expect(filter.getNormalizedSteer()).toBeLessThan(0.52);

    // Orientation mapping: landscape 90° uses +beta, 270° uses -beta, portrait 0° uses +gamma
    expect(extractLandscapeTiltDeg(18, -5, 90)).toBe(18);
    expect(extractLandscapeTiltDeg(18, -5, 270)).toBe(-18);
    expect(extractLandscapeTiltDeg(18, -5, 0)).toBe(-5);
  });
});

describe('DRV-006: UnifiedInputHub Multi-Source Normalization & Latching', () => {
  it('normalizes touch wheel, touch buttons, gyro, pedals, clutch slider & auto-hides clutch on 1A', () => {
    const discreteEvents: number[] = [];
    const hub = new UnifiedInputHub('hatchback_1a', {
      onDiscreteStateChange: () => discreteEvents.push(1),
    });

    // Auto 1A forces clutch=1 even if touch clutch slider is pushed
    hub.setTouchClutch(0.35);
    hub.setWheelSteer(0.65, true);
    hub.setTouchThrottle(0.5);
    hub.setTouchGlance('left');
    hub.setHorn(true);

    const f1 = hub.sample(1 / 60, 100);
    expect(f1.source).toBe('wheel');
    expect(f1.steer).toBeCloseTo(0.65, 5);
    expect(f1.throttle).toBeCloseTo(0.5, 5);
    expect(f1.clutch).toBe(1);
    expect(f1.glance).toBe('left');
    expect(f1.horn).toBe(true);
    expect(f1.seq).toBe(1);

    // Releasing wheel springs back toward 0
    hub.releaseWheel();
    let fSpring = f1;
    for (let i = 0; i < 30; i += 1) {
      fSpring = hub.sample(1 / 60, 116 + i * 16);
    }
    expect(fSpring.steer).toBe(0);

    // Switch to manual sedan_1 -> clutch slider works progressively in [0, 1]
    const beforeDiscreteCount = discreteEvents.length;
    hub.resetForVehicle('sedan_1', true);
    expect(hub.getDiscreteState().gear).toBe('N');
    expect(hub.getDiscreteState().handbrake).toBe(true);
    expect(hub.getDiscreteState().clutch).toBe(0);
    expect(discreteEvents.length).toBeGreaterThan(beforeDiscreteCount);

    hub.setGear('1');
    hub.setTouchClutch(0.45);
    hub.setTouchSteeringMode('buttons');
    hub.setSteerButton('left', true);

    const stableCount = discreteEvents.length;
    let fBtn = hub.sample(1 / 60, 1000);
    for (let i = 0; i < 20; i += 1) {
      fBtn = hub.sample(1 / 60, 1016 + i * 16);
    }
    expect(fBtn.source).toBe('buttons');
    expect(fBtn.steer).toBeLessThan(-0.5);
    expect(fBtn.clutch).toBeCloseTo(0.45, 5);
    expect(fBtn.gear).toBe('1');
    // Sampling at 60 Hz must NEVER fire discrete UI state change events!
    expect(discreteEvents.length).toBe(stableCount);
  });

  it('normalizes desktop keyboard and Gamepad API inputs and latches one-shot ignitionStarter pulses', () => {
    const hub = new UnifiedInputHub('sedan_1');
    const kb = hub.getKeyboardAdapter();
    const spec = PHASE1_VEHICLE_SPECS.sedan_1;

    // Keyboard gear selection, signal, handbrake & starter pulse
    const callbacks = {
      onToggleHandbrake: () => hub.toggleHandbrake(),
      onToggleSignal: (s: 'left' | 'right' | 'hazard') => hub.toggleSignal(s),
      onSelectGear: (g: GearPosition) => hub.setGear(g),
      onPulseStarter: () => hub.pulseIgnitionStarter(),
    };
    kb.handleKeyDown('Digit1', spec, callbacks);
    kb.handleKeyDown('KeyZ', spec, callbacks);
    kb.handleKeyDown('KeyI', spec, callbacks);
    kb.handleKeyDown('KeyD', spec, callbacks);
    kb.handleKeyDown('KeyW', spec, callbacks);

    const f1 = hub.sample(0.05, 100, null);
    expect(f1.source).toBe('keyboard');
    expect(f1.gear).toBe('1');
    expect(f1.signal).toBe('left');
    expect(f1.throttle).toBe(1);
    expect(f1.steer).toBeGreaterThan(0);
    expect(f1.ignitionStarter).toBe(true);

    // One-shot starter pulse is cleared after consumption
    const f2 = hub.sample(0.05, 150, null);
    expect(f2.ignitionStarter).toBeUndefined();

    // Release keyboard keys and drive with Gamepad API snapshot
    kb.reset();
    const pad = makePad({
      axes: [-0.8, 0, 0.9, 0], // Steer left, glance right
      buttons: {
        0: { pressed: true, value: 1 }, // A -> toggle handbrake
        4: { pressed: true, value: 0.6 }, // LB -> clutch = 1 - 0.6 = 0.4
        7: { pressed: true, value: 0.75 }, // RT -> throttle 0.75
        15: { pressed: true, value: 1 }, // D-pad right -> right signal
      },
    });
    const fPad = hub.sample(1 / 60, 200, pad);
    expect(fPad.source).toBe('gamepad');
    expect(fPad.steer).toBeLessThan(-0.6);
    expect(fPad.throttle).toBeCloseTo(0.75, 5);
    expect(fPad.clutch).toBeCloseTo(0.4, 5);
    expect(fPad.glance).toBe('right');
    expect(fPad.handbrake).toBe(true);
    expect(fPad.signal).toBe('right');

    // Releasing LB (button 4) cleanly re-engages the manual clutch to 1.0 instead of leaving it stuck
    const padReleased = makePad({
      axes: [0, 0, 0, 0],
      buttons: {
        4: { pressed: false, value: 0 },
      },
    });
    const fPadReleased = hub.sample(1 / 60, 216, padReleased);
    expect(fPadReleased.clutch).toBe(1);
  });

  it('provides WebFallbackHapticBridge with rate limiting, immediate stall bypass & iOS Safari fallback', async () => {
    // 1. iOS Safari / desktop without navigator.vibrate -> audio_visual_only
    const noVibBridge = new WebFallbackHapticBridge({});
    expect(await noVibBridge.initialize()).toBe('audio_visual_only');
    expect(() =>
      noVibBridge.dispatch({
        mode: 'bite_continuous',
        intensity: 0.6,
        sharpness: 0.5,
        frequencyHz: 45,
        timestampMs: 100,
      }),
    ).not.toThrow();

    // 2. Android Chrome with navigator.vibrate -> web_vibration with 45 ms continuous guard
    const vibrateMock = vi.fn(() => true);
    const webBridge = new WebFallbackHapticBridge({ vibrate: vibrateMock });
    expect(await webBridge.initialize()).toBe('web_vibration');

    const cmd = (t: number, mode: HapticClutchCommand['mode'] = 'bite_continuous'): HapticClutchCommand => ({
      mode,
      intensity: 0.5,
      sharpness: 0.5,
      frequencyHz: 45,
      timestampMs: t,
    });

    webBridge.dispatch(cmd(100));
    webBridge.dispatch(cmd(116)); // throttled (< 45 ms)
    webBridge.dispatch(cmd(150)); // accepted (>= 45 ms)
    expect(vibrateMock).toHaveBeenCalledTimes(2);

    // stall_shudder & off bypass continuous throttle immediately
    webBridge.dispatch(cmd(160, 'stall_shudder'));
    webBridge.dispatch(cmd(420, 'off'));
    expect(vibrateMock).toHaveBeenCalledTimes(4);
    expect(vibrateMock).toHaveBeenLastCalledWith(0);

    // DRV-012 P1-2: sim-clock rewind (worker reset / Micro-Drill Retry) resets throttle cleanly
    webBridge.dispatch(cmd(120_000));
    expect(vibrateMock).toHaveBeenCalledTimes(5);
    webBridge.dispatch(cmd(16));
    expect(vibrateMock).toHaveBeenCalledTimes(6);
    webBridge.dispatch(cmd(32)); // still throttled (< 45 ms)
    expect(vibrateMock).toHaveBeenCalledTimes(6);
    webBridge.dispatch(cmd(65)); // accepted (>= 45 ms)
    expect(vibrateMock).toHaveBeenCalledTimes(7);
  });

  it('DRV-041: CumulativeWheelTracker accumulates ±540° across 6 oclock seam with <5°/step monotonicity and 14px center deadzone', () => {
    expect(WHEEL_MAX_LOCK_DEG).toBe(540);
    expect(WHEEL_CENTER_DEADZONE_PX).toBe(14);
    expect(wrapToPi(Math.PI + 0.1)).toBeCloseTo(-Math.PI + 0.1, 6);
    expect(wrapToPi(-Math.PI - 0.1)).toBeCloseTo(Math.PI - 0.1, 6);

    const tracker = new CumulativeWheelTracker();
    const cx = 100;
    const cy = 100;
    const radius = 48;

    // 1. Touch inside 14px deadzone produces zero jump
    const dzStart = tracker.beginDrag(1, cx + 4, cy - 3, cx, cy, 0);
    expect(dzStart.inDeadzone).toBe(true);
    expect(dzStart.wheelDeg).toBe(0);
    const dzMove = tracker.moveDrag(1, cx - 5, cy + 5);
    expect(dzMove?.inDeadzone).toBe(true);
    expect(dzMove?.wheelDeg).toBe(0);

    // Exiting deadzone anchors cleanly with zero snap
    const exitDz = tracker.moveDrag(1, cx, cy - radius); // 12 o'clock (0°)
    expect(exitDz?.inDeadzone).toBe(false);
    expect(exitDz?.wheelDeg).toBe(0);

    // 2. Drag continuously clockwise for 1.6 full turns (576°) in 3° increments, crossing 6 o'clock twice!
    let prevDeg = 0;
    let maxStepDeg = 0;
    for (let deg = 3; deg <= 576; deg += 3) {
      const rad = (deg * Math.PI) / 180;
      const x = cx + Math.sin(rad) * radius;
      const y = cy - Math.cos(rad) * radius;
      const update = tracker.moveDrag(1, x, y);
      expect(update).not.toBeNull();
      const curDeg = update!.wheelDeg;
      // Strictly monotonic non-decreasing (clamps smoothly at +540°)
      expect(curDeg).toBeGreaterThanOrEqual(prevDeg - 1e-6);
      maxStepDeg = Math.max(maxStepDeg, Math.abs(curDeg - prevDeg));
      prevDeg = curDeg;
    }
    expect(maxStepDeg).toBeLessThan(5);
    expect(tracker.getWheelDeg()).toBeCloseTo(540, 3);
    expect(tracker.getNormalizedSteer()).toBeCloseTo(1, 5);

    // 3. Reverse counter-clockwise across 6 o'clock seam all the way to -540° (3 full turns = 1080°)
    for (let deg = 573; deg >= -540; deg -= 3) {
      const rad = (deg * Math.PI) / 180;
      const x = cx + Math.sin(rad) * radius;
      const y = cy - Math.cos(rad) * radius;
      const update = tracker.moveDrag(1, x, y);
      expect(update).not.toBeNull();
      const curDeg = update!.wheelDeg;
      expect(curDeg).toBeLessThanOrEqual(prevDeg + 1e-6);
      expect(Math.abs(curDeg - prevDeg)).toBeLessThan(5);
      prevDeg = curDeg;
    }
    expect(tracker.getWheelDeg()).toBeCloseTo(-540, 3);
    expect(tracker.getNormalizedSteer()).toBeCloseTo(-1, 5);

    // 4. Re-grabbing mid-return preserves current normalized steer with zero snap
    tracker.endDrag(1);
    const regrab = tracker.beginDrag(2, cx + radius, cy, cx, cy, -0.5);
    expect(regrab.wheelDeg).toBeCloseTo(-270, 3);
    expect(regrab.normalizedSteer).toBeCloseTo(-0.5, 5);
  });
});
