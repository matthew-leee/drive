import type { GearPosition, VehicleSpec } from '@hk-drive/contracts';

/**
 * Manual clutch thresholds per ARCHITECTURE.md §4.2:
 * - e < 0.25: free play (engine decoupled, zero bite vibration)
 * - 0.25 <= e <= 0.65: friction bite zone (吊極力子)
 * - e > 0.65: fully engaged lockup
 */
export const CLUTCH_FREE_PLAY_END = 0.25;
export const CLUTCH_BITE_ZONE_END = 0.65;

const MANUAL_GEAR_RATIOS: Readonly<Record<string, number>> = {
  R: -3.4,
  N: 0,
  '1': 3.6,
  '2': 2.1,
  '3': 1.4,
  '4': 1.0,
  '5': 0.82,
};

const FINAL_DRIVE_RATIO = 4.1;
const NOMINAL_WHEEL_RADIUS_M = 0.33;
const GRAVITY_MPS2 = 9.81;

export interface DrivetrainState {
  engineRpm: number;
  stalled: boolean;
  gear: GearPosition;
  clutchEngagement: number;
  clutchBiteIntensity: number;
  lowRpmStallTimerSec: number;
}

export interface DrivetrainInput {
  readonly throttle: number;
  readonly brake: number;
  readonly clutch: number;
  readonly handbrake: boolean;
  readonly gear: GearPosition;
  readonly ignitionStarter: boolean;
  /** Signed vehicle longitudinal velocity in m/s (+forward along -Z, -reverse). */
  readonly forwardSpeedMps: number;
  /** Directional uphill slope grade ratio (+0.15 when facing uphill on 15% ramp). */
  readonly slopeGradeRatio: number;
  readonly dtSec: number;
}

export interface DrivetrainStepResult {
  readonly state: DrivetrainState;
  /** Longitudinal wheel drive force along vehicle forward axis in Newtons. */
  readonly driveForceN: number;
  /** True when automatic transmission Park pawl holds the vehicle stationary. */
  readonly parkHoldActive: boolean;
  /** True on the exact tick when a manual engine transitions from running -> stalled. */
  readonly justStalled: boolean;
}

export function createInitialDrivetrainState(spec: VehicleSpec): DrivetrainState {
  return {
    engineRpm: spec.idleRpm,
    stalled: false,
    gear: spec.transmission === 'auto' ? 'D' : 'N',
    clutchEngagement: spec.transmission === 'auto' ? 1 : 0,
    clutchBiteIntensity: 0,
    lowRpmStallTimerSec: 0,
  };
}

