import type {
  MapZone,
  Obb2D,
  SpawnPreset,
  Vec2,
  Vec3,
  VehicleSpec,
} from '@hk-drive/contracts';

/**
 * Three.js layer masks shared between world builders and mirror cameras.
 * - Layer 0 (MAIN): all visible scene geometry (main camera enables 0, 1, 2).
 * - Layer 1 (MIRROR): strict mirror culling layer — ONLY road surface, markings,
 *   cones, kerbs, railings, and vehicle exterior shells (ARCHITECTURE.md §3).
 * - Layer 2 (DECOR): decorative perimeter buildings, lampposts, trees (culled from mirrors).
 */
export const RENDER_LAYER_MAIN = 0 as const;
export const RENDER_LAYER_MIRROR = 1 as const;
export const RENDER_LAYER_DECOR = 2 as const;

export type PartBSpawnPresetId =
  | 'free_yard'
  | 's_park'
  | 'l_park'
  | 'three_point'
  | 'slope_start';

export interface YardKerbBlock {
  readonly id: string;
  readonly center: Vec3;
  readonly size: Vec3;
  readonly yawRad: number;
  readonly pitchRad?: number;
}

export interface YardRailingSegment {
  readonly id: string;
  readonly position: Vec3;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly lengthM: number;
}

export interface YardConePlacement {
  readonly id: string;
  readonly position: Vec3;
  readonly radiusM: number;
  readonly heightM: number;
}

export interface RampProfileSpec {
  readonly centerX: number;
  readonly widthM: number;
  readonly minX: number;
  readonly maxX: number;
  /** Z coordinate where uphill entry apron begins (y = 0). */
  readonly entryStartZ: number;
  /** Z coordinate where constant 15% uphill ramp begins. */
  readonly slopeStartZ: number;
  /** Z coordinate where constant 15% uphill ramp ends. */
  readonly slopeEndZ: number;
  /** Z coordinate where flat crest deck begins. */
  readonly crestStartZ: number;
  /** Z coordinate where flat crest deck ends and return descent begins. */
  readonly crestEndZ: number;
  /** Z coordinate where return descent apron rejoins y = 0. */
  readonly exitEndZ: number;
  /** Exact constant uphill grade ratio (0.15 = 15% incline). */
  readonly uphillGradeRatio: number;
  /** Peak elevation of the crest platform in meters. */
  readonly crestHeightM: number;
  /** Mid-slope stop line Z coordinate. */
  readonly stopLineZ: number;
}

export interface SurfaceSample {
  /** Ground surface Y elevation in meters at (x, z). */
  readonly elevationY: number;
  /**
   * Slope gradient dy / d(-z): positive means ground rises when moving forward along -Z.
   * Exact 0.15 on the Part B uphill slope ramp.
   */
  readonly gradeForwardMinusZ: number;
  /** Slope gradient dy / dx (0 across the flat-crowned ramp). */
  readonly gradeRightPlusX: number;
  /** Unit surface normal pointing upward. */
  readonly normal: Vec3;
  /** True when (x, z) lies on the ramp structure footprint. */
  readonly onRamp: boolean;
  /** True when (x, z) lies inside the constant 15% uphill test segment. */
  readonly inSlopeZone: boolean;
}

export interface PartBYardSpec {
  readonly id: 'hk_part_b_yard';
  readonly halfWidthX: number;
  readonly halfLengthZ: number;
  readonly ramp: RampProfileSpec;
  readonly zones: readonly MapZone[];
  readonly kerbs: readonly YardKerbBlock[];
  readonly railings: readonly YardRailingSegment[];
  readonly cones: readonly YardConePlacement[];
  readonly spawns: Readonly<Record<PartBSpawnPresetId, SpawnPreset>>;
}

