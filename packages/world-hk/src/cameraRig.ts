import type {
  CameraMode,
  ExamMode,
  GlanceDirection,
  GlanceObservationEvent,
  VehicleSpec,
} from '@hk-drive/contracts';
import * as THREE from 'three';

const MOCK_EXAM_MODES: ReadonlySet<ExamMode> = new Set([
  'mock_part_b',
  'mock_part_c',
  'mock_combined',
]);

/**
 * Top-Down / Chase cameras are strictly locked off in all Mock Exam modes (DRV-005 / PRD §3.3).
 */
export function isCameraModeAllowed(cameraMode: CameraMode, examMode: ExamMode): boolean {
  if (MOCK_EXAM_MODES.has(examMode)) {
    return cameraMode === 'cockpit';
  }
  return true;
}

export function resolveAllowedCameraMode(requested: CameraMode, examMode: ExamMode): CameraMode {
  return isCameraModeAllowed(requested, examMode) ? requested : 'cockpit';
}

export const BLIND_SPOT_GLANCE_DEG = 120;
export const BLIND_SPOT_GLANCE_RAD = (BLIND_SPOT_GLANCE_DEG * Math.PI) / 180;
export const MAX_HEAD_LOOK_DEG = 125;
export const LEFT_WING_MIRROR_YAW_DEG = 64;
export const RIGHT_WING_MIRROR_YAW_DEG = -42;
export const GLANCE_VERIFIED_THRESHOLD_DEG = 95;
export const GLANCE_VERIFIED_MIN_HOLD_MS = 180;

interface ActiveGlanceTracker {
  direction: Exclude<GlanceDirection, 'center'>;
  startedAtMs: number;
  reachedThresholdAtMs: number | null;
  peakYawDeg: number;
}

export interface CockpitCameraState {
  readonly examMode: ExamMode;
  readonly cameraMode: CameraMode;
  readonly targetGlance: GlanceDirection;
  readonly currentGlanceYawDeg: number;
  readonly lastVerifiedGlance: GlanceObservationEvent | null;
}

/**
 * Manages RHD Cockpit / Chase / Top-Down camera transforms, strict Mock Exam camera locking,
 * smooth 120° Left/Right blind-spot glance interpolation, and verified glance-event logging
 * consumed by DRV-009 Part B/C observation evaluators.
 */
export class CockpitCameraController {
  private examMode: ExamMode;
  private cameraMode: CameraMode;
  private targetGlance: GlanceDirection = 'center';
  private freeLookYawRad = 0;
  private currentYawRad = 0;
  private activeGlance: ActiveGlanceTracker | null = null;
  private readonly verifiedHistory: GlanceObservationEvent[] = [];
  private readonly onGlanceEvent?: (event: GlanceObservationEvent) => void;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();

  constructor(options?: {
    examMode?: ExamMode;
    cameraMode?: CameraMode;
    onGlanceEvent?: (event: GlanceObservationEvent) => void;
  }) {
    this.examMode = options?.examMode ?? 'guided';
    this.cameraMode = resolveAllowedCameraMode(options?.cameraMode ?? 'cockpit', this.examMode);
    if (options?.onGlanceEvent) {
      this.onGlanceEvent = options.onGlanceEvent;
    }
  }

  setExamMode(nextExamMode: ExamMode): CameraMode {
    this.examMode = nextExamMode;
    this.cameraMode = resolveAllowedCameraMode(this.cameraMode, this.examMode);
    return this.cameraMode;
  }

  /**
   * Attempts to change camera mode. Returns the effective camera mode (always 'cockpit' in Mock Exam).
   */
  requestCameraMode(requested: CameraMode): CameraMode {
    this.cameraMode = resolveAllowedCameraMode(requested, this.examMode);
    return this.cameraMode;
  }

  setGlance(direction: GlanceDirection, nowMs: number): void {
    if (direction === this.targetGlance) {
      return;
    }
    // If ending an active left/right glance, finalize its observation event
    if (this.activeGlance && direction !== this.activeGlance.direction) {
      this.finalizeActiveGlance(nowMs);
    }
    this.targetGlance = direction;
    if (direction !== 'center') {
      this.activeGlance = {
        direction,
        startedAtMs: nowMs,
        reachedThresholdAtMs: null,
        peakYawDeg: Math.abs((this.currentYawRad * 180) / Math.PI),
      };
    }
  }

