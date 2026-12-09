export const WHEEL_MAX_LOCK_DEG = 540;
export const WHEEL_MAX_LOCK_RAD = (WHEEL_MAX_LOCK_DEG * Math.PI) / 180;
export const WHEEL_CENTER_DEADZONE_PX = 14;

/**
 * Wraps an angular delta in radians to the principal interval (-PI, PI].
 * Eliminates the 6 o'clock (+PI / -PI) wraparound snap when dragging continuously around a wheel.
 */
export function wrapToPi(deltaRad: number): number {
  let a = deltaRad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface WheelTrackerOptions {
  /** Maximum steering lock per side in degrees (default 540° = 1.5 full turns). */
  readonly maxLockDeg?: number;
  /** Center deadzone radius in CSS pixels to prevent erratic atan2 flips near hub (default 14px). */
  readonly deadzonePx?: number;
}

export interface WheelDragUpdate {
  /** Normalized steering in [-1, 1] mapped linearly from [-maxLockDeg, +maxLockDeg]. */
  readonly normalizedSteer: number;
  /** Signed cumulative wheel rotation in degrees in [-maxLockDeg, +maxLockDeg]. */
  readonly wheelDeg: number;
  /** True when the pointer is currently inside the center deadzone. */
  readonly inDeadzone: boolean;
}

/**
 * Cumulative ±540° multi-turn steering wheel drag tracker (DRV-041 / UX-P0-01).
 *
 * Replaces stateless `Math.atan2` snapping with continuous delta-accumulated `wrapToPi(theta - prevTheta)`
 * clamped to ±540° (1.5 full turns per side), with a 14px center deadzone and seamless pickup from
 * the wheel's current angle during spring recentering.
 */
export class CumulativeWheelTracker {
  private readonly maxLockRad: number;
  private readonly deadzonePx: number;
  private active = false;
  private pointerId: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private prevAngleRad: number | null = null;
  private accumulatedRad = 0;

  constructor(options?: WheelTrackerOptions) {
    const lockDeg = Math.max(90, options?.maxLockDeg ?? WHEEL_MAX_LOCK_DEG);
    this.maxLockRad = (lockDeg * Math.PI) / 180;
    this.deadzonePx = Math.max(0, options?.deadzonePx ?? WHEEL_CENTER_DEADZONE_PX);
  }

  isActive(): boolean {
    return this.active;
  }

  getPointerId(): number | null {
    return this.pointerId;
  }

  getNormalizedSteer(): number {
    return clamp(this.accumulatedRad / this.maxLockRad, -1, 1);
  }

  getWheelDeg(): number {
    return (this.accumulatedRad * 180) / Math.PI;
  }

  /**
   * Begins a drag session anchored smoothly at `currentNormalizedSteer` so touching
   * the wheel never snaps or jumps, even if caught mid-spring-return.
   */
  beginDrag(
    pointerId: number,
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number,
    currentNormalizedSteer = 0,
  ): WheelDragUpdate {
    this.active = true;
    this.pointerId = pointerId;
    this.centerX = centerX;
    this.centerY = centerY;
    this.accumulatedRad = clamp(currentNormalizedSteer, -1, 1) * this.maxLockRad;

    const dx = clientX - centerX;
    const dy = clientY - centerY;
    const dist = Math.hypot(dx, dy);
    const inDeadzone = dist < this.deadzonePx;
    // 12 o'clock = 0, 3 o'clock = +PI/2, 6 o'clock = +-PI, 9 o'clock = -PI/2
    this.prevAngleRad = inDeadzone ? null : Math.atan2(dx, -dy);

    return {
      normalizedSteer: this.getNormalizedSteer(),
      wheelDeg: this.getWheelDeg(),
      inDeadzone,
    };
  }

  /**
   * Accumulates continuous angular delta using `wrapToPi(theta - prevTheta)`.
   * Returns `null` if pointerId does not match the active drag.
   */
  moveDrag(pointerId: number, clientX: number, clientY: number): WheelDragUpdate | null {
    if (!this.active || this.pointerId !== pointerId) {
      return null;
    }

    const dx = clientX - this.centerX;
    const dy = clientY - this.centerY;
    const dist = Math.hypot(dx, dy);

    if (dist < this.deadzonePx) {
      // Clear anchor inside deadzone so crossing through the hub never induces a 180° jump
      this.prevAngleRad = null;
      return {
        normalizedSteer: this.getNormalizedSteer(),
        wheelDeg: this.getWheelDeg(),
        inDeadzone: true,
      };
    }

    const theta = Math.atan2(dx, -dy);
    if (this.prevAngleRad === null) {
      // Re-anchor smoothly upon leaving deadzone
      this.prevAngleRad = theta;
      return {
        normalizedSteer: this.getNormalizedSteer(),
        wheelDeg: this.getWheelDeg(),
        inDeadzone: false,
      };
    }

    const delta = wrapToPi(theta - this.prevAngleRad);
    this.prevAngleRad = theta;
    this.accumulatedRad = clamp(this.accumulatedRad + delta, -this.maxLockRad, this.maxLockRad);

    return {
      normalizedSteer: this.getNormalizedSteer(),
      wheelDeg: this.getWheelDeg(),
      inDeadzone: false,
    };
  }

  endDrag(pointerId?: number): boolean {
    if (!this.active) {
      return false;
    }
    if (pointerId !== undefined && this.pointerId !== pointerId) {
      return false;
    }
    this.active = false;
    this.pointerId = null;
    this.prevAngleRad = null;
    return true;
  }

  reset(): void {
    this.active = false;
    this.pointerId = null;
    this.prevAngleRad = null;
    this.accumulatedRad = 0;
  }
}
