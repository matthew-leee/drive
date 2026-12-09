import RAPIER from '@dimforge/rapier3d-compat';
import {
  PHASE1_VEHICLE_SPECS,
  TELEMETRY_BUFFER_FLOAT_COUNT,
  encodeTelemetryToBuffer,
  type CompactTelemetrySnapshot,
  type ControlFrame,
  type GearPosition,
  type HapticClutchCommand,
  type Quat,
  type SpawnPose,
  type TelemetryFrame,
  type VehicleArchetypeId,
  type VehicleSpec,
  type WheelTelemetry,
} from '@hk-drive/contracts';
import {
  PART_B_YARD_SPEC,
  computeDirectionalGradeRatio,
  samplePartBYardSurface,
  type PartBYardSpec,
} from '@hk-drive/world-hk/spec';
import {
  createInitialDrivetrainState,
  stepDrivetrain,
  type DrivetrainState,
} from './drivetrain.js';
import { HapticClutchEmitter } from './hapticsEmitter.js';
import { computeAckermannSteering } from './steering.js';

export const FIXED_PHYSICS_HZ = 60 as const;
export const FIXED_TIMESTEP_SEC = 1 / FIXED_PHYSICS_HZ;

const GRAVITY_MPS2 = 9.81;
const ROLLING_RESISTANCE_COEFF = 0.014;
const AERO_DRAG_COEFF = 0.42;
const WHEEL_RADIUS_NOMINAL_M = 0.33;

let rapierInitPromise: Promise<void> | null = null;

export function ensureRapierInitialized(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().catch((err: unknown) => {
      rapierInitPromise = null;
      throw err;
    });
  }
  return rapierInitPromise;
}

/**
 * Composes canonical YXZ orientation quaternion (yaw around +Y, then pitch around local +X).
 * Positive pitch lifts the vehicle's forward nose (-Z) upward.
 */
export function yawPitchToQuat(yawRad: number, pitchRad: number): Quat {
  const hy = yawRad * 0.5;
  const hp = pitchRad * 0.5;
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);
  const cp = Math.cos(hp);
  const sp = Math.sin(hp);
  return {
    x: cy * sp,
    y: sy * cp,
    z: -sy * sp,
    w: cy * cp,
  };
}

function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

interface RollbackAnchor {
  readonly x: number;
  readonly z: number;
  readonly forwardX: number;
  readonly forwardZ: number;
}

export interface VehicleStepOutput {
  readonly telemetry: TelemetryFrame;
  readonly compact: CompactTelemetrySnapshot;
  readonly hapticCommand: HapticClutchCommand | null;
  readonly frontWheelSteerRad: readonly [number, number];
  readonly wheelSpinRad: number;
}

/**
 * Fixed 60 Hz Rapier3D WASM vehicle physics simulation (DRV-004).
 * Supports:
 * - All Phase 1 archetypes with exact numeric turning circles (4.9m-5.5m)
 * - 1A / 2A Automatic creep torque & P/R/N/D gear gating (no stalling)
 * - 1 / 2 Manual clutch bite-point model (吊極力子), RPM lugging, stall & starter restart
 * - Continuous Part B Yard 15% slope ramp physics & exact hill rollback tracking
 * - Throttled 15-20 Hz HapticClutchCommand emission
 */
export class VehicleSimulation {
  private readonly world: RAPIER.World;
  private readonly yardSpec: PartBYardSpec;
  private vehicleBody: RAPIER.RigidBody;
  private spec: VehicleSpec;
  private drivetrain: DrivetrainState;
  private readonly hapticsEmitter = new HapticClutchEmitter(18);

  private currentSpawn: SpawnPose;
  private latestControl: ControlFrame | null = null;
  private tickCount = 0;
  private simTimeMs = 0;
  private yawRad = 0;
  private pitchRad = 0;
  private wheelSpinRad = 0;
  private steerSmoothed = 0;
  private rollbackAnchor: RollbackAnchor | null = null;
  private rollbackMeters = 0;
  private lastStarterPressed = false;
  private lastFrontSteerRad: readonly [number, number] = [0, 0];