/**
 * Ramp geometry: centered at x = 30, width = 10m (x in [25, 35]), running uphill along -Z.
 *
 * Piece-wise C1-smooth elevation profile y(z):
 * 1. Entry apron (z in [30, 34], L = 4m): quadratic rise from grade 0 -> 0.15
 *    y(z) = (0.15 / (2 * 4)) * (34 - z)^2 = 0.01875 * (34 - z)^2 -> y(30) = 0.30m
 * 2. Constant 15% uphill slope_zone (z in [10, 30], L = 20m):
 *    y(z) = 0.30 + 0.15 * (30 - z) -> y(20) = 1.80m (stop line), y(10) = 3.30m
 * 3. Crest blend apron (z in [6, 10], L = 4m): quadratic blend from grade 0.15 -> 0
 *    y(z) = 3.60 - 0.01875 * (z - 6)^2 -> y(6) = 3.60m
 * 4. Flat crest platform (z in [-6, 6], L = 12m): y(z) = 3.60m
 * 5. Return descent ramp (z in [-42, -6], L = 36m):
 *    - Top transition (z in [-10, -6], L = 4m): grade 0 -> -0.1125
 *    - Constant descent (z in [-38, -10], L = 28m): grade -0.1125
 *    - Bottom transition (z in [-42, -38], L = 4m): grade -0.1125 -> 0
 *    Total drop = 0.1125 * (2 + 28 + 2) = 0.1125 * 32 = 3.60m -> y(-42) = 0.00m exactly!
 */
export const PART_B_RAMP_PROFILE: RampProfileSpec = {
  centerX: 30,
  widthM: 10,
  minX: 25,
  maxX: 35,
  entryStartZ: 34,
  slopeStartZ: 30,
  slopeEndZ: 10,
  crestStartZ: 6,
  crestEndZ: -6,
  exitEndZ: -42,
  uphillGradeRatio: 0.15,
  crestHeightM: 3.6,
  stopLineZ: 17.5,
};

const UPHILL_APRON_LEN = 4;
const UPHILL_GRADE = PART_B_RAMP_PROFILE.uphillGradeRatio; // 0.15
const UPHILL_APRON_K = UPHILL_GRADE / (2 * UPHILL_APRON_LEN); // 0.01875
const UPHILL_APRON_RISE = UPHILL_APRON_K * UPHILL_APRON_LEN * UPHILL_APRON_LEN; // 0.30

const DESCENT_APRON_LEN = 4;
const DESCENT_GRADE = 0.1125; // 3.60m / (2 + 28 + 2)m = 0.1125 exact C1 closure
const DESCENT_APRON_K = DESCENT_GRADE / (2 * DESCENT_APRON_LEN); // 0.0140625
const DESCENT_TOP_END_Z = PART_B_RAMP_PROFILE.crestEndZ - DESCENT_APRON_LEN; // -10
const DESCENT_BOT_START_Z = PART_B_RAMP_PROFILE.exitEndZ + DESCENT_APRON_LEN; // -38

/**
 * Evaluates the exact elevation and longitudinal slope along the ramp centerline for any z.
 */
export function sampleRampCenterline(z: number): {
  readonly y: number;
  readonly gradeForwardMinusZ: number;
  readonly inSlopeZone: boolean;
} {
  const r = PART_B_RAMP_PROFILE;
  if (z >= r.entryStartZ || z <= r.exitEndZ) {
    return { y: 0, gradeForwardMinusZ: 0, inSlopeZone: false };
  }
  if (z > r.slopeStartZ) {
    const s = r.entryStartZ - z; // 0..4
    return {
      y: UPHILL_APRON_K * s * s,
      gradeForwardMinusZ: 2 * UPHILL_APRON_K * s,
      inSlopeZone: false,
    };
  }
  if (z >= r.slopeEndZ) {
    const s = r.slopeStartZ - z; // 0..20
    return {
      y: UPHILL_APRON_RISE + UPHILL_GRADE * s,
      gradeForwardMinusZ: UPHILL_GRADE,
      inSlopeZone: true,
    };
  }
  if (z > r.crestStartZ) {
    const s = z - r.crestStartZ; // 0..4
    return {
      y: r.crestHeightM - UPHILL_APRON_K * s * s,
      gradeForwardMinusZ: 2 * UPHILL_APRON_K * s,
      inSlopeZone: false,
    };
  }
  if (z >= r.crestEndZ) {
    return {
      y: r.crestHeightM,
      gradeForwardMinusZ: 0,
      inSlopeZone: false,
    };
  }
  if (z > DESCENT_TOP_END_Z) {
    const s = r.crestEndZ - z; // 0..4
    return {
      y: r.crestHeightM - DESCENT_APRON_K * s * s,
      gradeForwardMinusZ: -2 * DESCENT_APRON_K * s,
      inSlopeZone: false,
    };
  }
  if (z >= DESCENT_BOT_START_Z) {
    const s = DESCENT_TOP_END_Z - z; // 0..28
    const topDrop = DESCENT_APRON_K * DESCENT_APRON_LEN * DESCENT_APRON_LEN; // 0.225
    return {
      y: r.crestHeightM - topDrop - DESCENT_GRADE * s,
      gradeForwardMinusZ: -DESCENT_GRADE,
      inSlopeZone: false,
    };
  }
  // Bottom transition z in (-42, -38)
  const s = z - r.exitEndZ; // 0..4
  return {
    y: DESCENT_APRON_K * s * s,
    gradeForwardMinusZ: -2 * DESCENT_APRON_K * s,
    inSlopeZone: false,
  };
}

