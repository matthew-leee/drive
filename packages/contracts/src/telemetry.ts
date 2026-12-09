import type { Pose3D, SpawnPose, Vec3 } from './geometry.js';
import type { ControlFrame, HapticClutchCommand } from './input.js';
import type {
  GearPosition,
  GlanceDirection,
  TurnSignalState,
  VehicleArchetypeId,
} from './vehicle.js';

export type ContactSurface = 'asphalt' | 'kerb' | 'paint' | 'gravel' | 'unknown';

export interface WheelTelemetry {
  readonly steerAngleRad: number;
  readonly spinAngleRad: number;
  readonly grounded: boolean;
  readonly contactSurface: ContactSurface;
}

export interface TelemetryFrame {
  readonly timestampMs: number;
  readonly tick: number;
  readonly pose: Pose3D;
  readonly linearVelocity: Vec3;
  readonly angularVelocity: Vec3;
  readonly speedMps: number;
  readonly speedKph: number;
  readonly engineRpm: number;
  readonly stalled: boolean;
  readonly gear: GearPosition;
  /** Clutch engagement e in [0, 1]. */
  readonly clutchEngagement: number;
  /** Computed friction bite intensity I in [0, 1] driving haptics & lugging synth. */
  readonly clutchBiteIntensity: number;
  readonly steerAngleRad: number;
  /** Current road incline ratio (e.g., 0.15 for 15% uphill grade). */
  readonly slopeGradeRatio: number;
  /** Backward travel in meters since the last full-stop anchor on an incline. */
  readonly rollbackMeters: number;
  readonly handbrakeEngaged: boolean;
  readonly signal: TurnSignalState;
  readonly glance: GlanceDirection;
  /** Ordered [FL, FR, RL, RR]. */
  readonly wheels: readonly [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry];
}

/**
 * Compact Float32Array wire format for 60 Hz physics worker -> main thread transfer,
 * avoiding structured-clone serialization of nested objects.
 */
export const TelemetryBufferOffset = {
  Tick: 0,
  PosX: 1,
  PosY: 2,
  PosZ: 3,
  QuatX: 4,
  QuatY: 5,
  QuatZ: 6,
  QuatW: 7,
  YawRad: 8,
  VelX: 9,
  VelY: 10,
  VelZ: 11,
  SpeedMps: 12,
  SpeedKph: 13,
  EngineRpm: 14,
  Stalled: 15,
  ClutchEngagement: 16,
  ClutchBiteIntensity: 17,
  SteerAngleRad: 18,
  SlopeGradeRatio: 19,
  RollbackMeters: 20,
  HandbrakeEngaged: 21,
  StepMs: 22,
} as const;

export const TELEMETRY_BUFFER_FLOAT_COUNT = 24;

export interface CompactTelemetrySnapshot {
  readonly tick: number;
  readonly pose: Pose3D;
  readonly linearVelocity: Vec3;
  readonly speedMps: number;
  readonly speedKph: number;
  readonly engineRpm: number;
  readonly stalled: boolean;
  readonly clutchEngagement: number;
  readonly clutchBiteIntensity: number;
  readonly steerAngleRad: number;
  readonly slopeGradeRatio: number;
  readonly rollbackMeters: number;
  readonly handbrakeEngaged: boolean;
  readonly stepMs: number;
}

export function encodeTelemetryToBuffer(
  snapshot: CompactTelemetrySnapshot,
  out: Float32Array = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT),
): Float32Array {
  if (out.length < TELEMETRY_BUFFER_FLOAT_COUNT) {
    throw new RangeError(
      `Telemetry buffer requires at least ${TELEMETRY_BUFFER_FLOAT_COUNT} floats, got ${out.length}`,
    );
  }
  out[TelemetryBufferOffset.Tick] = snapshot.tick;
  out[TelemetryBufferOffset.PosX] = snapshot.pose.position.x;
  out[TelemetryBufferOffset.PosY] = snapshot.pose.position.y;
  out[TelemetryBufferOffset.PosZ] = snapshot.pose.position.z;
  out[TelemetryBufferOffset.QuatX] = snapshot.pose.rotation.x;
  out[TelemetryBufferOffset.QuatY] = snapshot.pose.rotation.y;
  out[TelemetryBufferOffset.QuatZ] = snapshot.pose.rotation.z;
  out[TelemetryBufferOffset.QuatW] = snapshot.pose.rotation.w;
  out[TelemetryBufferOffset.YawRad] = snapshot.pose.yawRad;
  out[TelemetryBufferOffset.VelX] = snapshot.linearVelocity.x;
  out[TelemetryBufferOffset.VelY] = snapshot.linearVelocity.y;
  out[TelemetryBufferOffset.VelZ] = snapshot.linearVelocity.z;
  out[TelemetryBufferOffset.SpeedMps] = snapshot.speedMps;
  out[TelemetryBufferOffset.SpeedKph] = snapshot.speedKph;
  out[TelemetryBufferOffset.EngineRpm] = snapshot.engineRpm;
  out[TelemetryBufferOffset.Stalled] = snapshot.stalled ? 1 : 0;
  out[TelemetryBufferOffset.ClutchEngagement] = snapshot.clutchEngagement;
  out[TelemetryBufferOffset.ClutchBiteIntensity] = snapshot.clutchBiteIntensity;
  out[TelemetryBufferOffset.SteerAngleRad] = snapshot.steerAngleRad;
  out[TelemetryBufferOffset.SlopeGradeRatio] = snapshot.slopeGradeRatio;
  out[TelemetryBufferOffset.RollbackMeters] = snapshot.rollbackMeters;
  out[TelemetryBufferOffset.HandbrakeEngaged] = snapshot.handbrakeEngaged ? 1 : 0;
  out[TelemetryBufferOffset.StepMs] = snapshot.stepMs;
  return out;
}