  /**
   * Sets continuous cockpit head-look yaw in degrees (+left, -right, clamped to ±125°).
   * Allows learners to drag smoothly to the real 3D Left Wing Mirror (~+64°) or backseat window (~+120°),
   * and quick-swipe back to 0° center.
   */
  setTargetYawDeg(yawDeg: number, nowMs: number): void {
    const clampedDeg = Math.max(-MAX_HEAD_LOOK_DEG, Math.min(MAX_HEAD_LOOK_DEG, yawDeg));
    this.freeLookYawRad = (clampedDeg * Math.PI) / 180;
    if (Math.abs(clampedDeg) < 1 && this.targetGlance === 'center' && this.activeGlance) {
      this.finalizeActiveGlance(nowMs);
    }
  }

  getTargetYawDeg(): number {
    if (this.targetGlance === 'left') return BLIND_SPOT_GLANCE_DEG;
    if (this.targetGlance === 'right') return -BLIND_SPOT_GLANCE_DEG;
    return (this.freeLookYawRad * 180) / Math.PI;
  }

  private finalizeActiveGlance(nowMs: number): void {
    if (!this.activeGlance) {
      return;
    }
    const g = this.activeGlance;
    this.activeGlance = null;

    const reachedAt = g.reachedThresholdAtMs ?? nowMs;
    const holdDurationMs = g.reachedThresholdAtMs !== null ? Math.max(0, nowMs - reachedAt) : 0;
    const verified =
      g.peakYawDeg >= GLANCE_VERIFIED_THRESHOLD_DEG &&
      holdDurationMs >= GLANCE_VERIFIED_MIN_HOLD_MS;

    const event: GlanceObservationEvent = {
      direction: g.direction,
      startedAtMs: g.startedAtMs,
      reachedThresholdAtMs: reachedAt,
      endedAtMs: nowMs,
      durationMs: Math.max(0, nowMs - g.startedAtMs),
      peakYawDeg: g.peakYawDeg,
      verified,
    };

    if (verified) {
      this.verifiedHistory.push(event);
      if (this.verifiedHistory.length > 50) {
        this.verifiedHistory.shift();
      }
    }
    this.onGlanceEvent?.(event);
  }

  /**
   * Advances smooth cockpit head-look / 120° blind-spot interpolation and threshold tracking.
   */
  stepGlance(dtSec: number, nowMs: number): number {
    // Canonical right-handed +Y CCW: left = +deg, right = -deg
    const targetRad =
      this.targetGlance === 'left'
        ? BLIND_SPOT_GLANCE_RAD
        : this.targetGlance === 'right'
          ? -BLIND_SPOT_GLANCE_RAD
          : this.freeLookYawRad;

    // Fast, smooth exponential damping (~65 ms time constant -> reaches 95° in ~105 ms)
    const alpha = 1 - Math.exp(-Math.max(dtSec, 0) / 0.065);
    this.currentYawRad += (targetRad - this.currentYawRad) * alpha;

    const signedDeg = (this.currentYawRad * 180) / Math.PI;
    const absDeg = Math.abs(signedDeg);

    // Track continuous drag-to-look blind-spot checks symmetrically with discrete glances
    if (this.targetGlance === 'center') {
      if (absDeg >= 25) {
        const dir: Exclude<GlanceDirection, 'center'> = signedDeg > 0 ? 'left' : 'right';
        if (this.activeGlance && this.activeGlance.direction !== dir) {
          this.finalizeActiveGlance(nowMs);
        }
        if (!this.activeGlance) {
          this.activeGlance = {
            direction: dir,
            startedAtMs: nowMs,
            reachedThresholdAtMs: null,
            peakYawDeg: absDeg,
          };
        }
      } else if (absDeg < 15 && this.activeGlance) {
        this.finalizeActiveGlance(nowMs);
      }
    }

    if (this.activeGlance) {
      // Track peak yaw only when rotated in the intended direction
      const matchesDir =
        (this.activeGlance.direction === 'left' && signedDeg > 0) ||
        (this.activeGlance.direction === 'right' && signedDeg < 0);
      if (matchesDir) {
        if (absDeg > this.activeGlance.peakYawDeg) {
          this.activeGlance.peakYawDeg = absDeg;
        }
        if (
          this.activeGlance.reachedThresholdAtMs === null &&
          absDeg >= GLANCE_VERIFIED_THRESHOLD_DEG
        ) {
          this.activeGlance.reachedThresholdAtMs = nowMs;
        }
      }
    }

    return this.currentYawRad;
  }