/**
 * Analytic continuous surface height & slope normal sampler for the entire Part B Yard.
 * Shared verbatim between Three.js ramp geometry, Rapier3D physics, and DRV-009 evaluators.
 */
export function samplePartBYardSurface(x: number, z: number): SurfaceSample {
  const r = PART_B_RAMP_PROFILE;
  const onRamp = x >= r.minX && x <= r.maxX && z >= r.exitEndZ && z <= r.entryStartZ;
  if (!onRamp) {
    return {
      elevationY: 0,
      gradeForwardMinusZ: 0,
      gradeRightPlusX: 0,
      normal: { x: 0, y: 1, z: 0 },
      onRamp: false,
      inSlopeZone: false,
    };
  }
  const sample = sampleRampCenterline(z);
  // Since y rises along -Z by slope g = dy/d(-z), dy/dz = -g.
  // Surface tangent along +Z is (0, -g, 1); normal = (0, 1, g) normalized.
  const nz = sample.gradeForwardMinusZ;
  const invLen = 1 / Math.hypot(1, nz);
  return {
    elevationY: sample.y,
    gradeForwardMinusZ: sample.gradeForwardMinusZ,
    gradeRightPlusX: 0,
    normal: { x: 0, y: invLen, z: nz * invLen },
    onRamp: true,
    inSlopeZone: sample.inSlopeZone,
  };
}

/**
 * Projects road surface slope onto a vehicle's forward heading vector `(-sin(yaw), -cos(yaw))`.
 * Positive result = vehicle nose points UPHILL (e.g., +0.15 when facing -Z on the 15% ramp).
 */
export function computeDirectionalGradeRatio(surface: SurfaceSample, yawRad: number): number {
  const forwardX = -Math.sin(yawRad);
  const forwardMinusZ = Math.cos(yawRad);
  return surface.gradeRightPlusX * forwardX + surface.gradeForwardMinusZ * forwardMinusZ;
}

// ============================================================================
// Declarative Part B Yard Zones (Obb2D), Kerbs, Railings, Cones & Spawns
// ============================================================================

const CONE_RADIUS_M = 0.18;
const CONE_HEIGHT_M = 0.68;

