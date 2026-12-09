import * as THREE from 'three';
import { RENDER_LAYER_MIRROR } from './spec.js';
import type { MirrorSlotId, VehicleRigHandle } from './vehicleBuilder.js';

export type GpuTier = 'low' | 'mid' | 'high';
export type MirrorCadenceMode = 'all_30hz' | 'staggered' | 'throttled_staggered';

export interface GpuTierProfile {
  readonly tier: GpuTier;
  readonly mirrorWidth: number;
  readonly mirrorHeight: number;
  readonly maxDpr: number;
  readonly baseCadence: Exclude<MirrorCadenceMode, 'throttled_staggered'>;
  readonly enableShadows: boolean;
}

/**
 * Hard GPU-tier budgets per ARCHITECTURE.md §3:
 * - low: 192x96 mirrors, DPR <= 1.5, staggered 1 mirror/frame, no shadows
 * - mid: 256x128 mirrors, DPR <= 1.5, staggered 1 mirror/frame, no shadows
 * - high (desktop): 512x256 mirrors, DPR <= 2.0, 30 Hz all-3 mirrors, single shadow cascade
 */
export const GPU_TIER_PROFILES: Readonly<Record<GpuTier, GpuTierProfile>> = {
  low: {
    tier: 'low',
    mirrorWidth: 192,
    mirrorHeight: 96,
    maxDpr: 1.5,
    baseCadence: 'staggered',
    enableShadows: false,
  },
  mid: {
    tier: 'mid',
    mirrorWidth: 256,
    mirrorHeight: 128,
    maxDpr: 1.5,
    baseCadence: 'staggered',
    enableShadows: false,
  },
  high: {
    tier: 'high',
    mirrorWidth: 512,
    mirrorHeight: 256,
    maxDpr: 2.0,
    baseCadence: 'all_30hz',
    enableShadows: true,
  },
};

export interface GpuDetectionHints {
  readonly isMobileUa?: boolean;
  readonly hardwareConcurrency?: number;
  readonly rendererString?: string;
}

export function detectGpuTier(hints?: GpuDetectionHints): GpuTier {
  const isMobile =
    hints?.isMobileUa ??
    (typeof navigator !== 'undefined' &&
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));
  const renderer = (hints?.rendererString ?? '').toLowerCase();
  const cores =
    hints?.hardwareConcurrency ??
    (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4);

  if (renderer.includes('mali-g5') || renderer.includes('mali-t') || renderer.includes('adreno (tm) 5')) {
    return 'low';
  }
  if (isMobile) {
    return cores <= 4 ? 'low' : 'mid';
  }
  if (renderer.includes('swiftshader') || renderer.includes('llvmpipe')) {
    return 'low';
  }
  return 'high';
}

export const THERMAL_P95_TRIGGER_MS = 20.0;
export const THERMAL_P95_RECOVER_MS = 15.0;
const MIRROR_ORDER: readonly MirrorSlotId[] = ['rearview', 'leftWing', 'rightWing'];

export interface MirrorSchedulerStatus {
  readonly tier: GpuTier;
  readonly activeCadence: MirrorCadenceMode;
  readonly thermalThrottled: boolean;
  readonly rollingP95FrameMs: number;
  readonly recommendedMaxDpr: number;
}

/**
 * Pure adaptive mirror cadence & thermal-throttle state machine (ARCHITECTURE.md §3).
 * Unit-testable without WebGL.
 */
export class MirrorCadenceScheduler {
  private readonly profile: GpuTierProfile;
  private readonly frameWindowMs: number[] = [];
  private readonly maxWindowSize: number;
  private thermalThrottled = false;
  private coolFrameStreak = 0;
  private lastAllUpdateMs = -Infinity;
  private staggerIndex = 0;
  private frameCounter = 0;

  constructor(tier: GpuTier, windowSize = 60) {
    this.profile = GPU_TIER_PROFILES[tier];
    this.maxWindowSize = Math.max(10, windowSize);
  }

