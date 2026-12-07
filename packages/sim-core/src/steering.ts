import type { VehicleSpec } from '@hk-drive/contracts';

export interface AckermannSteerSolution {
  /** Signed bicycle-equivalent front steer angle in radians (+right, -left). */
  readonly centerSteerRad: number;
  /** Left front wheel angle in radians (+right, -left). */
  readonly leftWheelRad: number;
  /** Right front wheel angle in radians (+right, -left). */
  readonly rightWheelRad: number;
  /** Signed turning radius of the vehicle midpoint in meters (Infinity when straight). */
  readonly signedTurnRadiusM: number;
  /** Signed curvature (1 / signedTurnRadiusM) in rad/m (+right turn, -left turn). */
  readonly curvatureRadPerM: number;
}

/**
 * Computes exact Ackermann front-wheel angles and turning curvature calibrated directly
 * to each Phase 1 vehicle's numeric `turningRadiusM` (4.9m hatchback, 5.3m sedan, 5.2m van, 5.5m SUV).
 */
export function computeAckermannSteering(
  steerNormalized: number,
  spec: VehicleSpec,
): AckermannSteerSolution {
  const clamped = Math.max(-1, Math.min(1, steerNormalized));
  if (Math.abs(clamped) < 1e-4) {
    return {
      centerSteerRad: 0,
      leftWheelRad: 0,
      rightWheelRad: 0,
      signedTurnRadiusM: Infinity,
      curvatureRadPerM: 0,
    };
  }

  const sign = Math.sign(clamped);
  const mag = Math.abs(clamped);

  // Calibrate maximum curvature at full lock (|steer| = 1) to exact 1 / spec.turningRadiusM
  const maxCurvature = 1 / spec.turningRadiusM;
  const curvatureMag = mag * maxCurvature;
  const turnRadiusMag = 1 / curvatureMag;

  // Rear-axle turning radius from vehicle midpoint radius: R_rear = sqrt(R^2 - (L/2)^2)
  const halfL = spec.wheelbaseM * 0.5;
  const rRear = Math.sqrt(Math.max(0.25, turnRadiusMag * turnRadiusMag - halfL * halfL));
  const halfT = spec.trackWidthM * 0.5;

  const centerMag = Math.min(spec.maxSteerAngleRad, Math.atan2(spec.wheelbaseM, rRear));
  const innerMag = Math.min(
    spec.maxSteerAngleRad * 1.15,
    Math.atan2(spec.wheelbaseM, Math.max(0.4, rRear - halfT)),
  );
  const outerMag = Math.atan2(spec.wheelbaseM, rRear + halfT);

  // Turning right (sign > 0): right wheel is inner, left wheel is outer
  const leftWheelRad = sign > 0 ? outerMag : -innerMag;
  const rightWheelRad = sign > 0 ? innerMag : -outerMag;

  return {
    centerSteerRad: sign * centerMag,
    leftWheelRad,
    rightWheelRad,
    signedTurnRadiusM: sign * turnRadiusMag,
    curvatureRadPerM: sign * curvatureMag,
  };
}
