import type { BilingualText, FaultSeverity, MapZone, Obb2D, Vec2, VehicleSpec } from '@hk-drive/contracts';
import {
  getObbCorners,
  obbContainsObb,
  obbIntersectsObb,
} from '@hk-drive/world-hk/spec';
import { LGV_REAR_BOX_MAX_DEPTH_M, classifyLgvRearBoxDepth } from './grading.js';

export type HazardContactKind = 'cone' | 'kerb' | 'railing';

export interface HazardContactHit {
  readonly zoneId: string;
  readonly kind: HazardContactKind;
  readonly detail: BilingualText;
}

export interface BayAlignmentResult {
  readonly fullyContained: boolean;
  readonly maxLateralOverhangM: number;
  readonly maxLongitudinalOverhangM: number;
  readonly maxOverhangM: number;
  readonly headingErrorDeg: number;
  /** null = clean pass, 'minor' = slight skew/line graze, 'serious' = clear bay line overhang. */
  readonly severity: FaultSeverity | null;
}

export interface LgvRearBoxResult {
  /** True only for Class 2 / 2A vehicles (`spec.requiresLgvRearBox`). */
  readonly applicable: boolean;
  readonly compliant: boolean;
  readonly lateralCompliant: boolean;
  /**
   * Distance from the rear bay end line inward into the 1.0 m yellow box.
   * Compliant when `0 <= rearDepthMeters <= 1.0` and both rear corners lie within lateral bounds.
   */
  readonly rearDepthMeters: number;
  readonly severity: FaultSeverity | null;
}

export const BAY_MINOR_HEADING_DEG = 12;
export const BAY_MINOR_OVERHANG_MAX_M = 0.08;

/**
 * Transforms a world-space XZ point into the local frame of `obb`:
 * - localX along (+cos yaw, -sin yaw)
 * - localZ along (+sin yaw, +cos yaw)
 */
export function toObbLocalPoint(obb: Obb2D, point: Vec2): Vec2 {
  const dx = point.x - obb.center.x;
  const dz = point.z - obb.center.z;
  const cos = Math.cos(obb.yawRad);
  const sin = Math.sin(obb.yawRad);
  return {
    x: dx * cos - dz * sin,
    z: dx * sin + dz * cos,
  };
}

export function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function classifyHazardZoneKind(zone: MapZone): HazardContactKind | null {
  if (zone.type === 'railing') {
    return 'railing';
  }
  if (zone.type === 'kerb') {
    return zone.id.startsWith('zone_cone_') ? 'cone' : 'kerb';
  }
  return null;
}

function contactDetailForKind(kind: HazardContactKind): BilingualText {
  switch (kind) {
    case 'cone':
      return {
        zhHK: '撞到雪糕筒（膠筒）',
        en: 'Contact with marker cone',
      };
    case 'railing':
      return {
        zhHK: '撞到路旁欄杆',
        en: 'Contact with roadside railing',
      };
    case 'kerb':
      return {
        zhHK: '撞到渠邊石壆',
        en: 'Contact with kerb',
      };
  }
}

/**
 * Pure analytic SAT 2D OBB contact check against all kerb, cone, and railing zones.
 * Zero reliance on raw physics impulse/contact jitter (ARCHITECTURE.md §5.2).
 */
export function evaluateHazardContacts(
  vehicleObb: Obb2D,
  zones: readonly MapZone[],
): readonly HazardContactHit[] {
  const hits: HazardContactHit[] = [];
  for (const zone of zones) {
    const kind = classifyHazardZoneKind(zone);
    if (kind === null) {
      continue;
    }
    if (obbIntersectsObb(vehicleObb, zone.obb)) {
      hits.push({
        zoneId: zone.id,
        kind,
        detail: contactDetailForKind(kind),
      });
    }
  }
  return hits;
}

/**
 * Evaluates whether a parked vehicle OBB sits cleanly inside an S-bay or L-bay.
 */
