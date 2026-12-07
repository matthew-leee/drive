import { PHASE1_VEHICLE_SPECS } from '@hk-drive/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  ProceduralAudioEngine,
  TURN_SIGNAL_EDGE_INTERVAL_MS,
  computeAudioSynthParams,
  type AudioContextLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from '../index.js';

function createMockParam(initial = 0): AudioParamLike {
  return {
    value: initial,
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
}

function createMockAudioContext() {
  const createdOscillators: OscillatorNodeLike[] = [];
  const createdGains: GainNodeLike[] = [];
  let state: AudioContextState = 'suspended';

  const ctx: AudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 1.0,
    destination: {
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
    createGain: vi.fn(() => {
      const node: GainNodeLike = {
        gain: createMockParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      createdGains.push(node);
      return node;
    }),
    createOscillator: vi.fn(() => {
      const node: OscillatorNodeLike = {
        type: 'sine',
        frequency: createMockParam(440),
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      createdOscillators.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => {
      const node: BiquadFilterNodeLike = {
        type: 'lowpass',
        frequency: createMockParam(350),
        Q: createMockParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      return node;
    }),
    resume: vi.fn(async () => {
      state = 'running';
    }),
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  };

  return { ctx, createdOscillators, createdGains };
}

describe('DRV-006: Procedural Web Audio Synth Parameters', () => {
  it('scales engine fundamental/harmonics smoothly with RPM and gives cab-over vans deeper voicing', () => {
    const idleCar = computeAudioSynthParams({
      timestampMs: 0,
      vehicleSpec: PHASE1_VEHICLE_SPECS.hatchback_1a,
      engineRpm: 750,
      throttle: 0,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 0,
      signal: 'off',
      horn: false,
    });
    const revCar = computeAudioSynthParams({
      timestampMs: 100,
      vehicleSpec: PHASE1_VEHICLE_SPECS.hatchback_1a,
      engineRpm: 3200,
      throttle: 0.7,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 42,
      signal: 'off',
      horn: false,
    });
    const idleVan = computeAudioSynthParams({
      timestampMs: 0,
      vehicleSpec: PHASE1_VEHICLE_SPECS.van_2,
      engineRpm: 750,
      throttle: 0,
      clutchEngagement: 0,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 0,
      signal: 'off',
      horn: true,
    });

    expect(revCar.engineFundamentalHz).toBeGreaterThan(idleCar.engineFundamentalHz * 3);
    expect(revCar.engineHarmonicHz).toBeCloseTo(revCar.engineFundamentalHz * 2, 5);
    expect(revCar.engineFilterCutoffHz).toBeGreaterThan(idleCar.engineFilterCutoffHz);
    expect(revCar.engineGain).toBeGreaterThan(idleCar.engineGain);
    expect(idleVan.engineFundamentalHz).toBeLessThan(idleCar.engineFundamentalHz);
    expect(idleVan.hornFrequenciesHz[0]).toBeLessThan(idleCar.hornFrequenciesHz[0]);
    expect(idleVan.hornGain).toBeGreaterThan(0);
  });

  it('activates low-frequency clutch lugging rumble for manual bite/low-RPM and stays silent on auto or stall', () => {
    const manualBite = computeAudioSynthParams({
      timestampMs: 100,
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 620, // Below 800 idle, near 480 stallRpm
      throttle: 0.1,
      clutchEngagement: 0.45,
      clutchBiteIntensity: 0.72,
      stalled: false,
      speedKph: 2,
      signal: 'off',
      horn: false,
    });
    expect(manualBite.luggingIntensity).toBeGreaterThan(0.6);
    expect(manualBite.luggingGain).toBeGreaterThan(0.15);
    expect(manualBite.luggingRumbleHz).toBeGreaterThanOrEqual(24);
    expect(manualBite.luggingRumbleHz).toBeLessThanOrEqual(58);

    // Automatic transmission never produces manual clutch lugging
    const autoParams = computeAudioSynthParams({
      timestampMs: 100,
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1a,
      engineRpm: 750,
      throttle: 0,
      clutchEngagement: 1,
      clutchBiteIntensity: 0.8,
      stalled: false,
      speedKph: 0,
      signal: 'off',
      horn: false,
    });
    expect(autoParams.luggingIntensity).toBe(0);
    expect(autoParams.luggingGain).toBe(0);

    // Stalled engine zeroes both engine and lugging gain
    const stalledParams = computeAudioSynthParams({
      timestampMs: 200,
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 0,
      throttle: 0,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      stalled: true,
      speedKph: 0,
      signal: 'off',
      horn: false,
    });
    expect(stalledParams.engineGain).toBe(0);
    expect(stalledParams.luggingGain).toBe(0);
  });
});

describe('DRV-006: ProceduralAudioEngine Lifecycle & Procedural Cues', () => {
  it('degrades gracefully when AudioContext is unavailable', async () => {
    const engine = new ProceduralAudioEngine({ createContext: () => null });
    expect(await engine.unlock()).toBe(false);
    const params = engine.update({
      timestampMs: 100,
      vehicleSpec: PHASE1_VEHICLE_SPECS.hatchback_1a,
      engineRpm: 900,
      throttle: 0.2,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 10,
      signal: 'left',
      horn: false,
    });
    expect(params.engineGain).toBeGreaterThan(0);
    expect(engine.getState().unlocked).toBe(false);
    expect(() => engine.dispose()).not.toThrow();
  });

  it('unlocks cleanly, reuses persistent nodes at 60 Hz, and triggers stall, starter & 1.6 Hz relay cues', async () => {
    const { ctx, createdOscillators } = createMockAudioContext();
    const engine = new ProceduralAudioEngine({ createContext: () => ctx });

    expect(await engine.unlock()).toBe(true);
    expect(engine.getState().unlocked).toBe(true);
    const persistentOscCount = createdOscillators.length;
    expect(persistentOscCount).toBe(6); // 2 engine + 1 lug + 1 tremor LFO + 2 horn

    // Steady 60 Hz updates with signal off & not stalled must allocate ZERO new oscillators
    for (let i = 0; i < 10; i += 1) {
      engine.update({
        timestampMs: i * 16,
        vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
        engineRpm: 800 + i * 50,
        throttle: 0.2,
        clutchEngagement: 0.45,
        clutchBiteIntensity: 0.5,
        stalled: false,
        speedKph: 5,
        signal: 'off',
        horn: false,
      });
    }
    expect(createdOscillators.length).toBe(persistentOscCount);

    // Transition to stalled triggers 1 one-shot stall sputter oscillator
    engine.update({
      timestampMs: 300,
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 0,
      throttle: 0,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      stalled: true,
      speedKph: 0,
      signal: 'off',
      horn: false,
    });
    expect(createdOscillators.length).toBe(persistentOscCount + 1);

    // Starter crank cue allocates 1 one-shot starter oscillator
    engine.triggerStarterCrank();
    expect(createdOscillators.length).toBe(persistentOscCount + 2);

    // Turn signal active clicks once per TURN_SIGNAL_EDGE_INTERVAL_MS (312.5 ms)
    const beforeSignalOscs = createdOscillators.length;
    engine.update({
      timestampMs: 1000,
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 800,
      throttle: 0,
      clutchEngagement: 0,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 0,
      signal: 'left',
      horn: false,
    });
    engine.update({
      timestampMs: 1100, // same 312.5 ms bucket -> no click
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 800,
      throttle: 0,
      clutchEngagement: 0,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 0,
      signal: 'left',
      horn: false,
    });
    engine.update({
      timestampMs: 1000 + TURN_SIGNAL_EDGE_INTERVAL_MS + 10, // next bucket -> clack
      vehicleSpec: PHASE1_VEHICLE_SPECS.sedan_1,
      engineRpm: 800,
      throttle: 0,
      clutchEngagement: 0,
      clutchBiteIntensity: 0,
      stalled: false,
      speedKph: 0,
      signal: 'left',
      horn: false,
    });
    expect(createdOscillators.length).toBe(beforeSignalOscs + 2);

    // Mute/volume + dispose cleanly closes context
    engine.setMuted(true);
    expect(engine.getState().muted).toBe(true);
    engine.setMasterVolume(0.4);
    expect(engine.getState().masterVolume).toBeCloseTo(0.4, 5);
    engine.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });
});
