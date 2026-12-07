import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HapticClutchCommand } from '@hk-drive/contracts';
import type { HkDriveHapticsPlugin } from '../haptics/definitions.js';
import { CapacitorHapticClutchBridge } from '../haptics/bridge.js';
import { HkDriveHapticsWeb } from '../haptics/web.js';
import { ThermalSoakLogger } from '../perf/thermalSoakLogger.js';
import type { ThermalSoakSample } from '../perf/thermalSoakLogger.js';
import type { HapticCapabilityTier } from '../haptics/definitions.js';

function biteCommand(timestampMs: number, intensity = 0.5): HapticClutchCommand {
  return {
    mode: 'bite_continuous',
    intensity,
    sharpness: 0.5,
    frequencyHz: 40,
    timestampMs,
  };
}

function transientCommand(
  mode: 'stall_shudder' | 'kerb_impact' | 'off',
  timestampMs: number,
): HapticClutchCommand {
  return {
    mode,
    intensity: mode === 'off' ? 0 : 0.9,
    sharpness: mode === 'off' ? 0 : 0.9,
    frequencyHz: 0,
    ...(mode !== 'off' ? { durationMs: 250 } : {}),
    timestampMs,
  };
}

function makeSoakSample(
  timestampMs: number,
  overrides: Partial<ThermalSoakSample> = {},
): ThermalSoakSample {
  return {
    timestampMs,
    fps: 60,
    avgFrameMs: 16.6,
    rollingP95FrameMs: 18,
    gpuTier: 'high',
    mirrorCadence: 'every_frame',
    thermalThrottled: false,
    recommendedMaxDpr: 2,
    hapticTier: 'web_vibration' as HapticCapabilityTier,
    ...overrides,
  };
}

function createMockPlugin(): HkDriveHapticsPlugin & {
  readonly applyCommandMock: ReturnType<typeof vi.fn<(command: HapticClutchCommand) => Promise<void>>>;
  readonly stopMock: ReturnType<typeof vi.fn<() => Promise<void>>>;
  readonly getCapabilitiesMock: ReturnType<typeof vi.fn<() => Promise<never>>>;
  callCount: number;
} {
  let callCount = 0;
  const applyCommandMock = vi.fn(async (_command: HapticClutchCommand): Promise<void> => {
    callCount += 1;
  });
  const stopMock = vi.fn(async (): Promise<void> => {});
  const getCapabilitiesMock = vi.fn(async (): Promise<never> => {
    throw new Error('not implemented');
  });
  return {
    applyCommandMock,
    stopMock,
    getCapabilitiesMock,
    get callCount() {
      return callCount;
    },
    getCapabilities: (): Promise<{ tier: HapticCapabilityTier; supported: boolean; hasAmplitudeControl: boolean; platform: 'web' }> =>
      Promise.resolve({ tier: 'web_vibration', supported: true, hasAmplitudeControl: false, platform: 'web' }),
    applyCommand: applyCommandMock,
    stop: stopMock,
  };
}

function setNavigatorVibrate(mock: ((pattern: number | number[]) => boolean) | null): void {
  if (mock === null) {
    Object.defineProperty(globalThis, 'navigator', {
      value: undefined,
      configurable: true,
    });
    return;
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: { vibrate: mock },
    configurable: true,
  });
}

