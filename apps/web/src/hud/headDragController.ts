export const HEAD_DRAG_DEG_PER_PX = 0.42;
export const HEAD_MAX_YAW_DEG = 125;
export const QUICK_SWIPE_MIN_PX = 36;
export const QUICK_SWIPE_MAX_MS = 260;
export const QUICK_SWIPE_MIN_VELOCITY_PX_PER_MS = 0.45;
export const QUICK_SWIPE_ENGAGE_YAW_DEG = 8;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface HeadDragReleaseResult {
  readonly targetYawDeg: number;
  readonly recentered: boolean;
}

/**
 * Pure cockpit drag-to-turn + quick-swipe-to-center controller:
 * - Drag left (`dx < 0`): turns head further left proportionally (`0° -> ~64° left mirror -> ~120° backseat window`), holds on release.
 * - Quick swipe right while looking left (`yaw > 0`): returns head smoothly to `0°` forward.
 * - Symmetric for right side (`dx > 0` turns right, quick swipe left returns to `0°`).
 */
export class HeadDragController {
  private targetYawDeg = 0;
  private active = false;
  private pointerId: number | null = null;
  private startX = 0;
  private startTimeMs = 0;
  private startYawDeg = 0;
  private recentX = 0;
  private recentTimeMs = 0;

  getTargetYawDeg(): number {
    return this.targetYawDeg;
  }

  isDragging(): boolean {
    return this.active;
  }

  reset(): number {
    this.active = false;
    this.pointerId = null;
    this.targetYawDeg = 0;
    return 0;
  }

  onPointerDown(pointerId: number, clientX: number, nowMs: number): void {
    this.active = true;
    this.pointerId = pointerId;
    this.startX = clientX;
    this.startTimeMs = nowMs;
    this.startYawDeg = this.targetYawDeg;
    this.recentX = clientX;
    this.recentTimeMs = nowMs;
  }

  onPointerMove(pointerId: number, clientX: number, nowMs: number): number | null {
    if (!this.active || this.pointerId !== pointerId) {
      return null;
    }
    const dx = clientX - this.startX;
    // Drag left (dx < 0) -> positive yaw (+left); drag right (dx > 0) -> negative yaw (-right)
    this.targetYawDeg = clamp(
      this.startYawDeg - dx * HEAD_DRAG_DEG_PER_PX,
      -HEAD_MAX_YAW_DEG,
      HEAD_MAX_YAW_DEG,
    );

    // Keep a ~90 ms trailing anchor so a fast flick at the end of a drag is detected cleanly
    if (nowMs - this.recentTimeMs >= 90) {
      this.recentX = clientX;
      this.recentTimeMs = nowMs;
    }
    return this.targetYawDeg;
  }

  onPointerUp(
    pointerId: number,
    clientX: number,
    nowMs: number,
  ): HeadDragReleaseResult | null {
    if (!this.active || this.pointerId !== pointerId) {
      return null;
    }
    const dx = clientX - this.startX;
    const dt = Math.max(1, nowMs - this.startTimeMs);
    const totalVel = Math.abs(dx) / dt;

    const recentDx = clientX - this.recentX;
    const recentDt = Math.max(1, nowMs - this.recentTimeMs);
    const recentVel = Math.abs(recentDx) / recentDt;

    const isQuickSwipeRight =
      (dx >= QUICK_SWIPE_MIN_PX &&
        (dt <= QUICK_SWIPE_MAX_MS || totalVel >= QUICK_SWIPE_MIN_VELOCITY_PX_PER_MS)) ||
      (recentDx >= QUICK_SWIPE_MIN_PX && recentVel >= QUICK_SWIPE_MIN_VELOCITY_PX_PER_MS);

    const isQuickSwipeLeft =
      (dx <= -QUICK_SWIPE_MIN_PX &&
        (dt <= QUICK_SWIPE_MAX_MS || totalVel >= QUICK_SWIPE_MIN_VELOCITY_PX_PER_MS)) ||
      (recentDx <= -QUICK_SWIPE_MIN_PX && recentVel >= QUICK_SWIPE_MIN_VELOCITY_PX_PER_MS);

    let recentered = false;
    if (this.startYawDeg > QUICK_SWIPE_ENGAGE_YAW_DEG && isQuickSwipeRight) {
      this.targetYawDeg = 0;
      recentered = true;
    } else if (this.startYawDeg < -QUICK_SWIPE_ENGAGE_YAW_DEG && isQuickSwipeLeft) {
      this.targetYawDeg = 0;
      recentered = true;
    } else {
      this.targetYawDeg = clamp(
        this.startYawDeg - dx * HEAD_DRAG_DEG_PER_PX,
        -HEAD_MAX_YAW_DEG,
        HEAD_MAX_YAW_DEG,
      );
    }

    this.active = false;
    this.pointerId = null;
    return { targetYawDeg: this.targetYawDeg, recentered };
  }

  onPointerCancel(pointerId: number): void {
    if (this.pointerId === pointerId) {
      this.active = false;
      this.pointerId = null;
    }
  }
}