  recordFrameTime(frameDeltaMs: number): void {
    const clamped = Math.min(Math.max(frameDeltaMs, 0.1), 250);
    this.frameWindowMs.push(clamped);
    if (this.frameWindowMs.length > this.maxWindowSize) {
      this.frameWindowMs.shift();
    }

    if (this.frameWindowMs.length >= Math.min(20, this.maxWindowSize)) {
      const p95 = this.getRollingP95FrameMs();
      if (!this.thermalThrottled && p95 > THERMAL_P95_TRIGGER_MS) {
        this.thermalThrottled = true;
        this.coolFrameStreak = 0;
      } else if (this.thermalThrottled) {
        if (p95 < THERMAL_P95_RECOVER_MS) {
          this.coolFrameStreak += 1;
          if (this.coolFrameStreak >= 30) {
            this.thermalThrottled = false;
            this.coolFrameStreak = 0;
          }
        } else {
          this.coolFrameStreak = 0;
        }
      }
    }
  }

  getRollingP95FrameMs(): number {
    if (this.frameWindowMs.length === 0) {
      return 16.67;
    }
    const sorted = [...this.frameWindowMs].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return sorted[idx] ?? 16.67;
  }

  getActiveCadence(): MirrorCadenceMode {
    if (this.profile.baseCadence === 'all_30hz') {
      return this.thermalThrottled ? 'staggered' : 'all_30hz';
    }
    return this.thermalThrottled ? 'throttled_staggered' : 'staggered';
  }

  getRecommendedMaxDpr(): number {
    if (!this.thermalThrottled) {
      return this.profile.maxDpr;
    }
    return this.profile.tier === 'high' ? 1.5 : 1.0;
  }

  getStatus(): MirrorSchedulerStatus {
    return {
      tier: this.profile.tier,
      activeCadence: this.getActiveCadence(),
      thermalThrottled: this.thermalThrottled,
      rollingP95FrameMs: this.getRollingP95FrameMs(),
      recommendedMaxDpr: this.getRecommendedMaxDpr(),
    };
  }

  /**
   * Returns which mirror(s) should render on this animation frame.
   */
  selectMirrorsToUpdate(nowMs: number, frameDeltaMs: number): readonly MirrorSlotId[] {
    this.recordFrameTime(frameDeltaMs);
    this.frameCounter += 1;

    const cadence = this.getActiveCadence();
    if (cadence === 'all_30hz') {
      // 30 Hz cadence (~33.33 ms interval)
      if (nowMs - this.lastAllUpdateMs >= 33.0) {
        this.lastAllUpdateMs = nowMs;
        return MIRROR_ORDER;
      }
      return [];
    }

    if (cadence === 'throttled_staggered' && this.frameCounter % 2 !== 0) {
      return [];
    }

    const slot = MIRROR_ORDER[this.staggerIndex % MIRROR_ORDER.length] ?? 'rearview';
    this.staggerIndex = (this.staggerIndex + 1) % MIRROR_ORDER.length;
    return [slot];
  }
}

/**
 * Manages the 3 offscreen THREE.WebGLRenderTarget mirrors (Rearview + Left/Right Wing)
 * with strict mirror culling layer (RENDER_LAYER_MIRROR only) and adaptive cadence.
 */
export class MirrorRenderRig {
  readonly profile: GpuTierProfile;
  readonly scheduler: MirrorCadenceScheduler;
  readonly targets: Readonly<Record<MirrorSlotId, THREE.WebGLRenderTarget>>;
  readonly cameras: Readonly<Record<MirrorSlotId, THREE.PerspectiveCamera>>;

