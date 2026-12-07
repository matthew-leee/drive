/**
 * Canonical 3D coordinate system shared by Three.js rendering, Rapier3D physics,
 * and analytic OBB evaluators:
 * - Right-handed, Y-up
 * - +X = right (driver side in Hong Kong RHD vehicles)
 * - +Y = up
 * - -Z = forward (Three.js default camera look direction)
 * - Units: meters (m), radians (rad), seconds (s) / milliseconds (ms)
 */
export const COORDINATE_SYSTEM = {
  handedness: 'right-handed',
  upAxis: '+Y',
  rightAxis: '+X',
  forwardAxis: '-Z',
  driverSide: 'RHD',
  units: 'meters',
} as const;

export interface Vec2 {
  readonly x: number;
  readonly z: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface Pose3D {
  readonly position: Vec3;
  readonly rotation: Quat;
  /** Heading angle around +Y axis in radians (0 faces -Z). */
  readonly yawRad: number;
}

export interface SpawnPose {
  /** Ground-plane reference position (y = tire contact surface elevation). */
  readonly position: Vec3;
  /** Heading angle around +Y axis in radians (0 faces -Z). */
  readonly yawRad: number;
}

/**
 * 2D Oriented Bounding Box on the XZ ground plane used by deterministic
 * analytic geometry evaluators (bays, 1m LGV box, kerbs, yellow boxes, zebras).
 */
export interface Obb2D {
  readonly center: Vec2;
  /** Half-extents along local X (width/2) and local Z (length/2) in meters. */
  readonly halfExtents: Vec2;
  /** Counter-clockwise rotation around +Y in radians. */
  readonly yawRad: number;
}

export interface BilingualText {
  /** Authentic Hong Kong Traditional Chinese / Cantonese phrasing. */
  readonly zhHK: string;
  /** English phrasing. */
  readonly en: string;
}