  private constructor(
    spec: VehicleSpec,
    yardSpec: PartBYardSpec,
    initialSpawn?: SpawnPose,
  ) {
    this.spec = spec;
    this.yardSpec = yardSpec;
    this.currentSpawn = initialSpawn ?? yardSpec.spawns.free_yard.spawn;
    this.drivetrain = createInitialDrivetrainState(spec);

    this.world = new RAPIER.World({ x: 0, y: -GRAVITY_MPS2, z: 0 });
    this.world.timestep = FIXED_TIMESTEP_SEC;

    this.buildYardStaticColliders();
    this.vehicleBody = this.spawnVehicleBody(this.spec, this.currentSpawn);
  }

  static async create(
    vehicleSpecId: VehicleArchetypeId = 'hatchback_1a',
    options?: {
      readonly spawn?: SpawnPose;
      readonly yardSpec?: PartBYardSpec;
    },
  ): Promise<VehicleSimulation> {
    await ensureRapierInitialized();
    const spec = PHASE1_VEHICLE_SPECS[vehicleSpecId];
    const yardSpec = options?.yardSpec ?? PART_B_YARD_SPEC;
    return new VehicleSimulation(spec, yardSpec, options?.spawn);
  }

  private getChassisHalfHeight(): number {
    return (this.spec.heightM - 0.24) * 0.5;
  }

  private getChassisCenterOffsetY(): number {
    return 0.24 + this.getChassisHalfHeight();
  }