export function evaluateBayAlignment(
  vehicleObb: Obb2D,
  bayObb: Obb2D,
): BayAlignmentResult {
  const corners = getObbCorners(vehicleObb);
  let maxLateralOverhangM = 0;
  let maxLongitudinalOverhangM = 0;

  for (const corner of corners) {
    const local = toObbLocalPoint(bayObb, corner);
    const latOver = Math.max(0, Math.abs(local.x) - bayObb.halfExtents.x);
    const longOver = Math.max(0, Math.abs(local.z) - bayObb.halfExtents.z);
    if (latOver > maxLateralOverhangM) {
      maxLateralOverhangM = latOver;
    }
    if (longOver > maxLongitudinalOverhangM) {
      maxLongitudinalOverhangM = longOver;
    }
  }

  const maxOverhangM = Math.max(maxLateralOverhangM, maxLongitudinalOverhangM);
  const fullyContained = obbContainsObb(bayObb, vehicleObb, 0);

  const rawDiff = Math.abs(normalizeAngleRad(vehicleObb.yawRad - bayObb.yawRad));
  const headingErrorRad = Math.min(rawDiff, Math.abs(Math.PI - rawDiff));
  const headingErrorDeg = (headingErrorRad * 180) / Math.PI;

  let severity: FaultSeverity | null = null;
  if (!fullyContained) {
    severity = maxOverhangM <= BAY_MINOR_OVERHANG_MAX_M ? 'minor' : 'serious';
  } else if (headingErrorDeg > BAY_MINOR_HEADING_DEG) {
    severity = 'minor';
  }

  return {
    fullyContained,
    maxLateralOverhangM,
    maxLongitudinalOverhangM,
    maxOverhangM,
    headingErrorDeg,
    severity,
  };
}

/**
 * Evaluates the HK Transport Department LGV 1.0 m yellow rear stopping box (TD553-B-03).
 * Only applies when `spec.requiresLgvRearBox` is true (Class 2 / 2A).
 *
 * Uses both extreme rear bumper corners (`corners[2]` Rear-Right, `corners[3]` Rear-Left)
 * projected into `lgvBoxObb` local coordinates where the bay's rear end line lies at
 * `localZ = -halfExtents.z` and depth inward toward the bay mouth is `localZ + halfExtents.z`.
 */
export function evaluateLgvRearBox(
  vehicleObb: Obb2D,
  lgvBoxObb: Obb2D,
  spec: VehicleSpec,
): LgvRearBoxResult {
  if (!spec.requiresLgvRearBox) {
    return {
      applicable: false,
      compliant: true,
      lateralCompliant: true,
      rearDepthMeters: 0,
      severity: null,
    };
  }

  const corners = getObbCorners(vehicleObb);
  const rearRight = toObbLocalPoint(lgvBoxObb, corners[2]);
  const rearLeft = toObbLocalPoint(lgvBoxObb, corners[3]);

  const depthRight = rearRight.z + lgvBoxObb.halfExtents.z;
  const depthLeft = rearLeft.z + lgvBoxObb.halfExtents.z;

  const lateralCompliant =
    Math.abs(rearRight.x) <= lgvBoxObb.halfExtents.x &&
    Math.abs(rearLeft.x) <= lgvBoxObb.halfExtents.x;

  let worstDepth: number;
  if (depthRight < 0 || depthLeft < 0) {
    worstDepth = Math.min(depthRight, depthLeft);
  } else if (depthRight > LGV_REAR_BOX_MAX_DEPTH_M || depthLeft > LGV_REAR_BOX_MAX_DEPTH_M) {
    worstDepth = Math.max(depthRight, depthLeft);
  } else {
    worstDepth = (depthRight + depthLeft) * 0.5;
  }

  const depthSeverity = classifyLgvRearBoxDepth(worstDepth);
  const severity: FaultSeverity | null = depthSeverity ?? (lateralCompliant ? null : 'serious');

  return {
    applicable: true,
    compliant: severity === null,
    lateralCompliant,
    rearDepthMeters: worstDepth,
    severity,
  };
}

/**
 * Creates an expanded axis-aligned-in-local-frame corridor OBB around a bay OBB
 * for tracking one-attempt reverse parking entry & gear transitions.
 */
export function expandObb(obb: Obb2D, extraHalfX: number, extraHalfZ: number): Obb2D {
  return {
    center: obb.center,
    halfExtents: {
      x: obb.halfExtents.x + extraHalfX,
      z: obb.halfExtents.z + extraHalfZ,
    },
    yawRad: obb.yawRad,
  };
}