describe('HkDriveHapticsWeb fallback', () => {
  afterEach(() => {
    setNavigatorVibrate(null);
    vi.restoreAllMocks();
  });

  it('returns audio_visual_only when navigator.vibrate is missing (iOS Safari)', async () => {
    setNavigatorVibrate(null);
    const plugin = new HkDriveHapticsWeb();
    const caps = await plugin.getCapabilities();
    expect(caps.tier).toBe('audio_visual_only');
    expect(caps.supported).toBe(false);
    expect(caps.hasAmplitudeControl).toBe(false);
    expect(caps.platform).toBe('web');
    await expect(plugin.applyCommand(biteCommand(0, 1))).resolves.toBeUndefined();
    await expect(plugin.stop()).resolves.toBeUndefined();
  });

  it('returns web_vibration when navigator.vibrate exists (Android WebView)', async () => {
    const vibrateMock = vi.fn((_pattern: number | number[]) => true);
    setNavigatorVibrate(vibrateMock);
    const plugin = new HkDriveHapticsWeb();
    const caps = await plugin.getCapabilities();
    expect(caps.tier).toBe('web_vibration');
    expect(caps.supported).toBe(true);
    expect(caps.hasAmplitudeControl).toBe(false);
    expect(caps.platform).toBe('web');
  });

  it('maps stall_shudder, kerb_impact, off, and bite_continuous to vibrate patterns', async () => {
    const vibrateMock = vi.fn((_pattern: number | number[]) => true);
    setNavigatorVibrate(vibrateMock);
    const plugin = new HkDriveHapticsWeb();

    await plugin.applyCommand(transientCommand('stall_shudder', 0));
    expect(vibrateMock).toHaveBeenLastCalledWith([55, 30, 65, 30, 70]);

    await plugin.applyCommand(transientCommand('kerb_impact', 10));
    expect(vibrateMock).toHaveBeenLastCalledWith(45);

    await plugin.applyCommand(transientCommand('off', 20));
    expect(vibrateMock).toHaveBeenLastCalledWith(0);

    vibrateMock.mockClear();
    await plugin.applyCommand(biteCommand(30, 0.01));
    expect(vibrateMock).not.toHaveBeenCalled();

    await plugin.applyCommand(biteCommand(40, 1));
    expect(vibrateMock).toHaveBeenCalledWith(36);

    await plugin.applyCommand(biteCommand(50, 0.5));
    expect(vibrateMock).toHaveBeenLastCalledWith(23);

    await plugin.stop();
    expect(vibrateMock).toHaveBeenLastCalledWith(0);
  });
});