export function decodeTelemetryFromBuffer(buf: Float32Array): CompactTelemetrySnapshot {
  if (buf.length < TELEMETRY_BUFFER_FLOAT_COUNT) {
    throw new RangeError(
      `Telemetry buffer requires at least ${TELEMETRY_BUFFER_FLOAT_COUNT} floats, got ${buf.length}`,
    );
  }
  return {
    tick: Math.round(buf[TelemetryBufferOffset.Tick] ?? 0),
    pose: {
      position: {
        x: buf[TelemetryBufferOffset.PosX] ?? 0,
        y: buf[TelemetryBufferOffset.PosY] ?? 0,
        z: buf[TelemetryBufferOffset.PosZ] ?? 0,
      },
      rotation: {
        x: buf[TelemetryBufferOffset.QuatX] ?? 0,
        y: buf[TelemetryBufferOffset.QuatY] ?? 0,
        z: buf[TelemetryBufferOffset.QuatZ] ?? 0,
        w: buf[TelemetryBufferOffset.QuatW] ?? 1,
      },
      yawRad: buf[TelemetryBufferOffset.YawRad] ?? 0,
    },
    linearVelocity: {
      x: buf[TelemetryBufferOffset.VelX] ?? 0,
      y: buf[TelemetryBufferOffset.VelY] ?? 0,
      z: buf[TelemetryBufferOffset.VelZ] ?? 0,
    },
    speedMps: buf[TelemetryBufferOffset.SpeedMps] ?? 0,
    speedKph: buf[TelemetryBufferOffset.SpeedKph] ?? 0,
    engineRpm: buf[TelemetryBufferOffset.EngineRpm] ?? 0,
    stalled: (buf[TelemetryBufferOffset.Stalled] ?? 0) >= 0.5,
    clutchEngagement: buf[TelemetryBufferOffset.ClutchEngagement] ?? 0,
    clutchBiteIntensity: buf[TelemetryBufferOffset.ClutchBiteIntensity] ?? 0,
    steerAngleRad: buf[TelemetryBufferOffset.SteerAngleRad] ?? 0,
    slopeGradeRatio: buf[TelemetryBufferOffset.SlopeGradeRatio] ?? 0,
    rollbackMeters: buf[TelemetryBufferOffset.RollbackMeters] ?? 0,
    handbrakeEngaged: (buf[TelemetryBufferOffset.HandbrakeEngaged] ?? 0) >= 0.5,
    stepMs: buf[TelemetryBufferOffset.StepMs] ?? 0,
  };
}

export type PhysicsWorkerRequest =
  | {
      readonly type: 'init';
      readonly vehicleSpecId: VehicleArchetypeId;
      readonly spawn?: SpawnPose;
      readonly resetEpoch?: number;
    }
  | {
      readonly type: 'set_vehicle';
      readonly vehicleSpecId: VehicleArchetypeId;
      readonly spawn?: SpawnPose;
      readonly resetEpoch?: number;
    }
  | { readonly type: 'control'; readonly frame: ControlFrame }
  | { readonly type: 'set_paused'; readonly paused: boolean }
  | { readonly type: 'reset'; readonly spawn?: SpawnPose; readonly resetEpoch?: number }
  | { readonly type: 'stop' };

export type PhysicsWorkerResponse =
  | {
      readonly type: 'ready';
      readonly engine: 'rapier3d-compat';
      readonly fixedHz: 60;
      readonly vehicleSpecId: VehicleArchetypeId;
      readonly resetEpoch?: number;
    }
  | {
      readonly type: 'telemetry';
      readonly timestampMs: number;
      readonly buffer: Float32Array;
      readonly gear?: GearPosition;
      readonly wheelSpinRad?: number;
      readonly frontWheelSteerRad?: readonly [number, number];
      readonly resetEpoch?: number;
    }
  | {
      readonly type: 'haptic';
      readonly command: HapticClutchCommand;
      readonly resetEpoch?: number;
    }
  | {
      readonly type: 'error';
      readonly message: string;
    };
