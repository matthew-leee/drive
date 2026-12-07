import type { TurnSignalState, VehicleSpec } from '@hk-drive/contracts';

/** HK indicator blinker cadence: 1.6 Hz full cycle = 3.2 click/clack edges per second (312.5 ms). */
export const TURN_SIGNAL_EDGE_INTERVAL_MS = 312.5;

export interface AudioEngineUpdateInput {
  readonly timestampMs: number;
  readonly vehicleSpec: VehicleSpec;
  readonly engineRpm: number;
  readonly throttle: number;
  readonly clutchEngagement: number;
  readonly clutchBiteIntensity: number;
  readonly stalled: boolean;
  readonly speedKph: number;
  readonly signal: TurnSignalState;
  readonly horn: boolean;
}

export interface AudioSynthParams {
  /** Primary engine firing oscillator frequency in Hz. */
  readonly engineFundamentalHz: number;
  /** Second harmonic oscillator frequency in Hz. */
  readonly engineHarmonicHz: number;
  /** Low-pass filter cutoff for warm engine body in Hz. */
  readonly engineFilterCutoffHz: number;
  /** Engine voice gain in [0, 1]. */
  readonly engineGain: number;
  /** Combined manual clutch bite-point + low-RPM lugging intensity in [0, 1]. */
  readonly luggingIntensity: number;
  /** Low-frequency lugging rumble oscillator frequency in Hz (24..56 Hz). */
  readonly luggingRumbleHz: number;
  /** Amplitude modulation tremor rate in Hz for lugging shudder (10..26 Hz). */
  readonly luggingTremorHz: number;
  /** Lugging voice gain in [0, 1]. */
  readonly luggingGain: number;
  /** Dual-tone HK horn frequencies [lowHz, highHz]. */
  readonly hornFrequenciesHz: readonly [number, number];
  /** Horn voice gain in [0, 1]. */
  readonly hornGain: number;
  /** Subtle road/tire ambient gain scaling with speed in [0, 1]. */
  readonly roadRollGain: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/**
 * Pure acoustic parameter mapper (DRV-006 / ARCHITECTURE.md §4.2).
 * Translates 60 Hz physics telemetry into smooth procedural Web Audio synthesizer parameters
 * without requiring any external audio files.
 */
export function computeAudioSynthParams(input: AudioEngineUpdateInput): AudioSynthParams {
  const { vehicleSpec, stalled, horn } = input;
  const isVan = vehicleSpec.requiresLgvRearBox;
  const hornFrequenciesHz: readonly [number, number] = isVan ? [340, 425] : [400, 500];
  const hornGain = horn ? 0.22 : 0;

  const speedNorm = clamp01(Math.abs(input.speedKph) / 60);
  const roadRollGain = speedNorm * 0.08;

  if (stalled || input.engineRpm <= 40) {
    return {
      engineFundamentalHz: 20,
      engineHarmonicHz: 40,
      engineFilterCutoffHz: 140,
      engineGain: 0,
      luggingIntensity: 0,
      luggingRumbleHz: 26,
      luggingTremorHz: 12,
      luggingGain: 0,
      hornFrequenciesHz,
      hornGain,
      roadRollGain,
    };
  }

  const rpm = clamp(input.engineRpm, 200, vehicleSpec.redlineRpm);
  const throttle = clamp01(input.throttle);
  const rpmSpan = Math.max(1000, vehicleSpec.redlineRpm - vehicleSpec.idleRpm);
  const rpmNorm = clamp01((rpm - vehicleSpec.idleRpm) / rpmSpan);

  // 4-cylinder 4-stroke firing frequency: 2 firings per rev; vans use deeper diesel voicing
  const voiceScale = isVan ? 0.82 : 1.0;
  const engineFundamentalHz = clamp((rpm / 60) * 2.0 * voiceScale, 22, 260);
  const engineHarmonicHz = engineFundamentalHz * 2.0;

  // Warm low-pass opens smoothly with throttle load & higher RPM
  const engineFilterCutoffHz = clamp(
    (isVan ? 210 : 250) + rpmNorm * 620 + throttle * 460,
    180,
    1800,
  );
  const engineGain = clamp(0.08 + rpmNorm * 0.14 + throttle * 0.11, 0, 0.36);

  // Manual clutch bite-point + low-RPM lugging rumble (ARCHITECTURE.md §4.2)
  let luggingIntensity = 0;
  if (vehicleSpec.transmission === 'manual') {
    const bite = clamp01(input.clutchBiteIntensity);
    const stallRpm = Math.max(300, vehicleSpec.stallRpm);
    const lugStartRpm = vehicleSpec.idleRpm * 0.94;
    const lowRpmStress =
      rpm < lugStartRpm
        ? clamp01((lugStartRpm - rpm) / Math.max(80, lugStartRpm - stallRpm))
        : 0;
    // Bite friction + near-stall lugging combine smoothly
    luggingIntensity = clamp01(Math.max(bite * 0.85, lowRpmStress * 0.95, bite * 0.55 + lowRpmStress * 0.65));
  }

  const luggingRumbleHz = clamp(25 + luggingIntensity * 24 + (rpm / 1000) * 6, 24, 58);
  const luggingTremorHz = clamp(11 + luggingIntensity * 14, 10, 26);
  const luggingGain = luggingIntensity > 0.02 ? clamp(0.03 + luggingIntensity * 0.24, 0, 0.3) : 0;

  return {
    engineFundamentalHz,
    engineHarmonicHz,
    engineFilterCutoffHz,
    engineGain,
    luggingIntensity,
    luggingRumbleHz,
    luggingTremorHz,
    luggingGain,
    hornFrequenciesHz,
    hornGain,
    roadRollGain,
  };
}