const PART_B_CONES: readonly YardConePlacement[] = [
  // S-Bay perimeter & approach guide cones (bay center x=-26, z=-22, width=2.6, length=6.5)
  { id: 'cone_s_nw', position: { x: -27.55, y: 0, z: -25.45 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_s_sw', position: { x: -27.55, y: 0, z: -18.55 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_s_ne', position: { x: -24.45, y: 0, z: -25.45 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_s_se', position: { x: -24.45, y: 0, z: -18.55 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_s_back_mid', position: { x: -27.55, y: 0, z: -22.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  // Approach marker cones across the S-bay lane
  { id: 'cone_s_lane_n', position: { x: -18.2, y: 0, z: -26.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_s_lane_s', position: { x: -18.2, y: 0, z: -18.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },

  // L-Bay perimeter cones (bay center x=4, z=-28, width=2.8, length=6.0, mouth at z=-25, back at z=-31)
  { id: 'cone_l_nw', position: { x: 2.35, y: 0, z: -31.2 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_ne', position: { x: 5.65, y: 0, z: -31.2 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_mw', position: { x: 2.35, y: 0, z: -28.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_me', position: { x: 5.65, y: 0, z: -28.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_sw', position: { x: 2.35, y: 0, z: -24.8 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_se', position: { x: 5.65, y: 0, z: -24.8 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_back_mid', position: { x: 4.0, y: 0, z: -31.35 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  // Opposite apron boundary cones for L-bay maneuvering corridor
  { id: 'cone_l_apron_w', position: { x: -3.0, y: 0, z: -17.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_apron_mid', position: { x: 4.0, y: 0, z: -17.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_l_apron_e', position: { x: 11.0, y: 0, z: -17.0 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },

  // Ramp entry guide cones
  { id: 'cone_ramp_entry_w', position: { x: 24.7, y: 0, z: 34.4 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_ramp_entry_e', position: { x: 35.3, y: 0, z: 34.4 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_ramp_exit_w', position: { x: 24.7, y: 0, z: -42.4 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
  { id: 'cone_ramp_exit_e', position: { x: 35.3, y: 0, z: -42.4 }, radiusM: CONE_RADIUS_M, heightM: CONE_HEIGHT_M },
];

const PART_B_KERBS: readonly YardKerbBlock[] = [
  // S-Bay back kerb along west edge
  { id: 'kerb_s_back', center: { x: -27.7, y: 0.08, z: -22.0 }, size: { x: 0.35, y: 0.16, z: 7.4 }, yawRad: 0 },

  // L-Bay rear kerb behind the 1.0m yellow LGV box
  { id: 'kerb_l_back', center: { x: 4.0, y: 0.08, z: -31.35 }, size: { x: 3.6, y: 0.16, z: 0.35 }, yawRad: 0 },

  // 3-Point Turn narrow road kerbs (road width = 7.4m: z in [18.3, 25.7], length = 28m: x in [-34, -6])
  { id: 'kerb_3pt_north', center: { x: -20.0, y: 0.08, z: 18.05 }, size: { x: 28.0, y: 0.16, z: 0.5 }, yawRad: 0 },
  { id: 'kerb_3pt_south', center: { x: -20.0, y: 0.08, z: 25.95 }, size: { x: 28.0, y: 0.16, z: 0.5 }, yawRad: 0 },

  // 15% Slope Ramp side kerbs (along constant 20m slope segment z in [10, 30])
  {
    id: 'kerb_slope_west',
    center: { x: 25.25, y: 1.8 + 0.1, z: 20.0 },
    size: { x: 0.4, y: 0.2, z: Math.hypot(20, 3.0) },
    yawRad: 0,
    pitchRad: Math.atan(0.15),
  },
  {
    id: 'kerb_slope_east',
    center: { x: 34.75, y: 1.8 + 0.1, z: 20.0 },
    size: { x: 0.4, y: 0.2, z: Math.hypot(20, 3.0) },
    yawRad: 0,
    pitchRad: Math.atan(0.15),
  },
];

function buildPartBRailings(): readonly YardRailingSegment[] {
  const segments: YardRailingSegment[] = [];
  const segLen = 2.0;

  // 3-Point Turn north & south HK roadside pedestrian railings (14 panels each side)
  for (let i = 0; i < 14; i += 1) {
    const x = -33.0 + i * segLen;
    segments.push({
      id: `railing_3pt_n_${i}`,
      position: { x, y: 0.16, z: 17.75 },
      yawRad: 0,
      pitchRad: 0,
      lengthM: segLen,
    });
    segments.push({
      id: `railing_3pt_s_${i}`,
      position: { x, y: 0.16, z: 26.25 },
      yawRad: 0,
      pitchRad: 0,
      lengthM: segLen,
    });
  }

  // Slope ramp guard railings along west & east edges (z from 30 down to -6)
  for (let z = 29; z >= -5; z -= 2) {
    const s = sampleRampCenterline(z);
    const pitch = Math.atan(s.gradeForwardMinusZ);
    segments.push({
      id: `railing_ramp_w_${z}`,
      position: { x: 25.05, y: s.y + 0.15, z },
      yawRad: Math.PI / 2,
      pitchRad: pitch,
      lengthM: segLen,
    });
    segments.push({
      id: `railing_ramp_e_${z}`,
      position: { x: 34.95, y: s.y + 0.15, z },
      yawRad: Math.PI / 2,
      pitchRad: pitch,
      lengthM: segLen,
    });
  }

  return segments;
}

const PART_B_RAILINGS: readonly YardRailingSegment[] = buildPartBRailings();

/**
 * Authoritative declarative MapZone (Obb2D) registry for the Part B Maneuver Yard.
 * Consumed directly by Three.js rendering, Rapier3D physics, and DRV-009 analytic evaluators.
 */
export const PART_B_MAP_ZONES: readonly MapZone[] = [
  // Station 1: S-Bay (Parallel / S-Curve Reverse Parking)
  {
    id: 'part_b_s_bay',
    type: 's_bay',
    obb: {
      center: { x: -26.0, z: -22.0 },
      halfExtents: { x: 1.3, z: 3.25 },
      yawRad: 0,
    },
    elevationY: 0,
    label: { zhHK: 'S位泊車（乙部）', en: 'Part B S-Bay Parking' },
  },
  {
    id: 'part_b_s_bay_kerb_back',
    type: 'kerb',
    obb: {
      center: { x: -27.7, z: -22.0 },
      halfExtents: { x: 0.175, z: 3.7 },
      yawRad: 0,
    },
    elevationY: 0,
  },

  // Station 2: L-Bay + 1.0 m LGV Yellow Rear Stopping Box
  {
    id: 'part_b_l_bay',
    type: 'l_bay',
    obb: {
      center: { x: 4.0, z: -28.0 },
      halfExtents: { x: 1.4, z: 3.0 },
      yawRad: 0,
    },
    elevationY: 0,
    label: { zhHK: 'L位泊車（乙部）', en: 'Part B L-Bay Parking' },
  },
  {
    id: 'part_b_lgv_rear_box',
    type: 'lgv_rear_box',
    obb: {
      // Exact 1.0 m depth at rear of L-bay: z in [-31.0, -30.0]
      center: { x: 4.0, z: -30.5 },
      halfExtents: { x: 1.4, z: 0.5 },
      yawRad: 0,
    },
    elevationY: 0,
    label: { zhHK: '輕型貨車1米黃格停車區', en: 'LGV 1.0m Yellow Rear Stopping Box' },
  },
  {
    id: 'part_b_l_bay_kerb_back',
    type: 'kerb',
    obb: {
      center: { x: 4.0, z: -31.35 },
      halfExtents: { x: 1.8, z: 0.175 },
      yawRad: 0,
    },
    elevationY: 0,
  },

  // Station 3: Narrow-Road 3-Point Turn (7.4 m wide × 28 m long)
  {
    id: 'part_b_three_point_lane',
    type: 'three_point_lane',
    obb: {
      center: { x: -20.0, z: 22.0 },
      halfExtents: { x: 14.0, z: 3.7 },
      yawRad: 0,
    },
    elevationY: 0,
    label: { zhHK: '窄路掉頭（三手軚）', en: 'Narrow-Road 3-Point Turn' },
  },
  {
    id: 'part_b_3pt_kerb_north',
    type: 'kerb',
    obb: {
      center: { x: -20.0, z: 18.05 },
      halfExtents: { x: 14.0, z: 0.25 },
      yawRad: 0,
    },
    elevationY: 0,
  },
  {
    id: 'part_b_3pt_kerb_south',
    type: 'kerb',
    obb: {
      center: { x: -20.0, z: 25.95 },
      halfExtents: { x: 14.0, z: 0.25 },
      yawRad: 0,
    },
    elevationY: 0,
  },
  {
    id: 'part_b_3pt_railing_north',
    type: 'railing',
    obb: {
      center: { x: -20.0, z: 17.75 },
      halfExtents: { x: 14.0, z: 0.12 },
      yawRad: 0,
    },
    elevationY: 0.16,
  },
  {
    id: 'part_b_3pt_railing_south',
    type: 'railing',
    obb: {
      center: { x: -20.0, z: 26.25 },
      halfExtents: { x: 14.0, z: 0.12 },
      yawRad: 0,
    },
    elevationY: 0.16,
  },

  // Station 4: 15% Slope Start Ramp & Mid-Ramp Stop Line
  {
    id: 'part_b_slope_zone',
    type: 'slope_zone',
    obb: {
      // Constant 15% incline section: x in [25.5, 34.5], z in [10, 30]
      center: { x: 30.0, z: 20.0 },
      halfExtents: { x: 4.5, z: 10.0 },
      yawRad: 0,
    },
    elevationY: 1.8,
    slopeGradeRatio: 0.15,
    label: { zhHK: '15%斜路開車區', en: '15% Hill-Start Slope Zone' },
  },
  {
    id: 'part_b_slope_stop_line',
    type: 'stop_line',
    obb: {
      center: { x: 30.0, z: 17.5 },
      halfExtents: { x: 4.3, z: 0.25 },
      yawRad: 0,
    },
    elevationY: sampleRampCenterline(17.5).y,
    slopeGradeRatio: 0.15,
    label: { zhHK: '斜路停車線', en: 'Slope Stop Line' },
  },
  {
    id: 'part_b_slope_kerb_west',
    type: 'kerb',
    obb: {
      center: { x: 25.25, z: 20.0 },
      halfExtents: { x: 0.2, z: 10.0 },
      yawRad: 0,
    },
    elevationY: 1.8,
    slopeGradeRatio: 0.15,
  },
  {
    id: 'part_b_slope_kerb_east',
    type: 'kerb',
    obb: {
      center: { x: 34.75, z: 20.0 },
      halfExtents: { x: 0.2, z: 10.0 },
      yawRad: 0,
    },
    elevationY: 1.8,
    slopeGradeRatio: 0.15,
  },
  // Export cone footprint OBBs as kerb-hazard contact zones for DRV-009 analytic checking
  ...PART_B_CONES.map(
    (cone): MapZone => ({
      id: `zone_${cone.id}`,
      type: 'kerb',
      obb: {
        center: { x: cone.position.x, z: cone.position.z },
        halfExtents: { x: cone.radiusM, z: cone.radiusM },
        yawRad: 0,
      },
      elevationY: cone.position.y,
    }),
  ),
];

export const PART_B_SPAWN_PRESETS: Readonly<Record<PartBSpawnPresetId, SpawnPreset>> = {
  free_yard: {
    id: 'free_yard',
    label: { zhHK: '乙部自由場地', en: 'Free Yard Plaza' },
    spawn: { position: { x: 0, y: 0, z: 4 }, yawRad: 0 },
    recommendedHandbrake: false,
  },
  s_park: {
    id: 's_park',
    label: { zhHK: 'S位泊車起點', en: 'S-Bay Start' },
    spawn: { position: { x: -21.5, y: 0, z: -21.5 }, yawRad: 0 },
    recommendedHandbrake: false,
  },
  l_park: {
    id: 'l_park',
    label: { zhHK: 'L位泊車起點', en: 'L-Bay Start' },
    spawn: { position: { x: 10.5, y: 0, z: -20.5 }, yawRad: Math.PI / 2 },
    recommendedHandbrake: false,
  },
  three_point: {
    id: 'three_point',
    label: { zhHK: '窄路掉頭起點', en: '3-Point Turn Start' },
    spawn: { position: { x: -30.5, y: 0, z: 20.4 }, yawRad: -Math.PI / 2 },
    recommendedHandbrake: false,
  },
  slope_start: {
    id: 'slope_start',
    label: { zhHK: '15%斜路開車起點', en: '15% Slope Start' },
    spawn: {
      position: { x: 30.0, y: sampleRampCenterline(20.0).y, z: 20.0 },
      yawRad: 0,
    },
    recommendedHandbrake: true,
  },
};

export const PART_B_YARD_SPEC: PartBYardSpec = {
  id: 'hk_part_b_yard',
  halfWidthX: 52,
  halfLengthZ: 48,
  ramp: PART_B_RAMP_PROFILE,
  zones: PART_B_MAP_ZONES,
  kerbs: PART_B_KERBS,
  railings: PART_B_RAILINGS,
  cones: PART_B_CONES,
  spawns: PART_B_SPAWN_PRESETS,
};

// ============================================================================
// Pure 2D OBB Analytic Geometry Utilities (Zero Physics-Contact Jitter)
// ============================================================================

/**
 * Returns the 4 world-space XZ corners of an Obb2D in canonical coordinates
 * (+X right, -Z forward, CCW yawRad around +Y).
 */
export function getObbCorners(obb: Obb2D): readonly [Vec2, Vec2, Vec2, Vec2] {
  const cos = Math.cos(obb.yawRad);
  const sin = Math.sin(obb.yawRad);
  // Local +X axis in world XZ: (cos, -sin)
  // Local +Z axis in world XZ: (sin, cos)
  const rx = cos * obb.halfExtents.x;
  const rz = -sin * obb.halfExtents.x;
  const bx = sin * obb.halfExtents.z;
  const bz = cos * obb.halfExtents.z;
  const cx = obb.center.x;
  const cz = obb.center.z;

  return [
    { x: cx - rx - bx, z: cz - rz - bz }, // Front-Left (-X, -Z)
    { x: cx + rx - bx, z: cz + rz - bz }, // Front-Right (+X, -Z)
    { x: cx + rx + bx, z: cz + rz + bz }, // Rear-Right (+X, +Z)
    { x: cx - rx + bx, z: cz - rz + bz }, // Rear-Left (-X, +Z)
  ];
}

export function obbContainsPoint(obb: Obb2D, point: Vec2, marginM = 0): boolean {
  const dx = point.x - obb.center.x;
  const dz = point.z - obb.center.z;
  const cos = Math.cos(obb.yawRad);
  const sin = Math.sin(obb.yawRad);
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;
  return (
    Math.abs(localX) <= obb.halfExtents.x + marginM &&
    Math.abs(localZ) <= obb.halfExtents.z + marginM
  );
}

/**
 * Separating Axis Theorem (SAT) intersection check for two 2D OBBs on the XZ plane.
 */
export function obbIntersectsObb(a: Obb2D, b: Obb2D): boolean {
  const cornersA = getObbCorners(a);
  const cornersB = getObbCorners(b);
  const axes: Vec2[] = [
    { x: Math.cos(a.yawRad), z: -Math.sin(a.yawRad) },
    { x: Math.sin(a.yawRad), z: Math.cos(a.yawRad) },
    { x: Math.cos(b.yawRad), z: -Math.sin(b.yawRad) },
    { x: Math.sin(b.yawRad), z: Math.cos(b.yawRad) },
  ];

  for (const axis of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const c of cornersA) {
      const p = c.x * axis.x + c.z * axis.z;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    let minB = Infinity;
    let maxB = -Infinity;
    for (const c of cornersB) {
      const p = c.x * axis.x + c.z * axis.z;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    if (maxA < minB || maxB < minA) {
      return false;
    }
  }
  return true;
}

/**
 * Returns true if all 4 corners of `inner` lie inside `outer` (within optional margin).
 */
export function obbContainsObb(outer: Obb2D, inner: Obb2D, marginM = 0): boolean {
  const corners = getObbCorners(inner);
  return corners.every((c) => obbContainsPoint(outer, c, marginM));
}

export function getVehicleObb2D(center: Vec2, yawRad: number, spec: VehicleSpec): Obb2D {
  return {
    center,
    halfExtents: {
      x: spec.widthM * 0.5,
      z: spec.lengthM * 0.5,
    },
    yawRad,
  };
}