export function normalizeGearForTransmission(
  requested: GearPosition,
  spec: VehicleSpec,
): GearPosition {
  if (spec.transmission === 'auto') {
    if (requested === 'P' || requested === 'R' || requested === 'N' || requested === 'D') {
      return requested;
    }
    return 'D';
  }
  // Manual 5-speed: map P -> N and D -> 1 safely
  if (requested === 'P') return 'N';
  if (requested === 'D') return '1';
  return requested;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Deterministic 60 Hz drivetrain & clutch bite-point step solver supporting:
 * - 1A / 2A Automatic: P/R/N/D gating, smooth creep torque on brake release, no stalling.
 * - 1 / 2 Manual: Continuous clutch engagement e in [0,1], friction bite zone [0.25, 0.65],
 *   RPM lugging dip under load/slope, bite intensity I in [0,1], stall below stallRpm & restart.
 */
export function stepDrivetrain(
  prev: DrivetrainState,
  input: DrivetrainInput,
  spec: VehicleSpec,
): DrivetrainStepResult {
  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  const gear = normalizeGearForTransmission(input.gear, spec);
  const dt = Math.max(input.dtSec, 1 / 240);

  if (spec.transmission === 'auto') {
    return stepAutoDrivetrain(prev, { ...input, throttle, brake, gear, dtSec: dt }, spec);
  }
  return stepManualDrivetrain(prev, { ...input, throttle, brake, gear, dtSec: dt }, spec);
}

function stepAutoDrivetrain(
  prev: DrivetrainState,
  input: DrivetrainInput,
  spec: VehicleSpec,
): DrivetrainStepResult {
  const { throttle, brake, handbrake, gear, forwardSpeedMps, slopeGradeRatio, dtSec } = input;
  const maxDriveForce = spec.massKg * GRAVITY_MPS2 * 0.36;

  if (gear === 'P') {
    const targetRpm = spec.idleRpm + throttle * 1600;
    const nextRpm = prev.engineRpm + (targetRpm - prev.engineRpm) * Math.min(1, dtSec * 8);
    return {
      state: {
        engineRpm: Math.max(spec.idleRpm, nextRpm),
        stalled: false,
        gear,
        clutchEngagement: 1,
        clutchBiteIntensity: 0,
        lowRpmStallTimerSec: 0,
      },
      driveForceN: 0,
      parkHoldActive: true,
      justStalled: false,
    };
  }

  if (gear === 'N') {
    const targetRpm = spec.idleRpm + throttle * (spec.redlineRpm - spec.idleRpm) * 0.75;
    const nextRpm = prev.engineRpm + (targetRpm - prev.engineRpm) * Math.min(1, dtSec * 7);
    return {
      state: {
        engineRpm: Math.max(spec.idleRpm, nextRpm),
        stalled: false,
        gear,
        clutchEngagement: 0,
        clutchBiteIntensity: 0,
        lowRpmStallTimerSec: 0,
      },
      driveForceN: 0,
      parkHoldActive: false,
      justStalled: false,
    };
  }

  const dir = gear === 'R' ? -1 : 1;
  const speedInGearDir = forwardSpeedMps * dir;
  const maxGearSpeedMps = gear === 'R' ? 6.5 : 18.0; // ~23 km/h reverse, ~65 km/h forward

  // Smooth torque-converter creep on brake release (ARCHITECTURE.md §4.1)
  const creepTargetSpeedMps = 1.9; // ~6.8 km/h smooth idle creep
  const creepSuppress = clamp(1 - brake * 1.4, 0, 1) * (handbrake ? 0.15 : 1);
  const creepSpeedTaper = clamp(1 - speedInGearDir / creepTargetSpeedMps, 0, 1);
  // Creep produces ~0.12g on flat ground: creeps smoothly on flat, holds lightly against gentle slopes
  const creepForceMag =
    spec.hasCreepTorque ? spec.massKg * GRAVITY_MPS2 * 0.125 * creepSuppress * creepSpeedTaper : 0;

  // Throttle drive force with smooth speed governor
  const speedHeadroom = clamp(1 - Math.max(0, speedInGearDir) / maxGearSpeedMps, 0, 1);
  const throttleForceMag = maxDriveForce * throttle * (0.25 + 0.75 * speedHeadroom);

  const driveForceN = dir * (creepForceMag + throttleForceMag);

  // Realistic automatic RPM curve (never stalls)
  const speedRpm = Math.abs(forwardSpeedMps) * 185;
  const loadRpm = Math.max(0, slopeGradeRatio * dir) * 550 * throttle;
  const targetRpm = clamp(
    spec.idleRpm + throttle * 2600 + speedRpm + loadRpm,
    spec.idleRpm,
    spec.redlineRpm,
  );
  const nextRpm = prev.engineRpm + (targetRpm - prev.engineRpm) * Math.min(1, dtSec * 6.5);

  return {
    state: {
      engineRpm: nextRpm,
      stalled: false,
      gear,
      clutchEngagement: 1,
      clutchBiteIntensity: 0,
      lowRpmStallTimerSec: 0,
    },
    driveForceN,
    parkHoldActive: false,
    justStalled: false,
  };
}

function stepManualDrivetrain(
  prev: DrivetrainState,
  input: DrivetrainInput,
  spec: VehicleSpec,
): DrivetrainStepResult {
  const {
    throttle,
    clutch: rawClutch,
    handbrake,
    gear,
    ignitionStarter,
    forwardSpeedMps,
    slopeGradeRatio,
    dtSec,
  } = input;
  const e = clamp(rawClutch, 0, 1);

  // Starter crank restart after stall (authentic: requires Neutral or clutch depressed in free-play)
  if (prev.stalled) {
    const canCrank = ignitionStarter && (gear === 'N' || e < CLUTCH_FREE_PLAY_END);
    if (canCrank) {
      return {
        state: {
          engineRpm: spec.idleRpm,
          stalled: false,
          gear,
          clutchEngagement: e,
          clutchBiteIntensity: 0,
          lowRpmStallTimerSec: 0,
        },
        driveForceN: 0,
        parkHoldActive: false,
        justStalled: false,
      };
    }

    // Engine remains stalled (in-gear compression drag if clutch engaged)
    const ratio = MANUAL_GEAR_RATIOS[gear] ?? 0;
    const stallDrag =
      ratio !== 0 && e >= CLUTCH_FREE_PLAY_END
        ? -Math.sign(forwardSpeedMps) * Math.min(Math.abs(forwardSpeedMps) * 1400, 1600)
        : 0;
    return {
      state: {
        engineRpm: 0,
        stalled: true,
        gear,
        clutchEngagement: e,
        clutchBiteIntensity: 0,
        lowRpmStallTimerSec: prev.lowRpmStallTimerSec,
      },
      driveForceN: stallDrag,
      parkHoldActive: false,
      justStalled: false,
    };
  }

  const gearRatio = MANUAL_GEAR_RATIOS[gear] ?? 0;
  const freeTargetRpm = clamp(
    spec.idleRpm + throttle * (spec.redlineRpm - spec.idleRpm) * 0.85,
    spec.idleRpm,
    spec.redlineRpm,
  );

  // Free Play (e < 0.25) or Neutral: engine completely decoupled, zero bite vibration
  if (gearRatio === 0 || e < CLUTCH_FREE_PLAY_END) {
    const nextRpm = prev.engineRpm + (freeTargetRpm - prev.engineRpm) * Math.min(1, dtSec * 8.5);
    return {
      state: {
        engineRpm: clamp(nextRpm, spec.idleRpm, spec.redlineRpm),
        stalled: false,
        gear,
        clutchEngagement: e,
        clutchBiteIntensity: 0,
        lowRpmStallTimerSec: 0,
      },
      driveForceN: 0,
      parkHoldActive: false,
      justStalled: false,
    };
  }

  const gearDir = Math.sign(gearRatio); // +1 forward, -1 reverse
  const absGearRatio = Math.abs(gearRatio);
  const totalRatio = absGearRatio * FINAL_DRIVE_RATIO;

  // Wheel-side equivalent engine RPM in selected gear
  const wheelRpmSigned =
    ((forwardSpeedMps * gearDir * totalRatio) / (2 * Math.PI * NOMINAL_WHEEL_RADIUS_M)) * 60;

  // Smooth clutch coupling factor tau in [0, 1] across friction bite zone [0.25, 0.65]
  const inBiteZone = e <= CLUTCH_BITE_ZONE_END;
  const biteProgress = clamp(
    (e - CLUTCH_FREE_PLAY_END) / (CLUTCH_BITE_ZONE_END - CLUTCH_FREE_PLAY_END),
    0,
    1,
  );
  const tau = inBiteZone ? smoothstep01(biteProgress) : 1.0;

  // Engine torque curve: healthy low-end torque at idle + strong throttle response
  const rpmRatio = clamp(prev.engineRpm / spec.redlineRpm, 0, 1);
  const torqueBand = 0.78 + 0.3 * Math.sin(rpmRatio * Math.PI * 0.85);
  // Base 1st-gear tractive force (~0.66g peak) scaled by mass so both sedan_1 (1310kg) and
  // van_2 (1850kg) hold at the bite point (吊極力子) and pull cleanly up the 15% slope (0.148g)
  const baseFirstGearForce = spec.massKg * GRAVITY_MPS2 * 0.66;
  const gearTorqueScale = absGearRatio / 3.6;

  // At idle (throttle = 0), idle torque (~34% of peak) balances the 15% slope right around
  // the upper bite point (e ≈ 0.55) while light throttle (0.25-0.35) climbs smoothly;
  // dumping full clutch (e > 0.65) with zero throttle stalls the engine!
  const engineOutputFactor = (0.34 + 0.66 * throttle) * torqueBand;
  const maxWheelSpeedForGear =
    ((spec.redlineRpm / 60) * (2 * Math.PI * NOMINAL_WHEEL_RADIUS_M)) / totalRatio;
  const speedInGearDir = forwardSpeedMps * gearDir;
  const revLimiterScale = clamp(1 - Math.max(0, speedInGearDir - maxWheelSpeedForGear * 0.85) / 2.5, 0, 1);

  // Engine braking when coasting faster than idle wheel speed with throttle closed
  const idleWheelSpeed =
    ((spec.idleRpm / 60) * (2 * Math.PI * NOMINAL_WHEEL_RADIUS_M)) / totalRatio;
  let driveForceN: number;
  if (throttle < 0.02 && speedInGearDir > idleWheelSpeed * 1.15) {
    // Smooth engine braking
    driveForceN = -gearDir * tau * spec.massKg * 1.4 * clamp((speedInGearDir - idleWheelSpeed) / 3, 0, 1);
  } else {
    driveForceN = gearDir * baseFirstGearForce * gearTorqueScale * engineOutputFactor * tau * revLimiterScale;
  }

  // Uphill resistance factor in current gear direction (e.g. +0.15 on 15% uphill in gear 1)
  const uphillLoad = Math.max(0, slopeGradeRatio * gearDir);
  const handbrakeLoad = handbrake ? 1.0 : 0.0;

  // RPM dynamics: coupling drags engine toward wheelRpm + slope/handbrake lugging dip
  let targetRpm: number;
  if (inBiteZone) {
    // Slipping friction plate: realistic RPM lugging dip (-110..-240 RPM at idle under load)
    // without falsely stalling in mid-bite; idle air control resists stalling until full lockup
    const slipDeficit = clamp((freeTargetRpm - Math.max(0, wheelRpmSigned)) / 1000, 0, 1);
    const loadDipRpm =
      tau *
      (150 * slipDeficit + uphillLoad * 420 + handbrakeLoad * 120 + (absGearRatio < 2.5 ? 160 : 0)) *
      (1 - throttle * 0.8);
    const wheelBlend = tau * 0.14;
    const blended = freeTargetRpm * (1 - wheelBlend) + Math.max(0, wheelRpmSigned) * wheelBlend;
    targetRpm = Math.max(spec.stallRpm + 35, blended - loadDipRpm);
  } else {
    // Fully engaged (e > 0.65): rigid mechanical coupling to wheel speed!
    // If vehicle is near-stopped (wheelRpm < stallRpm) and throttle is too low for the load,
    // engine is dragged hard below stallRpm -> STALL!
    const requiredThrottleToAvoidStall = 0.14 + uphillLoad * 1.1 + handbrakeLoad * 0.6 + (absGearRatio < 2.5 ? 0.25 : 0);
    if (wheelRpmSigned < spec.stallRpm * 1.15 && throttle < requiredThrottleToAvoidStall) {
      // Heavy mechanical bogging straight toward wheel speed
      const bogDeficit = clamp(
        (requiredThrottleToAvoidStall - throttle) / Math.max(0.15, requiredThrottleToAvoidStall),
        0,
        1,
      );
      targetRpm = Math.max(0, wheelRpmSigned) * (1 - 0.35 * bogDeficit) + throttle * 450;
    } else {
      // Running cleanly in gear: engine tracks wheelRpm smoothly with small torque compliance
      const loadedTarget = Math.max(wheelRpmSigned, spec.idleRpm * 0.85 + throttle * 1400);
      targetRpm = loadedTarget - uphillLoad * 320 * (1 - throttle);
    }
  }

  const rpmResponseRate = inBiteZone ? 9.0 : 14.0;
  const nextRpm = clamp(
    prev.engineRpm + (targetRpm - prev.engineRpm) * Math.min(1, dtSec * rpmResponseRate),
    0,
    spec.redlineRpm,
  );

  // Stall detection (ARCHITECTURE.md §4.2: RPM < spec.stallRpm)
  let lowRpmStallTimerSec = prev.lowRpmStallTimerSec;
  if (spec.stallRpm > 0 && nextRpm < spec.stallRpm) {
    lowRpmStallTimerSec += dtSec;
  } else {
    lowRpmStallTimerSec = Math.max(0, lowRpmStallTimerSec - dtSec * 3);
  }

  // Brief 90 ms lugging grace window prevents instant jitter, then stalls crisply
  if (spec.stallRpm > 0 && lowRpmStallTimerSec >= 0.09) {
    return {
      state: {
        engineRpm: 0,
        stalled: true,
        gear,
        clutchEngagement: e,
        clutchBiteIntensity: 0,
        lowRpmStallTimerSec,
      },
      driveForceN: 0,
      parkHoldActive: false,
      justStalled: true,
    };
  }

  // Compute clutch bite intensity I(e, RPM, theta) in [0, 1] for haptics & audio lugging
  const rpmSlip = Math.abs(nextRpm - wheelRpmSigned);
  const slipNorm = clamp(rpmSlip / 950, 0, 1);
  const slopeBoost = 1 + clamp(uphillLoad * 2.4, 0, 0.45);
  const luggingNorm =
    spec.stallRpm > 0 && nextRpm < spec.idleRpm
      ? clamp((spec.idleRpm - nextRpm) / Math.max(100, spec.idleRpm - spec.stallRpm), 0, 1)
      : 0;

  let biteIntensity = 0;
  if (inBiteZone) {
    // Peaks smoothly inside [0.25, 0.65] as clutch plates slip under torque
    const zoneEnvelope = Math.sin(Math.PI * biteProgress);
    biteIntensity = clamp(
      (0.32 + 0.58 * slipNorm) * (0.25 + 0.75 * zoneEnvelope) * slopeBoost + luggingNorm * 0.35 * tau,
      0,
      1,
    );
  } else if (luggingNorm > 0.15) {
    // Fully engaged but lugging near stall RPM still produces warning shudder
    biteIntensity = clamp(luggingNorm * 0.85, 0, 1);
  }

  return {
    state: {
      engineRpm: nextRpm,
      stalled: false,
      gear,
      clutchEngagement: e,
      clutchBiteIntensity: biteIntensity,
      lowRpmStallTimerSec,
    },
    driveForceN,
    parkHoldActive: false,
    justStalled: false,
  };
}
