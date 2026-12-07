import type { BilingualText, Obb2D, Pose3D, SpawnPose, Vec3 } from './geometry.js';
import type {
  GearPosition,
  GlanceDirection,
  TurnSignalState,
  VehicleClassCode,
} from './vehicle.js';

export type LaneMarkingType =
  | 'dashed_white'
  | 'solid_white'
  | 'double_white'
  | 'yellow_box'
  | 'single_yellow_kerb'
  | 'double_yellow_kerb'
  | 'bus_lane';

export type MapZoneType =
  | 's_bay'
  | 'l_bay'
  | 'lgv_rear_box'
  | 'three_point_lane'
  | 'slope_zone'
  | 'yellow_box'
  | 'zebra_crossing'
  | 'stop_line'
  | 'double_white_line'
  | 'bus_lane'
  | 'kerb'
  | 'railing';

export interface RouteNode {
  readonly id: string;
  readonly position: Vec3;
  readonly streetName?: BilingualText;
  readonly speedLimitKph: number;
  /** Road slope gradient ratio along node tangent (e.g. 0.15 for 15%). */
  readonly slopeGradeRatio: number;
}

export interface RouteEdge {
  readonly id: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly laneCount: number;
  readonly laneWidthM: number;
  readonly speedLimitKph: number;
  readonly markingType: LaneMarkingType;
  readonly oneWay: boolean;
}

export interface MapZone {
  readonly id: string;
  readonly type: MapZoneType;
  readonly obb: Obb2D;
  readonly elevationY: number;
  readonly label?: BilingualText;
  readonly slopeGradeRatio?: number;
}

export type TrafficSignalPhase = 'red' | 'red_amber' | 'green' | 'amber';

export interface TrafficSignalSpec {
  readonly id: string;
  readonly position: Vec3;
  readonly facingYawRad: number;
  readonly stopLineZoneId: string;
  readonly initialPhase: TrafficSignalPhase;
  readonly greenDurationSec: number;
  readonly amberDurationSec: number;
  readonly redDurationSec: number;
  readonly hasPedestrianGreenMan: boolean;
}

export interface TurnInstructionTrigger {
  readonly id: string;
  readonly triggerZone: Obb2D;
  readonly distanceBeforeJunctionM: number;
  readonly instruction: BilingualText;
  readonly audioCueId: string;
}

export interface RouteGraph {
  readonly id: string;
  readonly centreId: string;
  /** Always true for Part C routes (examiners choose exact test paths on exam day). */
  readonly isReferenceRoute: boolean;
  readonly name: BilingualText;
  readonly applicableClasses: readonly VehicleClassCode[];
  readonly nodes: readonly RouteNode[];
  readonly edges: readonly RouteEdge[];
  readonly zones: readonly MapZone[];
  readonly signals: readonly TrafficSignalSpec[];
  readonly turnTriggers: readonly TurnInstructionTrigger[];
  readonly attribution?: string;
}

export type HazardCategory =
  | 'DARTING_CHILD'
  | 'JAYWALKER'
  | 'ZEBRA_PEDESTRIAN'
  | 'TAXI_CUT_IN'
  | 'TAXI_MIDLANE_STOP'
  | 'DEAD_CAR'
  | 'CARGO_OCCLUDER'
  | 'YELLOW_BOX_JAM'
  | 'ACCIDENT_CLOSURE'
  | 'MINIBUS_PULLOUT'
  | 'WEATHER_RAIN';

export interface HazardEvent {
  readonly hazardId: string;
  readonly seed: number;
  readonly category: HazardCategory;
  readonly triggerDistanceM: number;
  readonly computedStoppingDistanceM: number;
  /** Must be >= 1.35 at legal speed per TTC fairness solver (ARCHITECTURE.md §6.2). */
  readonly fairnessMarginRatio: number;
  readonly spawnPosition: Vec3;
  readonly timestampMs: number;
  readonly active: boolean;
  readonly resolved: boolean;
}

export interface HazardPoseSnapshot {
  readonly hazardId: string;
  readonly pose: Pose3D;
}

export interface SpawnPreset {
  readonly id: string;
  readonly label: BilingualText;
  readonly spawn: SpawnPose;
  readonly recommendedHandbrake: boolean;
}

export interface GlanceObservationEvent {
  readonly direction: Exclude<GlanceDirection, 'center'>;
  readonly startedAtMs: number;
  readonly reachedThresholdAtMs: number;
  readonly endedAtMs: number;
  readonly durationMs: number;
  readonly peakYawDeg: number;
  /** True when blind-spot glance reached >= 95 deg and held >= 180 ms. */
  readonly verified: boolean;
}

/**
 * Compact 20 Hz pose & state snapshot for cross-device identical 3D replay
 * and fault timeline scrubbing (ARCHITECTURE.md §5.3).
 */
export interface PoseFrame {
  readonly timestampMs: number;
  readonly pose: Pose3D;
  readonly wheelSteerRad: number;
  readonly wheelSpinRad: number;
  readonly steer: number;
  readonly gear: GearPosition;
  readonly signal: TurnSignalState;
  readonly glance: GlanceDirection;
  readonly speedKph: number;
  readonly activeHazardPoses: readonly HazardPoseSnapshot[];
  readonly faultEventIds: readonly string[];
}
