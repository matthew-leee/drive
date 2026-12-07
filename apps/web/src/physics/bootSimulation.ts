import RAPIER from '@dimforge/rapier3d-compat';
import {
  PHASE1_VEHICLE_SPECS,
  TELEMETRY_BUFFER_FLOAT_COUNT,
  encodeTelemetryToBuffer,
  type CompactTelemetrySnapshot,
  type ControlFrame,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';

export const FIXED_PHYSICS_HZ = 60 as const;
export const FIXED_TIMESTEP_SEC = 1 / FIXED_PHYSICS_HZ;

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

function quatToYawRad(x: number, y: number, z: number, w: number): number {
  const sinyCosp = 2 * (w * y + x * z);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  return Math.atan2(sinyCosp, cosyCosp);
}

/**
 * Minimal Rapier3D WASM 60 Hz vehicle boot simulation (DRV-001 shell).
 * Full drivetrain/clutch/slope physics arrives in DRV-004 (`packages/sim-core`).
 */
export class BootPhysicsSimulation {
  private world: RAPIER.World;
  private vehicleBody: RAPIER.RigidBody;
  private spec: VehicleSpec;
  private tickCount = 0;
  private latestControl: ControlFrame | null = null;

  private constructor(spec: VehicleSpec) {
    this.spec = spec;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_TIMESTEP_SEC;

    // Static ground slab top surface at y = 0
    const groundBodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0);
    const groundBody = this.world.createRigidBody(groundBodyDesc);
    const groundColliderDesc = RAPIER.ColliderDesc.cuboid(120, 0.5, 120).setFriction(0.9);
    this.world.createCollider(groundColliderDesc, groundBody);

    this.vehicleBody = this.spawnVehicleBody(spec);
  }

  static async create(
    vehicleSpecId: VehicleArchetypeId = 'hatchback_1a',
  ): Promise<BootPhysicsSimulation> {
    await ensureRapierInitialized();
    const spec = PHASE1_VEHICLE_SPECS[vehicleSpecId];
    return new BootPhysicsSimulation(spec);
  }

  private spawnVehicleBody(spec: VehicleSpec): RAPIER.RigidBody {
    const halfH = spec.heightM * 0.5;
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, halfH + 0.05, 0)
      .setLinearDamping(0.6)
      .setAngularDamping(2.5);
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      spec.widthM * 0.5,
      halfH,
      spec.lengthM * 0.5,
    )
      .setMass(spec.massKg)
      // Low rolling-resistance placeholder until DRV-004 adds raycast wheels & tire friction.
      .setFriction(0.02)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  setVehicle(vehicleSpecId: VehicleArchetypeId): void {
    this.spec = PHASE1_VEHICLE_SPECS[vehicleSpecId];
    this.world.removeRigidBody(this.vehicleBody);
    this.vehicleBody = this.spawnVehicleBody(this.spec);
    this.tickCount = 0;
  }

  reset(): void {
    this.setVehicle(this.spec.id);
  }

  applyControl(frame: ControlFrame): void {
    this.latestControl = frame;
  }

  step(): CompactTelemetrySnapshot {
    const startMs = performance.now();

    // Rapier forces/torques are persistent across steps unless explicitly cleared.
    this.vehicleBody.resetForces(false);
    this.vehicleBody.resetTorques(false);

    if (this.latestControl) {
      const ctrl = this.latestControl;
      const rot = this.vehicleBody.rotation();
      const yaw = quatToYawRad(rot.x, rot.y, rot.z, rot.w);
      // Forward axis is -Z in canonical coordinates
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const driveDir = ctrl.gear === 'R' ? -1 : ctrl.gear === 'N' || ctrl.gear === 'P' ? 0 : 1;
      const driveForce = ctrl.handbrake ? 0 : ctrl.throttle * 6500 * driveDir;

      // Braking/handbrake opposes current horizontal velocity rather than accelerating backward.
      const velBefore = this.vehicleBody.linvel();
      const horizSpeed = Math.hypot(velBefore.x, velBefore.z);
      const brakeStrength = ctrl.handbrake ? 12000 : ctrl.brake * 9000;
      let brakeFx = 0;
      let brakeFz = 0;
      if (brakeStrength > 0.01 && horizSpeed > 0.05) {
        brakeFx = -(velBefore.x / horizSpeed) * brakeStrength;
        brakeFz = -(velBefore.z / horizSpeed) * brakeStrength;
      }

      const fx = forwardX * driveForce + brakeFx;
      const fz = forwardZ * driveForce + brakeFz;
      if (Math.abs(fx) > 0.01 || Math.abs(fz) > 0.01) {
        this.vehicleBody.addForce({ x: fx, y: 0, z: fz }, true);
      }
      if (Math.abs(ctrl.steer) > 0.01) {
        this.vehicleBody.addTorque({ x: 0, y: -ctrl.steer * 1200, z: 0 }, true);
      }
    }

    this.world.step();
    this.tickCount += 1;

    const pos = this.vehicleBody.translation();
    const rot = this.vehicleBody.rotation();
    const vel = this.vehicleBody.linvel();
    const speedMps = Math.hypot(vel.x, vel.z);
    const speedKph = speedMps * 3.6;
    const yawRad = quatToYawRad(rot.x, rot.y, rot.z, rot.w);
    const stepMs = performance.now() - startMs;

    return {
      tick: this.tickCount,
      pose: {
        position: { x: pos.x, y: pos.y, z: pos.z },
        rotation: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
        yawRad,
      },
      linearVelocity: { x: vel.x, y: vel.y, z: vel.z },
      speedMps,
      speedKph,
      engineRpm: this.spec.idleRpm + (this.latestControl?.throttle ?? 0) * 2400,
      stalled: false,
      clutchEngagement: this.latestControl?.clutch ?? 1,
      clutchBiteIntensity: 0,
      steerAngleRad: (this.latestControl?.steer ?? 0) * this.spec.maxSteerAngleRad,
      slopeGradeRatio: 0,
      rollbackMeters: 0,
      handbrakeEngaged: this.latestControl?.handbrake ?? false,
      stepMs,
    };
  }

  stepToBuffer(out: Float32Array = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT)): Float32Array {
    const snapshot = this.step();
    return encodeTelemetryToBuffer(snapshot, out);
  }

  getVehicleSpec(): VehicleSpec {
    return this.spec;
  }

  dispose(): void {
    this.world.free();
  }
}
