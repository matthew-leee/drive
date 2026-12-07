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
  /** Signed curvature of the vehicle midpoint (1 / signedTurnRadiusM) in rad/m (+right, -left). */
  readonly curvatureRadPerM: number;
  /** Signed curvature of the rear axle center (1 / R_rear) in rad/m (+right, -left). */
  readonly rearCurvatureRadPerM: number;
}

/**
 * Computes exact Ackermann front-wheel angles and rear-axle pivot curvature calibrated directly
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
      rearCurvatureRadPerM: 0,
    };
  }

  const sign = Math.sign(clamped);
  const mag = Math.abs(clamped);

  // Calibrate maximum midpoint curvature at full lock (|steer| = 1) to exact 1 / spec.turningRadiusM
  const maxCurvature = 1 / spec.turningRadiusM;
  const curvatureMag = mag * maxCurvature;
  const turnRadiusMag = 1 / curvatureMag;

  // Rear-axle turning radius from vehicle geometric midpoint radius:
  // R_rear = sqrt(R_mid^2 - d_rear^2), so pivoting about the rear axle keeps R_mid == turningRadiusM
  const rearAxleOffsetM = spec.lengthM * 0.5 - spec.rearOverhangM;
  const rRear = Math.sqrt(
    Math.max(0.25, turnRadiusMag * turnRadiusMag - rearAxleOffsetM * rearAxleOffsetM),
  );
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
    rearCurvatureRadPerM: sign / rRear,
  };
}