  private buildYardStaticColliders(): void {
    // 1. Flat yard ground slab (top at y = 0)
    const groundBody = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(this.yardSpec.halfWidthX + 8, 0.5, this.yardSpec.halfLengthZ + 8)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min),
      groundBody,
    );

    // 2. Yard perimeter boundary walls so vehicle remains contained inside the compound
    const wallH = 2.0;
    const wallT = 0.5;
    const hw = this.yardSpec.halfWidthX;
    const hl = this.yardSpec.halfLengthZ;
    const wallDefs: readonly [number, number, number, number][] = [
      [0, -hl - wallT, hw + 2, wallT], // North
      [0, hl + wallT, hw + 2, wallT], // South
      [-hw - wallT, 0, wallT, hl + 2], // West
      [hw + wallT, 0, wallT, hl + 2], // East
    ];
    for (const [wx, wz, hx, hz] of wallDefs) {
      const wb = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(wx, wallH, wz));
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, wallH, hz).setRestitution(0.05).setFriction(0.1),
        wb,
      );
    }

    // 3. Ramp embankment side barriers (prevent falling off elevated sides of the 15% ramp)
    const r = this.yardSpec.ramp;
    const rampLen = r.entryStartZ - r.exitEndZ;
    const rampMidZ = (r.entryStartZ + r.exitEndZ) * 0.5;
    for (const sideX of [r.minX - 0.25, r.maxX + 0.25]) {
      const sideBody = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(sideX, r.crestHeightM * 0.5 + 0.8, rampMidZ),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.25, r.crestHeightM * 0.5 + 0.8, rampLen * 0.5 - 0.5)
          .setRestitution(0.05)
          .setFriction(0.1),
        sideBody,
      );
    }
  }

  private spawnVehicleBody(spec: VehicleSpec, spawn: SpawnPose): RAPIER.RigidBody {
    const surface = samplePartBYardSurface(spawn.position.x, spawn.position.z);
    const groundY = Math.max(surface.elevationY, spawn.position.y);
    const grade = computeDirectionalGradeRatio(surface, spawn.yawRad);

    this.yawRad = normalizeAngleRad(spawn.yawRad);
    this.pitchRad = Math.atan(grade);
    this.wheelSpinRad = 0;
    this.steerSmoothed = 0;
    this.rollbackAnchor = null;
    this.rollbackMeters = 0;
    this.lastStarterPressed = false;
    this.lastFrontSteerRad = [0, 0];
    this.hapticsEmitter.reset();

    const q = yawPitchToQuat(this.yawRad, this.pitchRad);
    const centerY = groundY + this.getChassisCenterOffsetY();

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.position.x, centerY, spawn.position.z)
      .setRotation(q)
      .setGravityScale(0) // Vertical ground/slope seating + slope gravity handled explicitly at 60 Hz
      .setLinearDamping(0)
      .setAngularDamping(8.0)
      .enabledRotations(false, true, false); // Keep roll/pitch analytically aligned with road surface

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      spec.widthM * 0.5,
      this.getChassisHalfHeight(),
      spec.lengthM * 0.5,
    )
      .setMass(spec.massKg)
      .setRestitution(0.02)
      .setFriction(0)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);

    this.world.createCollider(colliderDesc, body);
    return body;
  }

  setVehicle(vehicleSpecId: VehicleArchetypeId, spawn?: SpawnPose): void {
    this.spec = PHASE1_VEHICLE_SPECS[vehicleSpecId];
    if (spawn) {
      this.currentSpawn = spawn;
    }
    this.world.removeRigidBody(this.vehicleBody);
    this.drivetrain = createInitialDrivetrainState(this.spec);
    this.latestControl = null;
    this.vehicleBody = this.spawnVehicleBody(this.spec, this.currentSpawn);
    this.tickCount = 0;
    this.simTimeMs = 0;
  }

  reset(spawn?: SpawnPose): void {
    if (spawn) {
      this.currentSpawn = spawn;
    }
    this.setVehicle(this.spec.id, this.currentSpawn);
  }

  applyControl(frame: ControlFrame): void {
    this.latestControl = frame;
  }

  getVehicleSpec(): VehicleSpec {
    return this.spec;
  }

  getGear(): GearPosition {
    return this.drivetrain.gear;
  }

  /**
   * Advances physics by exactly one 60 Hz tick (1/60 s) and returns full telemetry +
   * compact snapshot + throttled 15-20 Hz haptic command.
   */
  stepDetailed(): VehicleStepOutput {
    const stepStartMs = performance.now();
    const dt = FIXED_TIMESTEP_SEC;

    // Rapier forces/torques are persistent across steps unless explicitly cleared.
    this.vehicleBody.resetForces(false);
    this.vehicleBody.resetTorques(false);

    const ctrl = this.latestControl;
    const rawSteer = ctrl ? Math.max(-1, Math.min(1, ctrl.steer)) : 0;
    // Slight steering actuator smoothing prevents instantaneous jump while staying super crisp
    this.steerSmoothed += (rawSteer - this.steerSmoothed) * Math.min(1, dt * 18);
    if (Math.abs(rawSteer - this.steerSmoothed) < 1e-3) {
      this.steerSmoothed = rawSteer;
    }

    const throttle = ctrl ? Math.max(0, Math.min(1, ctrl.throttle)) : 0;
    const brake = ctrl ? Math.max(0, Math.min(1, ctrl.brake)) : 0;
    const clutch = ctrl ? Math.max(0, Math.min(1, ctrl.clutch)) : this.spec.transmission === 'auto' ? 1 : 0;
    // Default handbrake ON before the first ControlFrame arrives so fresh spawns & resets never creep
    const handbrake = ctrl?.handbrake ?? true;
    const requestedGear: GearPosition = ctrl?.gear ?? this.drivetrain.gear;
    const starterNow = ctrl?.ignitionStarter ?? false;
    const starterEdge = starterNow && !this.lastStarterPressed;
    this.lastStarterPressed = starterNow;

    const posBefore = this.vehicleBody.translation();
    const velBefore = this.vehicleBody.linvel();

    const forwardX = -Math.sin(this.yawRad);
    const forwardZ = -Math.cos(this.yawRad);
    const rightX = Math.cos(this.yawRad);
    const rightZ = -Math.sin(this.yawRad);

    // Sample continuous yard/ramp elevation at center, front axle, and rear axle
    const centerSurf = samplePartBYardSurface(posBefore.x, posBefore.z);
    const zFrontOffset = this.spec.lengthM * 0.5 - this.spec.frontOverhangM; // distance forward of midpoint
    const zRearOffset = this.spec.lengthM * 0.5 - this.spec.rearOverhangM; // distance behind midpoint
    const frontSurf = samplePartBYardSurface(
      posBefore.x + forwardX * zFrontOffset,
      posBefore.z + forwardZ * zFrontOffset,
    );
    const rearSurf = samplePartBYardSurface(
      posBefore.x - forwardX * zRearOffset,
      posBefore.z - forwardZ * zRearOffset,
    );

    const slopeGradeRatio = computeDirectionalGradeRatio(centerSurf, this.yawRad);
    const slopeAngleRad = Math.atan(slopeGradeRatio);

    // Current signed longitudinal speed along horizontal heading
    const vForwardBefore = velBefore.x * forwardX + velBefore.z * forwardZ;

    // 1. Drivetrain & Manual Clutch Bite-Point Model
    const driveStep = stepDrivetrain(
      this.drivetrain,
      {
        throttle,
        brake,
        clutch,
        handbrake,
        gear: requestedGear,
        ignitionStarter: starterEdge,
        forwardSpeedMps: vForwardBefore,
        slopeGradeRatio,
        dtSec: dt,
      },
      this.spec,
    );
    this.drivetrain = driveStep.state;

    // 2. Longitudinal Forces (Drive + Slope Gravity + Rolling/Aero Drag + Static/Kinetic Brakes)
    const gravityAlongSlopeN = -this.spec.massKg * GRAVITY_MPS2 * Math.sin(slopeAngleRad);
    const rollingDragN =
      -this.spec.massKg * GRAVITY_MPS2 * ROLLING_RESISTANCE_COEFF * Math.tanh(vForwardBefore * 8);
    const aeroDragN = -AERO_DRAG_COEFF * vForwardBefore * Math.abs(vForwardBefore);
    const netUnbrakedN = driveStep.driveForceN + gravityAlongSlopeN + rollingDragN + aeroDragN;

    const footBrakeCapN = brake * this.spec.massKg * GRAVITY_MPS2 * 1.05;
    const handbrakeCapN = handbrake ? this.spec.massKg * GRAVITY_MPS2 * 0.92 : 0;
    const parkCapN = driveStep.parkHoldActive ? this.spec.massKg * GRAVITY_MPS2 * 1.25 : 0;
    const totalBrakeCapN = footBrakeCapN + handbrakeCapN + parkCapN;

    let vForwardNext: number;
    if (Math.abs(vForwardBefore) < 0.04 && totalBrakeCapN >= Math.abs(netUnbrakedN)) {
      // Coulomb static friction holds the car completely motionless (0.000m creep on 15% slope)
      vForwardNext = 0;
    } else {
      const vAfterDrive = vForwardBefore + (netUnbrakedN / this.spec.massKg) * dt;
      const maxBrakeDv = (totalBrakeCapN / this.spec.massKg) * dt;
      if (Math.abs(vAfterDrive) <= maxBrakeDv) {
        vForwardNext = 0;
      } else {
        vForwardNext = vAfterDrive - Math.sign(vAfterDrive) * maxBrakeDv;
      }
    }

    // 3. Exact Ackermann / Rear-Axle Pivot Turning Kinematics
    const ackermann = computeAckermannSteering(this.steerSmoothed, this.spec);
    this.lastFrontSteerRad = [ackermann.leftWheelRad, ackermann.rightWheelRad];

    const vMid = 0.5 * (vForwardBefore + vForwardNext);
    // Right turn (+rearCurvature) while moving forward (+v) rotates CW around +Y (-yawRate)
    const yawRateRadPerSec = -vMid * ackermann.rearCurvatureRadPerM;
    const midYaw = this.yawRad + 0.5 * yawRateRadPerSec * dt;
    const midFwdX = -Math.sin(midYaw);
    const midFwdZ = -Math.cos(midYaw);
    const midRightX = Math.cos(midYaw);
    const midRightZ = -Math.sin(midYaw);

    // Pivoting about the rear axle (zero rear-axle lateral slip):
    // pos_mid = pos_rear + zRearOffset * fwd => v_mid_lat = -zRearOffset * yawRate
    const midLatPivotVel = -zRearOffset * yawRateRadPerSec;

    // Apply exact tire-constrained horizontal velocity & vertical road-tracking velocity to Rapier body
    // while stepping Rapier so boundary/wall collisions are resolved physically by Rapier3D WASM.
    const nextGroundY = 0.5 * (frontSurf.elevationY + rearSurf.elevationY);
    const targetBodyY = nextGroundY + this.getChassisCenterOffsetY();
    const verticalCorrectVel = (targetBodyY - posBefore.y) / dt;

    // Residual lateral slip at the rear axle damped near-instantaneously by tire grip
    const vRearLatBefore = velBefore.x * rightX + velBefore.z * rightZ + zRearOffset * this.vehicleBody.angvel().y;
    const vLatTotal = midLatPivotVel + vRearLatBefore * 0.05;

    this.vehicleBody.setLinvel(
      {
        x: midFwdX * vForwardNext + midRightX * vLatTotal,
        y: verticalCorrectVel,
        z: midFwdZ * vForwardNext + midRightZ * vLatTotal,
      },
      true,
    );
    this.vehicleBody.setAngvel({ x: 0, y: yawRateRadPerSec, z: 0 }, true);

    this.world.step();

    // Read post-collision Rapier state
    const posAfter = this.vehicleBody.translation();
    const velAfter = this.vehicleBody.linvel();

    this.yawRad = normalizeAngleRad(this.yawRad + yawRateRadPerSec * dt);
    const postFwdX = -Math.sin(this.yawRad);
    const postFwdZ = -Math.cos(this.yawRad);

    // Re-sample ground height and pitch at post-step position so body sits cleanly on 15% ramp
    const postFrontSurf = samplePartBYardSurface(
      posAfter.x + postFwdX * zFrontOffset,
      posAfter.z + postFwdZ * zFrontOffset,
    );
    const postRearSurf = samplePartBYardSurface(
      posAfter.x - postFwdX * zRearOffset,
      posAfter.z - postFwdZ * zRearOffset,
    );
    const postCenterSurf = samplePartBYardSurface(posAfter.x, posAfter.z);
    const postGroundY = 0.5 * (postFrontSurf.elevationY + postRearSurf.elevationY);
    const postPitchRad = Math.atan2(
      postFrontSurf.elevationY - postRearSurf.elevationY,
      this.spec.wheelbaseM,
    );
    this.pitchRad = postPitchRad;

    const finalQuat = yawPitchToQuat(this.yawRad, this.pitchRad);
    this.vehicleBody.setTranslation(
      { x: posAfter.x, y: postGroundY + this.getChassisCenterOffsetY(), z: posAfter.z },
      false,
    );
    this.vehicleBody.setRotation(finalQuat, false);

    // Compute signed speed along road tangent
    const signedFwdSpeed = velAfter.x * postFwdX + velAfter.z * postFwdZ;
    const horizSpeedMps = Math.hypot(velAfter.x, velAfter.z);
    const speedKph = horizSpeedMps * 3.6;

    // Advance wheel rolling angle
    this.wheelSpinRad += (signedFwdSpeed * dt) / WHEEL_RADIUS_NOMINAL_M;

    // 4. Hill Rollback Distance Tracking (ARCHITECTURE.md §5.2)
    const postSlopeGrade = computeDirectionalGradeRatio(postCenterSurf, this.yawRad);
    this.updateRollbackTracker(posAfter.x, posAfter.z, postFwdX, postFwdZ, signedFwdSpeed, postSlopeGrade);

    this.tickCount += 1;
    this.simTimeMs = this.tickCount * FIXED_TIMESTEP_SEC * 1000;
    const stepMs = performance.now() - stepStartMs;

    // 5. Throttled 15-20 Hz Haptic Clutch Command
    const hapticCommand = this.hapticsEmitter.evaluate({
      timestampMs: this.simTimeMs,
      justStalled: driveStep.justStalled,
      biteIntensity: this.drivetrain.clutchBiteIntensity,
      engineRpm: this.drivetrain.engineRpm,
      idleRpm: this.spec.idleRpm,
    });

    const groundPose = {
      position: { x: posAfter.x, y: postGroundY, z: posAfter.z },
      rotation: finalQuat,
      yawRad: this.yawRad,
    };

    const wheels: readonly [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry] = [
      {
        steerAngleRad: ackermann.leftWheelRad,
        spinAngleRad: this.wheelSpinRad,
        grounded: true,
        contactSurface: 'asphalt',
      },
      {
        steerAngleRad: ackermann.rightWheelRad,
        spinAngleRad: this.wheelSpinRad,
        grounded: true,
        contactSurface: 'asphalt',
      },
      {
        steerAngleRad: 0,
        spinAngleRad: this.wheelSpinRad,
        grounded: true,
        contactSurface: 'asphalt',
      },
      {
        steerAngleRad: 0,
        spinAngleRad: this.wheelSpinRad,
        grounded: true,
        contactSurface: 'asphalt',
      },
    ];

    const telemetry: TelemetryFrame = {
      timestampMs: this.simTimeMs,
      tick: this.tickCount,
      pose: groundPose,
      linearVelocity: { x: velAfter.x, y: velAfter.y, z: velAfter.z },
      angularVelocity: { x: 0, y: yawRateRadPerSec, z: 0 },
      speedMps: horizSpeedMps,
      speedKph,
      engineRpm: this.drivetrain.engineRpm,
      stalled: this.drivetrain.stalled,
      gear: this.drivetrain.gear,
      clutchEngagement: this.drivetrain.clutchEngagement,
      clutchBiteIntensity: this.drivetrain.clutchBiteIntensity,
      steerAngleRad: ackermann.centerSteerRad,
      slopeGradeRatio: postSlopeGrade,
      rollbackMeters: this.rollbackMeters,
      handbrakeEngaged: handbrake,
      signal: ctrl?.signal ?? 'off',
      glance: ctrl?.glance ?? 'center',
      wheels,
    };

    const compact: CompactTelemetrySnapshot = {
      tick: telemetry.tick,
      pose: telemetry.pose,
      linearVelocity: telemetry.linearVelocity,
      speedMps: telemetry.speedMps,
      speedKph: telemetry.speedKph,
      engineRpm: telemetry.engineRpm,
      stalled: telemetry.stalled,
      clutchEngagement: telemetry.clutchEngagement,
      clutchBiteIntensity: telemetry.clutchBiteIntensity,
      steerAngleRad: telemetry.steerAngleRad,
      slopeGradeRatio: telemetry.slopeGradeRatio,
      rollbackMeters: telemetry.rollbackMeters,
      handbrakeEngaged: telemetry.handbrakeEngaged,
      stepMs,
    };

    return {
      telemetry,
      compact,
      hapticCommand,
      frontWheelSteerRad: this.lastFrontSteerRad,
      wheelSpinRad: this.wheelSpinRad,
    };
  }

  private updateRollbackTracker(
    x: number,
    z: number,
    forwardX: number,
    forwardZ: number,
    signedFwdSpeed: number,
    slopeGradeRatio: number,
  ): void {
    // Only track unintended rollback when facing uphill and NOT intentionally in Reverse gear
    if (slopeGradeRatio < 0.02 || this.drivetrain.gear === 'R') {
      this.rollbackAnchor = null;
      this.rollbackMeters = 0;
      return;
    }

    if (this.rollbackAnchor === null) {
      if (slopeGradeRatio >= 0.03 && Math.abs(signedFwdSpeed) < 0.06) {
        this.rollbackAnchor = { x, z, forwardX, forwardZ };
        this.rollbackMeters = 0;
      }
      return;
    }

    const dx = x - this.rollbackAnchor.x;
    const dz = z - this.rollbackAnchor.z;
    const signedProgress = dx * this.rollbackAnchor.forwardX + dz * this.rollbackAnchor.forwardZ;

    if (signedProgress < 0) {
      this.rollbackMeters = Math.max(this.rollbackMeters, -signedProgress);
    } else if (signedProgress > 0.35) {
      // Vehicle pulled away cleanly uphill past its stop anchor
      this.rollbackAnchor = null;
      this.rollbackMeters = 0;
    }
  }

  step(): TelemetryFrame {
    return this.stepDetailed().telemetry;
  }

  stepCompact(): CompactTelemetrySnapshot {
    return this.stepDetailed().compact;
  }

  stepToBuffer(out: Float32Array = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT)): {
    readonly buffer: Float32Array;
    readonly detail: VehicleStepOutput;
  } {
    const detail = this.stepDetailed();
    encodeTelemetryToBuffer(detail.compact, out);
    return { buffer: out, detail };
  }

  dispose(): void {
    this.world.free();
  }
}