describe('CapacitorHapticClutchBridge rate limiting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throttles bite_continuous to >=50ms spacing (<=20 Hz) and bypasses stall_shudder/kerb_impact/off', () => {
    const plugin = createMockPlugin();
    const bridge = new CapacitorHapticClutchBridge(plugin);

    bridge.dispatch(biteCommand(0, 0.5));
    bridge.dispatch(biteCommand(10, 0.6));
    bridge.dispatch(biteCommand(49, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(1);

    bridge.dispatch(biteCommand(50, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(2);

    // Transients bypass throttle immediately even within 50ms window.
    bridge.dispatch(transientCommand('stall_shudder', 51));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(3);
    bridge.dispatch(transientCommand('kerb_impact', 52));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(4);
    bridge.dispatch(transientCommand('off', 53));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(5);

    // Subsequent continuous still measured from last continuous dispatch (50).
    bridge.dispatch(biteCommand(80, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(5);
    bridge.dispatch(biteCommand(100, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(6);
    expect(bridge.rpcCount).toBe(6);
    expect(bridge.lastCommand?.mode).toBe('bite_continuous');
  });

  it('tracks tier, last command, rpc count, and swallows plugin rejections', async () => {
    const plugin = createMockPlugin();
    plugin.applyCommandMock.mockRejectedValueOnce(new Error('native down'));
    const bridge = new CapacitorHapticClutchBridge(plugin);

    const caps = await bridge.initialize();
    expect(caps.tier).toBe('web_vibration');
    expect(bridge.tier).toBe('web_vibration');

    bridge.dispatch(biteCommand(0, 0.5));
    expect(bridge.rpcCount).toBe(1);
    // Allow async rejection handler to run.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(bridge.swallowedErrorCount).toBeGreaterThanOrEqual(1);
    expect(bridge.lastDispatchedCommand?.mode).toBe('bite_continuous');
  });

  it('dispose stops dispatching and is idempotent', () => {
    const plugin = createMockPlugin();
    const bridge = new CapacitorHapticClutchBridge(plugin);

    bridge.dispatch(biteCommand(0, 0.5));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(1);
    bridge.dispose();
    expect(bridge.isDisposed).toBe(true);
    bridge.dispose();
    bridge.dispatch(biteCommand(100, 0.5));
    bridge.stop();
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(1);
  });

  it('DRV-012 P1-2: resets continuous throttle on sim-clock rewind (Micro-Drill Retry) and stop()', () => {
    const plugin = createMockPlugin();
    const bridge = new CapacitorHapticClutchBridge(plugin);

    // High sim-clock timestamp before Retry
    bridge.dispatch(biteCommand(120_000, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(1);

    // Worker resets sim clock back to ~16 ms -> must NOT be silenced until t=120,050!
    bridge.dispatch(biteCommand(16, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(2);
    // Still throttled within 50 ms on the fresh clock domain
    bridge.dispatch(biteCommand(32, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(2);
    bridge.dispatch(biteCommand(66, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(3);

    // Explicit stop() also clears throttle state
    bridge.stop();
    bridge.dispatch(biteCommand(70, 0.6));
    expect(plugin.applyCommandMock).toHaveBeenCalledTimes(4);
  });
});

describe('ThermalSoakLogger', () => {
  it('aggregates buckets and computes summary stats', () => {
    const logger = new ThermalSoakLogger({ targetDurationSec: 600, device: { platform: 'web', model: 'Pixel 8' } });
    logger.start(0);
    logger.recordSample(makeSoakSample(0, { fps: 60, rollingP95FrameMs: 17 }));
    logger.recordSample(makeSoakSample(1000, { fps: 58, rollingP95FrameMs: 19 }));
    logger.recordSample(makeSoakSample(5000, { fps: 55, rollingP95FrameMs: 20 }));

    const summary = logger.getSummary();
    expect(summary.sampleCount).toBe(3);
    expect(summary.targetDurationSec).toBe(600);
    expect(summary.minFps).toBe(55);
    expect(summary.avgFps).toBeCloseTo((60 + 58 + 55) / 3, 6);
    expect(summary.maxP95FrameMs).toBe(20);
    expect(summary.avgP95FrameMs).toBeCloseTo((17 + 19 + 20) / 3, 6);
    expect(summary.elapsedSec).toBe(5);
    // 5s < 600s target duration -> kill criteria not yet satisfied until full soak completes
    expect(summary.passKillCriteria).toBe(false);

    const buckets = logger.getBucketedSamples(5);
    expect(buckets).toHaveLength(2);
    expect(buckets[0]?.sampleCount).toBe(2);
    expect(buckets[0]?.avgFps).toBe(59);
    expect(buckets[1]?.sampleCount).toBe(1);

    const json = JSON.parse(logger.exportJson()) as {
      device: unknown;
      summary: unknown;
      buckets: unknown[];
    };
    expect(json.device).toEqual({ platform: 'web', model: 'Pixel 8' });
    expect(json.buckets.length).toBe(2);
  });

  it('counts thermal throttle transitions and total throttled seconds', () => {
    const logger = new ThermalSoakLogger();
    logger.start(0);
    logger.recordSample(makeSoakSample(0, { thermalThrottled: false }));
    logger.recordSample(makeSoakSample(1000, { thermalThrottled: true }));
    logger.recordSample(makeSoakSample(3000, { thermalThrottled: true }));
    logger.recordSample(makeSoakSample(4000, { thermalThrottled: false }));
    logger.recordSample(makeSoakSample(5000, { thermalThrottled: true }));

    const summary = logger.getSummary();
    expect(summary.throttleEventCount).toBe(2);
    // (3000-1000)/1000 + (5000-4000)/1000 = 3s
    expect(summary.totalThrottledSec).toBe(3);
  });

  it('evaluates 10-minute kill criteria pass/fail with default thresholds and auto-stops at target duration', () => {
    const passing = new ThermalSoakLogger({ targetDurationSec: 600 });
    passing.start(0);
    for (let i = 0; i <= 600; i++) {
      passing.recordSample(makeSoakSample(i * 1000, { fps: 60, rollingP95FrameMs: 18 }));
    }
    expect(passing.isRunning).toBe(false);
    expect(passing.getSummary().passKillCriteria).toBe(true);
    expect(passing.getSummary().elapsedSec).toBe(600);
    const passingBuckets = passing.getBucketedSamples(5);
    expect(passingBuckets.length).toBeGreaterThanOrEqual(120);

    // Short run with great FPS still fails kill criteria until targetDurationSec is reached
    const tooShort = new ThermalSoakLogger({ targetDurationSec: 600 });
    tooShort.start(0);
    tooShort.recordSample(makeSoakSample(0, { fps: 60, rollingP95FrameMs: 16 }));
    tooShort.recordSample(makeSoakSample(10_000, { fps: 60, rollingP95FrameMs: 16 }));
    tooShort.stop(10_000);
    expect(tooShort.getSummary().passKillCriteria).toBe(false);

    const failing = new ThermalSoakLogger({ targetDurationSec: 600 });
    failing.start(0);
    for (let i = 0; i <= 600; i += 60) {
      failing.recordSample(makeSoakSample(i * 1000, { fps: 30, rollingP95FrameMs: 30 }));
    }
    expect(failing.getSummary().passKillCriteria).toBe(false);

    const p95Fail = new ThermalSoakLogger({ targetDurationSec: 600 });
    p95Fail.start(0);
    p95Fail.recordSample(makeSoakSample(0, { fps: 60, rollingP95FrameMs: 23 }));
    p95Fail.recordSample(makeSoakSample(600_000, { fps: 60, rollingP95FrameMs: 23 }));
    expect(p95Fail.getSummary().passKillCriteria).toBe(false);
  });

  it('exports valid JSON with device, summary, and buckets', () => {
    const logger = new ThermalSoakLogger({ device: { platform: 'ios', deviceLabel: 'unit-test' } });
    logger.start(0);
    logger.recordSample(makeSoakSample(0));
    logger.stop(1000);
    const raw = logger.exportJson();
    const parsed = JSON.parse(raw) as {
      device: { platform?: string };
      summary: { sampleCount: number; passKillCriteria: boolean };
      buckets: unknown[];
    };
    expect(parsed.device.platform).toBe('ios');
    expect(parsed.summary.sampleCount).toBe(1);
    expect(typeof parsed.summary.passKillCriteria).toBe('boolean');
    expect(Array.isArray(parsed.buckets)).toBe(true);
  });

  it('supports configurable thresholds', () => {
    const logger = new ThermalSoakLogger({
      targetDurationSec: 5,
      thresholds: { minAvgFps: 30, maxP95FrameMs: 35 },
    });
    logger.start(0);
    logger.recordSample(makeSoakSample(0, { fps: 40, rollingP95FrameMs: 30 }));
    logger.recordSample(makeSoakSample(5000, { fps: 40, rollingP95FrameMs: 30 }));
    expect(logger.getSummary().passKillCriteria).toBe(true);
  });
});

describe('native plugin static sanity', () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  // apps/mobile/src/__tests__ -> apps/mobile/
  const mobileRoot = join(testDir, '..', '..');

  it('iOS Swift plugin exists and contains CoreHaptics hooks', () => {
    const swiftPath = join(mobileRoot, 'native', 'ios', 'Plugin', 'HkDriveHapticsPlugin.swift');
    expect(existsSync(swiftPath)).toBe(true);
    const swift = readFileSync(swiftPath, 'utf8');
    for (const hook of ['CHHapticEngine', 'loopEnabled', 'CHHapticDynamicParameter', 'CHHapticAdvancedPatternPlayer' as const]) {
      expect(swift).toContain(hook);
    }
    expect(swift).toContain('CAPBridgedPlugin');
    expect(swift).toContain('HkDriveHaptics');
    expect(swift).toContain('willResignActiveNotification');
    expect(swift).toContain('sendParameters');
    expect(swift).toContain('CHHapticTimeImmediate');

    const vcPath = join(mobileRoot, 'native', 'ios', 'App', 'ViewController.swift');
    expect(existsSync(vcPath)).toBe(true);
    const vc = readFileSync(vcPath, 'utf8');
    expect(vc).toContain('CAPBridgeViewController');
    expect(vc).toContain('capacitorDidLoad');
    expect(vc).toContain('bridge?.registerPluginInstance(HkDriveHapticsPlugin())');
  });

  it('Android Kotlin plugin exists and contains Vibrator hooks', () => {
    const ktPath = join(
      mobileRoot,
      'native',
      'android',
      'src',
      'main',
      'java',
      'hk',
      'drive',
      'sim',
      'haptics',
      'HkDriveHapticsPlugin.kt',
    );
    expect(existsSync(ktPath)).toBe(true);
    const kt = readFileSync(ktPath, 'utf8');
    for (const hook of ['VibratorManager', 'hasAmplitudeControl', 'createWaveform' as const]) {
      expect(kt).toContain(hook);
    }
    expect(kt).toContain('@CapacitorPlugin');
    expect(kt).toContain('handleOnPause');
    expect(kt).toContain('VIBRATOR_SERVICE');

    const mainActivityPath = join(mobileRoot, 'native', 'android', 'src', 'main', 'java', 'hk', 'drive', 'sim', 'MainActivity.kt');
    expect(existsSync(mainActivityPath)).toBe(true);
    const mainActivity = readFileSync(mainActivityPath, 'utf8');
    expect(mainActivity).toContain('registerPlugin(HkDriveHapticsPlugin::class.java)');
  });
});
