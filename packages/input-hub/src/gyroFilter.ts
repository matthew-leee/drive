/**
 * 4 Hz Complementary Low-Pass Filter for Gyroscope Tilt Steering (ARCHITECTURE.md §4.2).
 *
 * When mobile haptic clutch vibration (15-120 Hz motor energy) fires concurrently with
 * gyroscope/accelerometer tilt steering, raw IMU readings pick up high-frequency jitter.
 * Filtering with a 4 Hz low-pass cutoff attenuates >= 20 Hz haptic vibration by > 14 dB
 * while preserving responsive human steering inputs (< 2.5 Hz).
 */

export const DEFAULT_GYRO_CUTOFF_HZ = 4.0;
export const DEFAULT_GYRO_MAX_TILT_DEG = 38.0;
export const DEFAULT_GYRO_DEADZONE_DEG = 2.0;

export interface GyroFilterOptions {
  /** Low-pass cutoff frequency in Hz (default 4.0 Hz per ARCHITECTURE.md §4.2). */
  readonly cutoffHz?: number;
  /** Full-lock tilt angle in degrees (default 38°). */
  readonly maxTiltDeg?: number;
  /** Center deadzone in degrees to prevent drift when holding level (default 2°). */
  readonly deadzoneDeg?: number;
  /** Complementary fusion weight for gyro angular rate integration when available (default 0.92). */
  readonly complementaryAlpha?: number;
}

export interface GyroFilterState {
  readonly zeroOffsetDeg: number;
  readonly filteredDeg: number;
  readonly normalizedSteer: number;
  readonly lastRawDeg: number;
}

/**
 * Extracts signed steering tilt angle in degrees from DeviceOrientationEvent beta/gamma,
 * compensating for landscape-left (90°), landscape-right (270° / -90°), and portrait (0°).
 * Convention: negative = tilt left (steer left), positive = tilt right (steer right).
 */
export function extractLandscapeTiltDeg(
  beta: number | null,
  gamma: number | null,
  screenOrientationDeg = 90,
): number {
  const b = typeof beta === 'number' && Number.isFinite(beta) ? beta : 0;
  const g = typeof gamma === 'number' && Number.isFinite(gamma) ? gamma : 0;
  const normalizedOrient = ((Math.round(screenOrientationDeg / 90) * 90) % 360 + 360) % 360;

  if (normalizedOrient === 90) {
    // Landscape-primary (home/USB on right): tilting phone clockwise raises beta
    return b;
  }
  if (normalizedOrient === 270) {
    // Landscape-secondary (home/USB on left): beta sign is inverted
    return -b;
  }
  if (normalizedOrient === 180) {
    return -g;
  }
  // Portrait (0°): gamma measures left-right roll
  return g;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class GyroLowPassFilter {
  private readonly cutoffHz: number;
  private maxTiltDeg: number;
  private deadzoneDeg: number;
  private readonly complementaryAlpha: number;

  private zeroOffsetDeg = 0;
  private fusedAngleDeg = 0;
  private filteredDeg = 0;
  private lastRawDeg = 0;
  private initialized = false;

  constructor(options?: GyroFilterOptions) {
    this.cutoffHz = Math.max(0.5, Math.min(20, options?.cutoffHz ?? DEFAULT_GYRO_CUTOFF_HZ));
    this.maxTiltDeg = Math.max(15, Math.min(75, options?.maxTiltDeg ?? DEFAULT_GYRO_MAX_TILT_DEG));
    this.deadzoneDeg = Math.max(0, Math.min(10, options?.deadzoneDeg ?? DEFAULT_GYRO_DEADZONE_DEG));
    this.complementaryAlpha = clamp(options?.complementaryAlpha ?? 0.92, 0, 0.98);
  }

  getCutoffHz(): number {
    return this.cutoffHz;
  }

  /**
   * Sets the neutral zero-point to `referenceRawDeg` (or the most recent raw tilt reading).
   */
  recalibrate(referenceRawDeg?: number): void {
    const ref =
      referenceRawDeg !== undefined && Number.isFinite(referenceRawDeg)
        ? referenceRawDeg
        : this.lastRawDeg;
    this.zeroOffsetDeg = ref;
    this.fusedAngleDeg = 0;
    this.filteredDeg = 0;
    this.initialized = true;
  }

  reset(): void {
    this.zeroOffsetDeg = 0;
    this.fusedAngleDeg = 0;
    this.filteredDeg = 0;
    this.lastRawDeg = 0;
    this.initialized = false;
  }

  setMaxTiltDeg(deg: number): void {
    this.maxTiltDeg = Math.max(15, Math.min(75, deg));
  }

  setDeadzoneDeg(deg: number): void {
    this.deadzoneDeg = Math.max(0, Math.min(10, deg));
  }

  /**
   * Feeds a raw tilt sample (degrees) and optional gyroscope angular rate (deg/s),
   * returning normalized steering in [-1, 1].
   */
  update(rawTiltDeg: number, dtSec: number, gyroRateDegPerSec?: number): number {
    if (!Number.isFinite(rawTiltDeg)) {
      return this.getNormalizedSteer();
    }
    const safeDt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.2);
    this.lastRawDeg = rawTiltDeg;
    const relativeDeg = rawTiltDeg - this.zeroOffsetDeg;

    if (!this.initialized) {
      this.fusedAngleDeg = relativeDeg;
      this.filteredDeg = relativeDeg;
      this.initialized = true;
    } else {
      // Optional complementary fusion with angular velocity before low-pass stage
      if (gyroRateDegPerSec !== undefined && Number.isFinite(gyroRateDegPerSec)) {
        this.fusedAngleDeg =
          this.complementaryAlpha * (this.fusedAngleDeg + gyroRateDegPerSec * safeDt) +
          (1 - this.complementaryAlpha) * relativeDeg;
      } else {
        this.fusedAngleDeg = relativeDeg;
      }

      // First-order RC low-pass filter at `cutoffHz` (default 4 Hz)
      const rc = 1 / (2 * Math.PI * this.cutoffHz);
      const lpfAlpha = safeDt / (rc + safeDt);
      this.filteredDeg += lpfAlpha * (this.fusedAngleDeg - this.filteredDeg);
    }

    return this.getNormalizedSteer();
  }

  getNormalizedSteer(): number {
    const absDeg = Math.abs(this.filteredDeg);
    if (absDeg <= this.deadzoneDeg) {
      return 0;
    }
    const effectiveSpan = Math.max(1, this.maxTiltDeg - this.deadzoneDeg);
    const mag = clamp((absDeg - this.deadzoneDeg) / effectiveSpan, 0, 1);
    return Math.sign(this.filteredDeg) * mag;
  }

  getState(): GyroFilterState {
    return {
      zeroOffsetDeg: this.zeroOffsetDeg,
      filteredDeg: this.filteredDeg,
      normalizedSteer: this.getNormalizedSteer(),
      lastRawDeg: this.lastRawDeg,
    };
  }
}
