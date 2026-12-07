import type { BilingualText, Vec3 } from './geometry.js';

/** Official Hong Kong Transport Department Phase 1 vehicle class codes. */
export type VehicleClassCode = '1A' | '1' | '2' | '2A';

export type TransmissionType = 'auto' | 'manual';

export type VehicleArchetypeId =
  | 'hatchback_1a'
  | 'sedan_1a'
  | 'sedan_1'
  | 'suv_1a'
  | 'van_2'
  | 'van_2a';

export type GearPosition = 'P' | 'R' | 'N' | 'D' | '1' | '2' | '3' | '4' | '5';

export type TurnSignalState = 'off' | 'left' | 'right' | 'hazard';

export type GlanceDirection = 'center' | 'left' | 'right';

export type CameraMode = 'cockpit' | 'topDown' | 'chase';

export interface VehicleSpec {
  readonly id: VehicleArchetypeId;
  readonly classCode: VehicleClassCode;
  readonly transmission: TransmissionType;
  readonly label: BilingualText;
  /** Overall bumper-to-bumper length in meters. */
  readonly lengthM: number;
  /** Overall body width (excluding mirrors) in meters. */
  readonly widthM: number;
  /** Overall height in meters. */
  readonly heightM: number;
  /** Front-to-rear axle wheelbase in meters. */
  readonly wheelbaseM: number;
  /** Left-to-right wheel center track width in meters. */
  readonly trackWidthM: number;
  readonly frontOverhangM: number;
  readonly rearOverhangM: number;
  /** Curb-to-curb minimum turning radius in meters. */
  readonly turningRadiusM: number;
  readonly massKg: number;
  /** Maximum front-wheel steering angle in radians. */
  readonly maxSteerAngleRad: number;
  readonly idleRpm: number;
  readonly stallRpm: number;
  readonly redlineRpm: number;
  /** True for automatic transmission creep torque on brake release. */
  readonly hasCreepTorque: boolean;
  /**
   * RHD driver eye offset in vehicle-local ground-referenced coordinates:
   * origin is vehicle centerline (x = 0) at geometric length midpoint (z = 0)
   * on the tire contact ground plane (y = 0); +X right, +Y up, -Z forward.
   */
  readonly driverEyeOffsetLocal: Vec3;
  /** True for LGV Class 2/2A (enforces 1.0 m yellow rear stopping box in Part B L-bay). */
  readonly requiresLgvRearBox: boolean;
  readonly unlockable?: boolean;
}

/**
 * Explicit numeric specs for Phase 1 vehicles (ARCHITECTURE.md §4.1).
 * Zero third-party trademarks or brand names.
 */
export const PHASE1_VEHICLE_SPECS: Readonly<Record<VehicleArchetypeId, VehicleSpec>> = {
  hatchback_1a: {
    id: 'hatchback_1a',
    classCode: '1A',
    transmission: 'auto',
    label: { zhHK: '1A 自動波揭背私家車', en: '1A Auto Compact Hatchback' },
    lengthM: 4.05,
    widthM: 1.7,
    heightM: 1.52,
    wheelbaseM: 2.53,
    trackWidthM: 1.48,
    frontOverhangM: 0.8,
    rearOverhangM: 0.72,
    turningRadiusM: 4.9,
    massKg: 1120,
    maxSteerAngleRad: 0.61,
    idleRpm: 750,
    stallRpm: 0,
    redlineRpm: 6200,
    hasCreepTorque: true,
    driverEyeOffsetLocal: { x: 0.36, y: 1.18, z: -0.15 },
    requiresLgvRearBox: false,
  },
  sedan_1a: {
    id: 'sedan_1a',
    classCode: '1A',
    transmission: 'auto',
    label: { zhHK: '1A 自動波房車', en: '1A Auto Sedan' },
    lengthM: 4.63,
    widthM: 1.78,
    heightM: 1.45,
    wheelbaseM: 2.7,
    trackWidthM: 1.54,
    frontOverhangM: 0.92,
    rearOverhangM: 1.01,
    turningRadiusM: 5.3,
    massKg: 1340,
    maxSteerAngleRad: 0.59,
    idleRpm: 750,
    stallRpm: 0,
    redlineRpm: 6400,
    hasCreepTorque: true,
    driverEyeOffsetLocal: { x: 0.38, y: 1.14, z: -0.12 },
    requiresLgvRearBox: false,
  },
  sedan_1: {
    id: 'sedan_1',
    classCode: '1',
    transmission: 'manual',
    label: { zhHK: '1 棍波房車', en: '1 Manual Sedan' },
    lengthM: 4.63,
    widthM: 1.78,
    heightM: 1.45,
    wheelbaseM: 2.7,
    trackWidthM: 1.54,
    frontOverhangM: 0.92,
    rearOverhangM: 1.01,
    turningRadiusM: 5.3,
    massKg: 1310,
    maxSteerAngleRad: 0.59,
    idleRpm: 800,
    stallRpm: 480,
    redlineRpm: 6500,
    hasCreepTorque: false,
    driverEyeOffsetLocal: { x: 0.38, y: 1.14, z: -0.12 },
    requiresLgvRearBox: false,
  },
  suv_1a: {
    id: 'suv_1a',
    classCode: '1A',
    transmission: 'auto',
    label: { zhHK: '1A 自動波 SUV', en: '1A Auto SUV' },
    lengthM: 4.6,
    widthM: 1.85,
    heightM: 1.68,
    wheelbaseM: 2.69,
    trackWidthM: 1.6,
    frontOverhangM: 0.94,
    rearOverhangM: 0.97,
    turningRadiusM: 5.5,
    massKg: 1580,
    maxSteerAngleRad: 0.57,
    idleRpm: 750,
    stallRpm: 0,
    redlineRpm: 6200,
    hasCreepTorque: true,
    driverEyeOffsetLocal: { x: 0.4, y: 1.38, z: -0.14 },
    requiresLgvRearBox: false,
    unlockable: true,
  },
  van_2: {
    id: 'van_2',
    classCode: '2',
    transmission: 'manual',
    label: { zhHK: '2 棍波輕型貨車（客貨車）', en: '2 Manual Light Goods Van' },
    lengthM: 4.7,
    widthM: 1.7,
    heightM: 1.98,
    wheelbaseM: 2.57,
    trackWidthM: 1.47,
    frontOverhangM: 0.93,
    rearOverhangM: 1.2,
    turningRadiusM: 5.2,
    massKg: 1850,
    maxSteerAngleRad: 0.62,
    idleRpm: 800,
    stallRpm: 500,
    redlineRpm: 4800,
    hasCreepTorque: false,
    driverEyeOffsetLocal: { x: 0.42, y: 1.56, z: -1.18 },
    requiresLgvRearBox: true,
  },
  van_2a: {
    id: 'van_2a',
    classCode: '2A',
    transmission: 'auto',
    label: { zhHK: '2A 自動波輕型貨車（客貨車）', en: '2A Auto Light Goods Van' },
    lengthM: 4.7,
    widthM: 1.7,
    heightM: 1.98,
    wheelbaseM: 2.57,
    trackWidthM: 1.47,
    frontOverhangM: 0.93,
    rearOverhangM: 1.2,
    turningRadiusM: 5.2,
    massKg: 1890,
    maxSteerAngleRad: 0.62,
    idleRpm: 750,
    stallRpm: 0,
    redlineRpm: 4800,
    hasCreepTorque: true,
    driverEyeOffsetLocal: { x: 0.42, y: 1.56, z: -1.18 },
    requiresLgvRearBox: true,
  },
};