  private vehicleRig: VehicleRigHandle;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpWorldLookAt = new THREE.Vector3();
  private readonly tmpWorldUp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(tier: GpuTier, vehicleRig: VehicleRigHandle) {
    this.profile = GPU_TIER_PROFILES[tier];
    this.scheduler = new MirrorCadenceScheduler(tier);
    this.vehicleRig = vehicleRig;

    const aspect = this.profile.mirrorWidth / this.profile.mirrorHeight;
    const createTarget = () =>
      new THREE.WebGLRenderTarget(this.profile.mirrorWidth, this.profile.mirrorHeight, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
        generateMipmaps: false,
      });

    const createMirrorCamera = (fovDeg: number) => {
      const cam = new THREE.PerspectiveCamera(fovDeg, aspect, 0.15, 300);
      // STRICT MIRROR CULLING LAYER: render ONLY road, markings, cones, kerbs, railings, vehicles, sky dome
      cam.layers.set(RENDER_LAYER_MIRROR);
      return cam;
    };

    this.targets = {
      rearview: createTarget(),
      leftWing: createTarget(),
      rightWing: createTarget(),
    };

    this.cameras = {
      rearview: createMirrorCamera(vehicleRig.mirrors.rearview.fovDeg),
      leftWing: createMirrorCamera(vehicleRig.mirrors.leftWing.fovDeg),
      rightWing: createMirrorCamera(vehicleRig.mirrors.rightWing.fovDeg),
    };

    this.bindTexturesToVehicle(vehicleRig);
  }

  private bindTexturesToVehicle(rig: VehicleRigHandle): void {
    for (const slot of MIRROR_ORDER) {
      const mount = rig.mirrors[slot];
      mount.screenMaterial.map = this.targets[slot].texture;
      mount.screenMaterial.needsUpdate = true;
      this.cameras[slot].fov = mount.fovDeg;
      this.cameras[slot].updateProjectionMatrix();
    }
  }

  rebindVehicle(nextRig: VehicleRigHandle): void {
    this.vehicleRig = nextRig;
    this.bindTexturesToVehicle(nextRig);
  }

  /**
   * Renders the scheduled mirror(s) into their offscreen WebGLRenderTargets.
   * Skips mirror rendering completely if the user is not in cockpit view (saving GPU budget!).
   */
  update(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    nowMs: number,
    frameDeltaMs: number,
    inCockpit: boolean,
  ): readonly MirrorSlotId[] {
    const slots = this.scheduler.selectMirrorsToUpdate(nowMs, frameDeltaMs);
    if (!inCockpit || slots.length === 0) {
      return [];
    }

    this.vehicleRig.root.updateMatrixWorld(true);
    this.vehicleRig.root.getWorldQuaternion(this.tmpQuat);
    this.tmpWorldUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);

    // Disable shadow maps during mirror passes to stay within <= 3.5 ms budget
    const prevShadowsEnabled = renderer.shadowMap.enabled;
    const prevTarget = renderer.getRenderTarget();
    renderer.shadowMap.enabled = false;

    try {
      for (const slot of slots) {
        const mount = this.vehicleRig.mirrors[slot];
        const cam = this.cameras[slot];

        this.tmpWorldPos
          .set(
            mount.cameraLocalPosition.x,
            mount.cameraLocalPosition.y,
            mount.cameraLocalPosition.z,
          )
          .applyMatrix4(this.vehicleRig.root.matrixWorld);

        this.tmpWorldLookAt
          .set(mount.cameraLocalLookAt.x, mount.cameraLocalLookAt.y, mount.cameraLocalLookAt.z)
          .applyMatrix4(this.vehicleRig.root.matrixWorld);

        cam.position.copy(this.tmpWorldPos);
        cam.up.copy(this.tmpWorldUp);
        cam.lookAt(this.tmpWorldLookAt);
        cam.updateMatrixWorld(true);

        renderer.setRenderTarget(this.targets[slot]);
        renderer.clear();
        renderer.render(scene, cam);
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.shadowMap.enabled = prevShadowsEnabled;
    }

    return slots;
  }

  dispose(): void {
    for (const slot of MIRROR_ORDER) {
      this.targets[slot].dispose();
    }
  }
}