  /**
   * Applies the active camera mode (cockpit / chase / topDown) to the main Three.js camera.
   */
  applyToCamera(
    camera: THREE.PerspectiveCamera,
    vehicleRoot: THREE.Object3D,
    spec: VehicleSpec,
  ): void {
    vehicleRoot.updateMatrixWorld(true);
    vehicleRoot.getWorldQuaternion(this.tmpQuat);

    if (this.cameraMode === 'cockpit') {
      const eye = spec.driverEyeOffsetLocal;
      // Natural automotive seat pullback (+0.12m) at 0° forward, plus realistic torso lean
      // toward the center console when looking left so the real OEM 3D left wing mirror is
      // clear and unobstructed past the passenger A-pillar.
      const leftMirrorRad = (LEFT_WING_MIRROR_YAW_DEG * Math.PI) / 180;
      const leftLeanFrac = Math.min(1, Math.max(0, this.currentYawRad / leftMirrorRad));
      const rightLeanFrac = Math.min(1, Math.max(0, -this.currentYawRad / BLIND_SPOT_GLANCE_RAD));
      const leanX = -leftLeanFrac * 0.14 + rightLeanFrac * 0.08;
      const leanZ = 0.12 - Math.max(leftLeanFrac, rightLeanFrac) * 0.08;

      this.tmpEye.set(eye.x + leanX, eye.y, eye.z + leanZ).applyMatrix4(vehicleRoot.matrixWorld);

      // Look direction rotated by currentYawRad around local +Y from forward (-Z), slight natural downward pitch
      const localLookX = -Math.sin(this.currentYawRad) * 10;
      const localLookZ = -Math.cos(this.currentYawRad) * 10;
      this.tmpLook
        .set(eye.x + leanX + localLookX, eye.y - 0.72, eye.z + leanZ + localLookZ)
        .applyMatrix4(vehicleRoot.matrixWorld);

      this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat);
      camera.position.copy(this.tmpEye);
      camera.up.copy(this.tmpUp);
      camera.lookAt(this.tmpLook);
      return;
    }

    if (this.cameraMode === 'chase') {
      this.tmpEye
        .set(0, spec.heightM + 1.42, spec.lengthM * 0.5 + 4.15)
        .applyMatrix4(vehicleRoot.matrixWorld);
      this.tmpLook.set(0, spec.heightM * 0.62, -2.5).applyMatrix4(vehicleRoot.matrixWorld);
      camera.position.copy(this.tmpEye);
      camera.up.set(0, 1, 0);
      camera.lookAt(this.tmpLook);
      return;
    }

    // Top-Down orthographic-style tactical view (Guided / Free Drive only)
    this.tmpEye.set(0, 18.5, 0.5).applyMatrix4(vehicleRoot.matrixWorld);
    this.tmpLook.set(0, 0, 0).applyMatrix4(vehicleRoot.matrixWorld);
    // Align top of screen with vehicle forward heading (-Z local)
    this.tmpForward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
    this.tmpForward.y = 0;
    if (this.tmpForward.lengthSq() > 1e-4) {
      this.tmpForward.normalize();
    } else {
      this.tmpForward.set(0, 0, -1);
    }
    camera.position.copy(this.tmpEye);
    camera.up.copy(this.tmpForward);
    camera.lookAt(this.tmpLook);
  }

  getVerifiedGlances(): readonly GlanceObservationEvent[] {
    return this.verifiedHistory;
  }

  /**
   * Returns true if a verified blind-spot glance in `direction` is currently active
   * (already past threshold + min hold) or completed within `windowMs`.
   */
  hasRecentVerifiedGlance(
    direction: Exclude<GlanceDirection, 'center'>,
    nowMs: number,
    windowMs = 4000,
  ): boolean {
    if (
      this.activeGlance &&
      this.activeGlance.direction === direction &&
      this.activeGlance.reachedThresholdAtMs !== null &&
      nowMs - this.activeGlance.reachedThresholdAtMs >= GLANCE_VERIFIED_MIN_HOLD_MS
    ) {
      return true;
    }
    for (let i = this.verifiedHistory.length - 1; i >= 0; i -= 1) {
      const evt = this.verifiedHistory[i];
      if (!evt) continue;
      if (nowMs - evt.endedAtMs > windowMs) {
        break;
      }
      if (evt.direction === direction && evt.verified) {
        return true;
      }
    }
    return false;
  }

  getState(): CockpitCameraState {
    return {
      examMode: this.examMode,
      cameraMode: this.cameraMode,
      targetGlance: this.targetGlance,
      currentGlanceYawDeg: (this.currentYawRad * 180) / Math.PI,
      lastVerifiedGlance: this.verifiedHistory[this.verifiedHistory.length - 1] ?? null,
    };
  }
}
