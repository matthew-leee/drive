import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  type BilingualText,
  type ExamMode,
  type FaultEvent,
  type GearPosition,
  type GlanceObservationEvent,
  type MapZone,
  type Obb2D,
  type PartGradingSummary,
  type Pose3D,
  type TurnSignalState,
  type VehicleArchetypeId,
  type VehicleSpec,
  type YellowSheetReport,
} from '@hk-drive/contracts';
import {
  PART_B_YARD_SPEC,
  getVehicleObb2D,
  obbContainsObb,
  obbContainsPoint,
  obbIntersectsObb,
  type PartBSpawnPresetId,
  type PartBYardSpec,
} from '@hk-drive/world-hk/spec';
import {
  HkTd553GradingError,
  classifyReverseReadjustment,
  classifyRollbackSeverity,
  evaluatePartFaults,
  resolveExamResultState,
} from './grading.js';
import { HK_TD553_CATALOG } from './loader.js';
import {
  evaluateBayAlignment,
  evaluateHazardContacts,
  evaluateLgvRearBox,
  normalizeAngleRad,
} from './partBGeometry.js';
import type { HkTd553Catalog, RawFaultObservation } from './types.js';

export type PartBStationId =
  | 'full_part_b'
  | 's_park'
  | 'l_park'
  | 'three_point'
  | 'slope_start';

export type PartBEngineRunStatus = 'in_progress' | 'passed' | 'failed';

export interface PartBEvaluationTickInput {
  readonly timestampMs: number;
  readonly simTick: number;
  readonly pose: Pose3D;
  readonly speedMps: number;
  readonly speedKph: number;
  readonly gear: GearPosition;
  readonly steerAngleRad: number;
  readonly handbrakeEngaged: boolean;
  readonly stalled: boolean;
  readonly signal: TurnSignalState;
  readonly slopeGradeRatio: number;
  readonly rollbackMeters: number;
}

export interface PartBEngineConfig {
  readonly examMode: ExamMode;
  readonly vehicleSpec: VehicleSpec;
  readonly station: PartBStationId;
  readonly yardSpec?: PartBYardSpec;
  readonly catalog?: HkTd553Catalog;
  readonly startedAtIso?: string;
  readonly reportId?: string;
  readonly routeId?: string;
}

export interface PartBEngineSnapshot {
  readonly status: PartBEngineRunStatus;
  readonly activeStation: PartBStationId;
  readonly completedStations: readonly Exclude<PartBStationId, 'full_part_b'>[];
  readonly minorCount: number;
  readonly seriousCount: number;
  readonly escalatedItemIds: readonly string[];
  readonly latestFault: FaultEvent | null;
  readonly threePointLegCount: number;
  readonly peakSlopeRollbackMeters: number;
}

export interface PartBTickResult {
  readonly newFaults: readonly FaultEvent[];
  readonly snapshot: PartBEngineSnapshot;
  readonly newlyCompletedStation: Exclude<PartBStationId, 'full_part_b'> | null;
}

export interface BuildYellowSheetReportOptions {
  readonly reportId: string;
  readonly examMode: ExamMode;
  readonly vehicleSpecId: VehicleArchetypeId;
  readonly routeId?: string;
  readonly startedAtIso: string;
  readonly completedAtIso: string;
  readonly durationMs: number;
  readonly partBObservations?: readonly RawFaultObservation[];
  readonly partCObservations?: readonly RawFaultObservation[];
  readonly partBSummary?: PartGradingSummary;
  readonly partCSummary?: PartGradingSummary;
  readonly evaluationComplete?: boolean;
  readonly catalog?: HkTd553Catalog;
}

const STATIONARY_SPEED_MPS = 0.05;
const ROLLING_RESET_SPEED_MPS = 0.08;
const DRY_STEER_SWEEP_RAD = 0.45;
const DRY_STEER_COOLDOWN_MS = 600;
const REVERSE_ARM_DISTANCE_M = 0.15;
const PARK_HOLD_DURATION_MS = 800;
const THREE_POINT_LEG_MIN_DIST_M = 0.35;
const THREE_POINT_COMPLETE_YAW_RAD = (155 * Math.PI) / 180;
const GLANCE_RECENCY_WINDOW_MS = 8000;
const HILL_MIN_GRADE_RATIO = 0.04;
const HILL_PULLAWAY_DISTANCE_M = 1.2;

function isForwardGear(gear: GearPosition): boolean {
  return gear === 'D' || gear === '1' || gear === '2' || gear === '3' || gear === '4' || gear === '5';
}

export function spawnPresetToStation(spawnId: PartBSpawnPresetId): PartBStationId {
  switch (spawnId) {
    case 's_park':
      return 's_park';
    case 'l_park':
      return 'l_park';
    case 'three_point':
      return 'three_point';
    case 'slope_start':
      return 'slope_start';
    case 'free_yard':
      return 'full_part_b';
  }
}

/**
 * Pure helper that constructs a complete `YellowSheetReport` for single-part or Combined
 * HK TD 553 exams, preserving exact per-item 3x escalation and Part-Pass retention states.
 *
 * Never fabricates a passing Part C when Part C was not actually evaluated.
 */
export function buildYellowSheetReport(options: BuildYellowSheetReportOptions): YellowSheetReport {
  const catalog = options.catalog ?? HK_TD553_CATALOG;
  const spec = PHASE1_VEHICLE_SPECS[options.vehicleSpecId];

  const hasExplicitPartC =
    options.partCSummary !== undefined || options.partCObservations !== undefined;

  if (options.examMode === 'mock_part_c' && !hasExplicitPartC) {
    throw new HkTd553GradingError(
      'Cannot build mock_part_c YellowSheetReport without Part C observations or summary',
    );
  }

  const includePartB =
    options.partBSummary !== undefined ||
    options.partBObservations !== undefined ||
    options.examMode === 'mock_part_b' ||
    options.examMode === 'mock_combined' ||
    options.examMode === 'micro_drill' ||
    options.examMode === 'guided' ||
    options.examMode === 'free_drive';

  const rawPartB = includePartB
    ? (options.partBSummary ?? evaluatePartFaults('partB', options.partBObservations ?? [], catalog))
    : undefined;

  const isComplete = options.evaluationComplete ?? true;
  // Never fabricate a passing Part B when evaluation is incomplete (in_progress).
  const partB =
    rawPartB === undefined
      ? undefined
      : isComplete
        ? rawPartB
        : { ...rawPartB, passed: false };

  const partC = hasExplicitPartC
    ? (options.partCSummary ?? evaluatePartFaults('partC', options.partCObservations ?? [], catalog))
    : undefined;

  // In mock_combined, if Part C has not been evaluated yet (e.g. M0 Part B yard), truthfully
  // report only Part B's result state rather than fabricating a passing Part C.
  const effectiveMode: ExamMode =
    options.examMode === 'mock_combined' && partC === undefined ? 'mock_part_b' : options.examMode;

  const resultState = resolveExamResultState(effectiveMode, partB?.passed, partC?.passed);

  return {
    reportId: options.reportId,
    catalogVersion: catalog.catalogVersion,
    examMode: options.examMode,
    vehicleClass: spec.classCode,
    vehicleSpecId: spec.id,
    ...(options.routeId === undefined ? {} : { routeId: options.routeId }),
    startedAtIso: options.startedAtIso,
    completedAtIso: options.completedAtIso,
    durationMs: Math.max(0, Math.round(options.durationMs)),
    resultState,
    ...(options.evaluationComplete === undefined ? {} : { evaluationComplete: options.evaluationComplete }),
    ...(partB === undefined ? {} : { partB }),
    ...(partC === undefined ? {} : { partC }),
    disclaimer: catalog.disclaimer ?? DEFAULT_NON_OFFICIAL_DISCLAIMER,
  };
}

interface ReverseBayFsmState {
  reverseArmed: boolean;
  reverseAccumM: number;
  reverseSinceForwardM: number;
  forwardReadjustAccumM: number;
  oneAttemptFaultLogged: boolean;
  stopHoldMs: number;
  completed: boolean;
}

interface ThreePointFsmState {
  active: boolean;
  entryYawRad: number | null;
  currentDirection: 'forward' | 'reverse' | null;
  directionTravelM: number;
  pendingDirection: 'forward' | 'reverse' | null;
  pendingDirectionTravelM: number;
  legCount: number;
  lastTransitionAtMs: number;
  hasReversed: boolean;
  completed: boolean;
}

interface HillStartFsmState {
  anchor: { x: number; z: number; forwardX: number; forwardZ: number } | null;
  peakRollbackM: number;
  seriousLogged: boolean;
  minorLogged: boolean;
  completed: boolean;
}

function createReverseBayState(): ReverseBayFsmState {
  return {
    reverseArmed: false,
    reverseAccumM: 0,
    reverseSinceForwardM: 0,
    forwardReadjustAccumM: 0,
    oneAttemptFaultLogged: false,
    stopHoldMs: 0,
    completed: false,
  };
}

function createThreePointState(): ThreePointFsmState {
  return {
    active: false,
    entryYawRad: null,
    currentDirection: null,
    directionTravelM: 0,
    pendingDirection: null,
    pendingDirectionTravelM: 0,
    legCount: 0,
    lastTransitionAtMs: -Infinity,
    hasReversed: false,
    completed: false,
  };
}

function createHillStartState(): HillStartFsmState {
  return {
    anchor: null,
    peakRollbackM: 0,
    seriousLogged: false,
    minorLogged: false,
    completed: false,
  };
}

/**
 * Deterministic HK TD 553 Part B Rule Engine (DRV-009).
 *
 * Pure TypeScript + zero Three.js dependencies (runnable in Node, Web Worker, or Browser):
 * - Analytic OBB contact checks for kerbs, railings, and cones (`TD553-B-06`, Serious)
 * - Analytic OBB bay containment/alignment (`TD553-B-01`, `TD553-B-02`)
 * - LGV 1.0 m yellow rear stopping box (`TD553-B-03`, Serious for Class 2/2A only)
 * - One-attempt reverse parking FSM (`TD553-B-04`, Serious on forward travel > 0.25 m)
 * - Narrow-road 3-point turn FSM + verified blind-spot glance checks (`TD553-B-05`, `TD553-B-11`)
 * - Dry steering (`原地扭軚 / 死軚`) detector (`TD553-B-07`)
 * - 15% hill-start rollback (`TD553-B-08`) & manual engine stall (`TD553-B-09`)
 * - Exact per-item 3x minor escalation (`同一項目累計3次`) & Combined Part-Pass reports
 */
export class PartBRuleEngine {
  private examMode: ExamMode;
  private vehicleSpec: VehicleSpec;
  private station: PartBStationId;
  private readonly yardSpec: PartBYardSpec;
  private readonly catalog: HkTd553Catalog;
  private startedAtIso: string;
  private reportId: string;
  private routeId: string | undefined;

  private readonly sBayZone: MapZone | undefined;
  private readonly lBayZone: MapZone | undefined;
  private readonly lgvRearBoxZone: MapZone | undefined;
  private readonly threePointZone: MapZone | undefined;
  private readonly slopeZone: MapZone | undefined;
  private readonly sBayCorridor: Obb2D | undefined;
  private readonly lBayCorridor: Obb2D | undefined;

  private observations: RawFaultObservation[] = [];
  private cachedSummary: PartGradingSummary;
  private eventSeq = 0;

  private prevTick: PartBEvaluationTickInput | null = null;
  private firstTickMs: number | null = null;
  private lastTickMs = 0;
  private activeContactZones = new Set<string>();
  private verifiedGlances: GlanceObservationEvent[] = [];

  private sBayFsm: ReverseBayFsmState = createReverseBayState();
  private lBayFsm: ReverseBayFsmState = createReverseBayState();
  private threePointFsm: ThreePointFsmState = createThreePointState();
  private hillFsm: HillStartFsmState = createHillStartState();

  private stationarySteerAccumRad = 0;
  private lastDrySteerAtMs = -Infinity;
  private prevStalled = false;
  private completedStations: Exclude<PartBStationId, 'full_part_b'>[] = [];
  private maxRecordedRollbackM = 0;
  private finalized = false;
  private cachedFinalReport: YellowSheetReport | null = null;

  constructor(config: PartBEngineConfig) {
    this.examMode = config.examMode;
    this.vehicleSpec = config.vehicleSpec;
    this.station = config.station;
    this.yardSpec = config.yardSpec ?? PART_B_YARD_SPEC;
    this.catalog = config.catalog ?? HK_TD553_CATALOG;
    this.startedAtIso = config.startedAtIso ?? new Date().toISOString();
    this.reportId = config.reportId ?? `ys-${Date.now()}`;
    this.routeId = config.routeId;

    this.sBayZone = this.yardSpec.zones.find((z) => z.type === 's_bay');
    this.lBayZone = this.yardSpec.zones.find((z) => z.type === 'l_bay');
    this.lgvRearBoxZone = this.yardSpec.zones.find((z) => z.type === 'lgv_rear_box');
    this.threePointZone = this.yardSpec.zones.find((z) => z.type === 'three_point_lane');
    this.slopeZone = this.yardSpec.zones.find((z) => z.type === 'slope_zone');

    // Maneuver corridors encompass approach spawn + bay interior so reverse FSM arms cleanly
    this.sBayCorridor = this.sBayZone
      ? {
          center: { x: this.sBayZone.obb.center.x + 3.0, z: this.sBayZone.obb.center.z },
          halfExtents: { x: this.sBayZone.obb.halfExtents.x + 5.5, z: this.sBayZone.obb.halfExtents.z + 3.5 },
          yawRad: this.sBayZone.obb.yawRad,
        }
      : undefined;

    this.lBayCorridor = this.lBayZone
      ? {
          center: { x: this.lBayZone.obb.center.x + 1.0, z: this.lBayZone.obb.center.z + 4.0 },
          halfExtents: { x: this.lBayZone.obb.halfExtents.x + 8.5, z: this.lBayZone.obb.halfExtents.z + 7.5 },
          yawRad: this.lBayZone.obb.yawRad,
        }
      : undefined;

    this.cachedSummary = evaluatePartFaults('partB', [], this.catalog);
  }

  reset(options?: {
    readonly examMode?: ExamMode;
    readonly vehicleSpec?: VehicleSpec;
    readonly station?: PartBStationId;
    readonly startedAtIso?: string;
    readonly reportId?: string;
    readonly routeId?: string;
  }): void {
    if (options?.examMode !== undefined) {
      this.examMode = options.examMode;
    }
    if (options?.vehicleSpec !== undefined) {
      this.vehicleSpec = options.vehicleSpec;
    }
    if (options?.station !== undefined) {
      this.station = options.station;
    }
    this.startedAtIso = options?.startedAtIso ?? new Date().toISOString();
    this.reportId = options?.reportId ?? `ys-${Date.now()}`;
    if (options?.routeId !== undefined) {
      this.routeId = options.routeId;
    }

    this.observations = [];
    this.cachedSummary = evaluatePartFaults('partB', [], this.catalog);
    this.eventSeq = 0;
    this.prevTick = null;
    this.firstTickMs = null;
    this.lastTickMs = 0;
    this.activeContactZones.clear();
    this.verifiedGlances = [];
    this.sBayFsm = createReverseBayState();
    this.lBayFsm = createReverseBayState();
    this.threePointFsm = createThreePointState();
    this.hillFsm = createHillStartState();
    this.stationarySteerAccumRad = 0;
    this.lastDrySteerAtMs = -Infinity;
    this.prevStalled = false;
    this.completedStations = [];
    this.maxRecordedRollbackM = 0;
    this.finalized = false;
    this.cachedFinalReport = null;
  }

  /**
   * Records a verified blind-spot glance on the engine's simulation clock.
   * When `simTimestampMs` is provided (e.g. translating page `performance.now()` to worker
   * simulation time), the event's `endedAtMs` is stamped on the simulation clock domain.
   */
  recordGlance(event: GlanceObservationEvent, simTimestampMs?: number): void {
    if (!event.verified) {
      return;
    }
    if (simTimestampMs !== undefined && Number.isFinite(simTimestampMs)) {
      const clampedEnd = Math.max(0, simTimestampMs);
      const dur = Math.max(0, event.durationMs);
      this.verifiedGlances.push({
        ...event,
        startedAtMs: Math.max(0, clampedEnd - dur),
        reachedThresholdAtMs: Math.max(0, clampedEnd - dur * 0.5),
        endedAtMs: clampedEnd,
      });
      return;
    }
    this.verifiedGlances.push(event);
  }

  /** Allows recording an explicit Part B observation (e.g. from external evaluator or test). */
  recordObservation(obs: RawFaultObservation): FaultEvent {
    const prevLen = this.cachedSummary.events.length;
    this.observations.push(obs);
    this.cachedSummary = evaluatePartFaults('partB', this.observations, this.catalog);
    const created = this.cachedSummary.events[prevLen];
    if (!created) {
      throw new Error(`Failed to evaluate observation ${obs.eventId}`);
    }
    return created;
  }

  private pushFault(
    tick: PartBEvaluationTickInput,
    itemId: string,
    severity: 'minor' | 'serious',
    detail?: BilingualText,
    metricValue?: number,
    metricUnit?: string,
  ): FaultEvent {
    this.eventSeq += 1;
    const obs: RawFaultObservation = {
      eventId: `${this.reportId}-e${this.eventSeq}`,
      itemId,
      severity,
      timestampMs: tick.timestampMs,
      simTick: tick.simTick,
      worldPosition: tick.pose.position,
      speedKph: tick.speedKph,
      ...(detail === undefined ? {} : { detail }),
      ...(metricValue === undefined ? {} : { metricValue }),
      ...(metricUnit === undefined ? {} : { metricUnit }),
    };
    return this.recordObservation(obs);
  }

  private markStationCompleted(
    station: Exclude<PartBStationId, 'full_part_b'>,
  ): Exclude<PartBStationId, 'full_part_b'> | null {
    if (this.completedStations.includes(station)) {
      return null;
    }
    this.completedStations.push(station);
    return station;
  }

  private hasRecentVerifiedGlance(nowMs: number, afterMs: number): boolean {
    for (let i = this.verifiedGlances.length - 1; i >= 0; i -= 1) {
      const g = this.verifiedGlances[i];
      if (!g) {
        continue;
      }
      const ageMs = nowMs - g.endedAtMs;
      // Reject mismatched-clock future timestamps (ageMs < -500) as well as stale glances (> 8000 ms)
      if (g.endedAtMs >= afterMs && ageMs >= -500 && ageMs <= GLANCE_RECENCY_WINDOW_MS) {
        return true;
      }
    }
    return false;
  }

  /**
   * Advances all Part B analytic evaluators by one tick.
   */
  step(tick: PartBEvaluationTickInput): PartBTickResult {
    const newFaults: FaultEvent[] = [];
    let newlyCompletedStation: Exclude<PartBStationId, 'full_part_b'> | null = null;

    if (this.firstTickMs === null) {
      this.firstTickMs = tick.timestampMs;
    }
    const dtMs = this.prevTick ? Math.max(0, tick.timestampMs - this.prevTick.timestampMs) : 0;
    this.lastTickMs = tick.timestampMs;

    const vehicleCenter = { x: tick.pose.position.x, z: tick.pose.position.z };
    const vehicleObb = getVehicleObb2D(vehicleCenter, tick.pose.yawRad, this.vehicleSpec);
    const fwdX = -Math.sin(tick.pose.yawRad);
    const fwdZ = -Math.cos(tick.pose.yawRad);

    let signedStepDisplacementM = 0;
    if (this.prevTick) {
      const dx = tick.pose.position.x - this.prevTick.pose.position.x;
      const dz = tick.pose.position.z - this.prevTick.pose.position.z;
      signedStepDisplacementM = dx * fwdX + dz * fwdZ;
    }

    // 1. Analytic OBB Kerb / Railing / Cone Contact (TD553-B-06, Serious)
    const hits = evaluateHazardContacts(vehicleObb, this.yardSpec.zones);
    const hitIds = new Set<string>(hits.map((h) => h.zoneId));
    for (const hit of hits) {
      if (!this.activeContactZones.has(hit.zoneId)) {
        this.activeContactZones.add(hit.zoneId);
        newFaults.push(this.pushFault(tick, 'TD553-B-06', 'serious', hit.detail));
      }
    }
    for (const prevId of [...this.activeContactZones]) {
      if (!hitIds.has(prevId)) {
        this.activeContactZones.delete(prevId);
      }
    }

    // 2. Manual Engine Stall rising edge (TD553-B-09, Minor -> 3x Serious)
    if (this.vehicleSpec.transmission === 'manual' && tick.stalled && !this.prevStalled) {
      newFaults.push(
        this.pushFault(tick, 'TD553-B-09', 'minor', {
          zhHK: '棍波操作不當導致引擎死火',
          en: 'Engine stalled during manual operation',
        }),
      );
    }
    this.prevStalled = tick.stalled;

    // 3. Dry Steering Detector (原地扭軚 / 死軚, TD553-B-07)
    // Only counts active stationary steering away from center (or crossing across center),
    // ignoring passive auto-centering back to 0 when the driver releases the steering wheel.
    if (this.prevTick) {
      if (tick.speedMps < STATIONARY_SPEED_MPS) {
        const prevSteer = this.prevTick.steerAngleRad;
        const currSteer = tick.steerAngleRad;
        const inCooldown = tick.timestampMs - this.lastDrySteerAtMs < DRY_STEER_COOLDOWN_MS;
        const isPassiveRecentering =
          Math.abs(currSteer) < Math.abs(prevSteer) - 1e-4 &&
          (currSteer === 0 || Math.sign(currSteer) === Math.sign(prevSteer));

        if (!inCooldown && !isPassiveRecentering) {
          const dSteer = Math.abs(currSteer - prevSteer);
          this.stationarySteerAccumRad += dSteer;
          if (this.stationarySteerAccumRad >= DRY_STEER_SWEEP_RAD) {
            const deg = Number(((this.stationarySteerAccumRad * 180) / Math.PI).toFixed(1));
            newFaults.push(
              this.pushFault(
                tick,
                'TD553-B-07',
                'minor',
                {
                  zhHK: '車輛靜止時原地扭軚（死軚）',
                  en: 'Dry steering while vehicle stationary',
                },
                deg,
                'deg',
              ),
            );
            this.stationarySteerAccumRad = 0;
            this.lastDrySteerAtMs = tick.timestampMs;
          }
        }
      } else if (tick.speedMps >= ROLLING_RESET_SPEED_MPS) {
        this.stationarySteerAccumRad = 0;
      }
    }

    // 4. S-Bay & L-Bay Reverse Parking Evaluators (TD553-B-01, B-02, B-03, B-04)
    if (
      this.sBayZone &&
      this.sBayCorridor &&
      (this.station === 's_park' || this.station === 'full_part_b')
    ) {
      const done = this.stepReverseBay(
        's_park',
        this.sBayFsm,
        this.sBayZone.obb,
        this.sBayCorridor,
        null,
        vehicleObb,
        tick,
        dtMs,
        signedStepDisplacementM,
        newFaults,
      );
      if (done) {
        newlyCompletedStation = this.markStationCompleted('s_park') ?? newlyCompletedStation;
      }
    }

    if (
      this.lBayZone &&
      this.lBayCorridor &&
      (this.station === 'l_park' || this.station === 'full_part_b')
    ) {
      const done = this.stepReverseBay(
        'l_park',
        this.lBayFsm,
        this.lBayZone.obb,
        this.lBayCorridor,
        this.lgvRearBoxZone?.obb ?? null,
        vehicleObb,
        tick,
        dtMs,
        signedStepDisplacementM,
        newFaults,
      );
      if (done) {
        newlyCompletedStation = this.markStationCompleted('l_park') ?? newlyCompletedStation;
      }
    }

    // 5. Narrow-Road 3-Point Turn Evaluator (TD553-B-05, TD553-B-11)
    if (
      this.threePointZone &&
      (this.station === 'three_point' || this.station === 'full_part_b')
    ) {
      const done = this.stepThreePointTurn(
        this.threePointZone.obb,
        vehicleObb,
        tick,
        signedStepDisplacementM,
        newFaults,
      );
      if (done) {
        newlyCompletedStation = this.markStationCompleted('three_point') ?? newlyCompletedStation;
      }
    }

    // 6. 15% Hill-Start Rollback Evaluator (TD553-B-08)
    if (this.station === 'slope_start' || this.station === 'full_part_b') {
      const done = this.stepHillStart(vehicleObb, tick, fwdX, fwdZ, newFaults);
      if (done) {
        newlyCompletedStation = this.markStationCompleted('slope_start') ?? newlyCompletedStation;
      }
    }

    this.prevTick = tick;

    return {
      newFaults,
      snapshot: this.getSnapshot(),
      newlyCompletedStation,
    };
  }

  private stepReverseBay(
    bayKind: 's_park' | 'l_park',
    fsm: ReverseBayFsmState,
    bayObb: Obb2D,
    corridorObb: Obb2D,
    lgvRearBoxObb: Obb2D | null,
    vehicleObb: Obb2D,
    tick: PartBEvaluationTickInput,
    dtMs: number,
    signedStepDisplacementM: number,
    newFaults: FaultEvent[],
  ): boolean {
    if (fsm.completed) {
      return false;
    }

    const inCorridor =
      this.station === bayKind || obbContainsPoint(corridorObb, vehicleObb.center, 0);
    if (!inCorridor) {
      return false;
    }

    // Arm reverse attempt once vehicle travels >= 0.15 m in Reverse gear inside corridor
    if (tick.gear === 'R' && signedStepDisplacementM < 0) {
      const revDist = -signedStepDisplacementM;
      fsm.reverseAccumM += revDist;
      if (fsm.reverseAccumM >= REVERSE_ARM_DISTANCE_M) {
        fsm.reverseArmed = true;
      }
      // Resuming sustained reverse (>= 0.10 m) resets minor forward creep episode so tiny
      // gearbox creeps across separate pauses do not sum into a false readjustment fail.
      if (fsm.forwardReadjustAccumM > 0) {
        fsm.reverseSinceForwardM += revDist;
        if (fsm.reverseSinceForwardM >= 0.1) {
          fsm.forwardReadjustAccumM = 0;
          fsm.reverseSinceForwardM = 0;
        }
      }
    }

    // One-attempt reverse parking rule (TD553-B-04): forward travel > 0.25 m after arming reverse = Serious
    if (fsm.reverseArmed && isForwardGear(tick.gear) && signedStepDisplacementM > 0) {
      fsm.reverseSinceForwardM = 0;
      fsm.forwardReadjustAccumM += signedStepDisplacementM;
      if (
        !fsm.oneAttemptFaultLogged &&
        classifyReverseReadjustment(fsm.forwardReadjustAccumM) === 'serious'
      ) {
        fsm.oneAttemptFaultLogged = true;
        newFaults.push(
          this.pushFault(
            tick,
            'TD553-B-04',
            'serious',
            {
              zhHK: '倒後泊位中途向前重新調整超過 0.25 米（違反只准一次過倒車規則）',
              en: 'Forward re-adjustment exceeded 0.25 m during reverse parking (one-attempt rule)',
            },
            Number(fsm.forwardReadjustAccumM.toFixed(3)),
            'm',
          ),
        );
      }
    }

    // Check bay completion when stopped while overlapping the bay:
    // - Both explicit park confirmation (handbrake/P) and implicit 0.8s stop-hold strictly require
    //   reverseArmed so driving forward into an S-bay or L-bay can never falsely grade as a pass.
    // - Implicit 0.8s stop-hold additionally requires vehicle substantially inside bay (0.25 m margin)
    //   so a brief pause mid-maneuver does not prematurely terminate grading.
    const overlappingBay = obbIntersectsObb(vehicleObb, bayObb);
    const centerInBay = obbContainsPoint(bayObb, vehicleObb.center, 0.35);
    const substantiallyInBay = obbContainsObb(bayObb, vehicleObb, 0.25);
    const stationary = tick.speedMps < STATIONARY_SPEED_MPS;
    const parkingConfirmed = tick.handbrakeEngaged || tick.gear === 'P';
    const canConfirmPark = parkingConfirmed && fsm.reverseArmed;
    const canHoldAutoGrade = fsm.reverseArmed && substantiallyInBay;

    if (stationary && overlappingBay && centerInBay && (canConfirmPark || canHoldAutoGrade)) {
      fsm.stopHoldMs += dtMs;
      if (canConfirmPark || fsm.stopHoldMs >= PARK_HOLD_DURATION_MS) {
        this.gradeBayStop(bayKind, bayObb, lgvRearBoxObb, vehicleObb, tick, newFaults);
        fsm.completed = true;
        return true;
      }
    } else {
      fsm.stopHoldMs = 0;
    }

    return false;
  }

  private gradeBayStop(
    bayKind: 's_park' | 'l_park',
    bayObb: Obb2D,
    lgvRearBoxObb: Obb2D | null,
    vehicleObb: Obb2D,
    tick: PartBEvaluationTickInput,
    newFaults: FaultEvent[],
  ): void {
    const itemId = bayKind === 's_park' ? 'TD553-B-01' : 'TD553-B-02';
    const alignment = evaluateBayAlignment(vehicleObb, bayObb);
    if (alignment.severity !== null) {
      const detail: BilingualText = !alignment.fullyContained
        ? {
            zhHK:
              bayKind === 's_park'
                ? '泊S位車身未完全停於白線內'
                : '泊L位車身未完全停於白線內',
            en:
              bayKind === 's_park'
                ? 'Vehicle overhanging S-bay white boundary line'
                : 'Vehicle overhanging L-bay white boundary line',
          }
        : {
            zhHK:
              bayKind === 's_park'
                ? '泊S位車身未對正車位方向'
                : '泊L位車身未對正車位方向',
            en:
              bayKind === 's_park'
                ? 'Vehicle noticeably skewed inside S-bay'
                : 'Vehicle noticeably skewed inside L-bay',
          };
      newFaults.push(
        this.pushFault(
          tick,
          itemId,
          alignment.severity,
          detail,
          Number((!alignment.fullyContained ? alignment.maxOverhangM : alignment.headingErrorDeg).toFixed(3)),
          !alignment.fullyContained ? 'm' : 'deg',
        ),
      );
    }

    if (bayKind === 'l_park' && lgvRearBoxObb) {
      const lgvResult = evaluateLgvRearBox(vehicleObb, lgvRearBoxObb, this.vehicleSpec);
      if (lgvResult.applicable && lgvResult.severity !== null) {
        const detail: BilingualText =
          lgvResult.rearDepthMeters < 0
            ? {
                zhHK: '輕型貨車車尾越過1米黃色停車區盡頭線',
                en: 'LGV rear bumper overhung past the 1.0 m yellow box end line',
              }
            : lgvResult.rearDepthMeters > 1.0
              ? {
                  zhHK: '輕型貨車車尾未完全退入1米黃色停車區內',
                  en: 'LGV rear bumper stopped short of the 1.0 m yellow rear box',
                }
              : {
                  zhHK: '輕型貨車車尾側邊越出1米黃色停車區範圍',
                  en: 'LGV rear corner overhanging lateral boundary of 1.0 m yellow box',
                };
        newFaults.push(
          this.pushFault(
            tick,
            'TD553-B-03',
            lgvResult.severity,
            detail,
            Number(lgvResult.rearDepthMeters.toFixed(3)),
            'm',
          ),
        );
      }
    }
  }

  private stepThreePointTurn(
    laneObb: Obb2D,
    vehicleObb: Obb2D,
    tick: PartBEvaluationTickInput,
    signedStepDisplacementM: number,
    newFaults: FaultEvent[],
  ): boolean {
    const fsm = this.threePointFsm;
    if (fsm.completed) {
      return false;
    }

    const inLane =
      this.station === 'three_point' || obbContainsPoint(laneObb, vehicleObb.center, 0.5);
    if (!inLane) {
      return false;
    }

    if (!fsm.active) {
      fsm.active = true;
      fsm.entryYawRad = tick.pose.yawRad;
      fsm.lastTransitionAtMs = tick.timestampMs;
    }

    const movingDir: 'forward' | 'reverse' | null =
      tick.gear === 'R' && signedStepDisplacementM < -0.0005
        ? 'reverse'
        : isForwardGear(tick.gear) && signedStepDisplacementM > 0.0005
          ? 'forward'
          : null;

    if (movingDir !== null) {
      const stepDist = Math.abs(signedStepDisplacementM);
      if (fsm.currentDirection === null) {
        if (fsm.pendingDirection === movingDir) {
          fsm.pendingDirectionTravelM += stepDist;
        } else {
          fsm.pendingDirection = movingDir;
          fsm.pendingDirectionTravelM = stepDist;
        }
        if (fsm.pendingDirectionTravelM >= THREE_POINT_LEG_MIN_DIST_M) {
          fsm.currentDirection = movingDir;
          fsm.directionTravelM = fsm.pendingDirectionTravelM;
          fsm.pendingDirection = null;
          fsm.pendingDirectionTravelM = 0;
          fsm.legCount = 1;
          if (movingDir === 'reverse') {
            fsm.hasReversed = true;
          }
        }
      } else if (movingDir === fsm.currentDirection) {
        fsm.directionTravelM += stepDist;
        fsm.pendingDirection = null;
        fsm.pendingDirectionTravelM = 0;
      } else {
        // Accumulate travel in opposite direction until >= 0.15 m to confirm genuine reversal
        if (fsm.pendingDirection === movingDir) {
          fsm.pendingDirectionTravelM += stepDist;
        } else {
          fsm.pendingDirection = movingDir;
          fsm.pendingDirectionTravelM = stepDist;
        }
        if (fsm.pendingDirectionTravelM >= 0.15) {
          const hadVerifiedGlance = this.hasRecentVerifiedGlance(
            tick.timestampMs,
            fsm.lastTransitionAtMs,
          );
          if (!hadVerifiedGlance) {
            newFaults.push(
              this.pushFault(tick, 'TD553-B-11', 'minor', {
                zhHK: '窄路掉頭轉變行車方向前未有擰頭望盲點',
                en: 'Missing verified blind-spot shoulder check before changing direction in 3-point turn',
              }),
            );
          }
          fsm.currentDirection = movingDir;
          fsm.directionTravelM = fsm.pendingDirectionTravelM;
          fsm.pendingDirection = null;
          fsm.pendingDirectionTravelM = 0;
          fsm.legCount += 1;
          fsm.lastTransitionAtMs = tick.timestampMs;
          if (movingDir === 'reverse') {
            fsm.hasReversed = true;
          }
        }
      }
    }

    if (fsm.entryYawRad !== null && fsm.hasReversed) {
      const yawTurned = Math.abs(normalizeAngleRad(tick.pose.yawRad - fsm.entryYawRad));
      if (
        yawTurned >= THREE_POINT_COMPLETE_YAW_RAD &&
        ((fsm.currentDirection === 'forward' && fsm.directionTravelM >= 0.5) ||
          tick.speedMps < STATIONARY_SPEED_MPS)
      ) {
        fsm.completed = true;
        if (fsm.legCount === 4) {
          newFaults.push(
            this.pushFault(
              tick,
              'TD553-B-05',
              'minor',
              {
                zhHK: '窄路掉頭使用四手軚完成（超出標準三手軚）',
                en: 'Narrow-road turnabout took 4 movements (exceeds standard 3-point turn)',
              },
              fsm.legCount,
              'moves',
            ),
          );
        } else if (fsm.legCount >= 5) {
          newFaults.push(
            this.pushFault(
              tick,
              'TD553-B-05',
              'serious',
              {
                zhHK: '窄路掉頭手數過多（五手軚或以上）',
                en: 'Narrow-road turnabout took 5 or more movements',
              },
              fsm.legCount,
              'moves',
            ),
          );
        }
        return true;
      }
    }

    return false;
  }

  private stepHillStart(
    vehicleObb: Obb2D,
    tick: PartBEvaluationTickInput,
    fwdX: number,
    fwdZ: number,
    newFaults: FaultEvent[],
  ): boolean {
    const fsm = this.hillFsm;
    if (fsm.completed) {
      return false;
    }
    // Anchor strictly inside the 15% slope_zone OBB (never on the lower entry apron).
    const inSlopeZone =
      this.slopeZone !== undefined
        ? obbContainsPoint(this.slopeZone.obb, vehicleObb.center, 0) &&
          tick.slopeGradeRatio >= HILL_MIN_GRADE_RATIO
        : tick.slopeGradeRatio >= HILL_MIN_GRADE_RATIO;

    if (!inSlopeZone || tick.gear === 'R') {
      return false;
    }

    if (fsm.anchor === null) {
      if (tick.speedMps < 0.08 || tick.rollbackMeters > 0) {
        fsm.anchor = {
          x: tick.pose.position.x,
          z: tick.pose.position.z,
          forwardX: fwdX,
          forwardZ: fwdZ,
        };
        fsm.peakRollbackM = Math.max(0, tick.rollbackMeters);
        fsm.seriousLogged = false;
        fsm.minorLogged = false;
      } else {
        return false;
      }
    }

    const dx = tick.pose.position.x - fsm.anchor.x;
    const dz = tick.pose.position.z - fsm.anchor.z;
    const signedProgress = dx * fsm.anchor.forwardX + dz * fsm.anchor.forwardZ;
    const analyticRollback = signedProgress < 0 ? -signedProgress : 0;
    const currentRollback = Math.max(tick.rollbackMeters, analyticRollback);

    if (currentRollback > fsm.peakRollbackM) {
      fsm.peakRollbackM = currentRollback;
    }
    if (fsm.peakRollbackM > this.maxRecordedRollbackM) {
      this.maxRecordedRollbackM = fsm.peakRollbackM;
    }

    const liveSeverity = classifyRollbackSeverity(fsm.peakRollbackM);
    if (liveSeverity === 'serious' && !fsm.seriousLogged) {
      fsm.seriousLogged = true;
      newFaults.push(
        this.pushFault(
          tick,
          'TD553-B-08',
          'serious',
          {
            zhHK: '15%斜路起步溜後達 0.50 米或以上',
            en: 'Hill-start rollback reached 0.50 m or more on 15% slope',
          },
          Number(fsm.peakRollbackM.toFixed(3)),
          'm',
        ),
      );
    }

    // Completed clean uphill pull-away past the stop anchor
    if (signedProgress >= HILL_PULLAWAY_DISTANCE_M) {
      if (!fsm.seriousLogged && !fsm.minorLogged && liveSeverity === 'minor') {
        fsm.minorLogged = true;
        newFaults.push(
          this.pushFault(
            tick,
            'TD553-B-08',
            'minor',
            {
              zhHK: '15%斜路起步輕微溜後（少於 0.50 米）',
              en: 'Minor hill-start rollback (< 0.50 m) on 15% slope',
            },
            Number(fsm.peakRollbackM.toFixed(3)),
            'm',
          ),
        );
      }
      fsm.anchor = null;
      fsm.peakRollbackM = 0;
      fsm.seriousLogged = false;
      fsm.minorLogged = false;
      if (!fsm.completed) {
        fsm.completed = true;
        return true;
      }
    }

    return false;
  }

  /**
   * Flushes any pending episode-end minor fault (such as a `< 0.50 m` hill rollback that
   * stopped before climbing 1.2 m) or evaluates current parking bay alignment on manual submit.
   */
  private flushPendingOnFinalize(): void {
    const tick = this.prevTick;
    if (!tick) {
      return;
    }
    const pendingFaults: FaultEvent[] = [];

    // Flush pending minor hill rollback (e.g. 0.49 m stopped before full uphill pull-away)
    if (this.hillFsm.anchor !== null && !this.hillFsm.seriousLogged && !this.hillFsm.minorLogged) {
      const sev = classifyRollbackSeverity(this.hillFsm.peakRollbackM);
      if (sev === 'minor') {
        this.hillFsm.minorLogged = true;
        this.pushFault(
          tick,
          'TD553-B-08',
          'minor',
          {
            zhHK: '15%斜路起步輕微溜後（少於 0.50 米）',
            en: 'Minor hill-start rollback (< 0.50 m) on 15% slope',
          },
          Number(this.hillFsm.peakRollbackM.toFixed(3)),
          'm',
        );
      }
    }

    // If user manually finalizes during S-bay or L-bay drill while overlapping bay, grade bay position
    const vehicleObb = getVehicleObb2D(
      { x: tick.pose.position.x, z: tick.pose.position.z },
      tick.pose.yawRad,
      this.vehicleSpec,
    );
    if (
      this.station === 's_park' &&
      !this.sBayFsm.completed &&
      this.sBayFsm.reverseArmed &&
      this.sBayZone &&
      obbIntersectsObb(vehicleObb, this.sBayZone.obb)
    ) {
      this.gradeBayStop('s_park', this.sBayZone.obb, null, vehicleObb, tick, pendingFaults);
      this.sBayFsm.completed = true;
      this.markStationCompleted('s_park');
    }
    if (
      this.station === 'l_park' &&
      !this.lBayFsm.completed &&
      this.lBayFsm.reverseArmed &&
      this.lBayZone &&
      obbIntersectsObb(vehicleObb, this.lBayZone.obb)
    ) {
      this.gradeBayStop(
        'l_park',
        this.lBayZone.obb,
        this.lgvRearBoxZone?.obb ?? null,
        vehicleObb,
        tick,
        pendingFaults,
      );
      this.lBayFsm.completed = true;
      this.markStationCompleted('l_park');
    }
  }

  getSummary(): PartGradingSummary {
    return this.cachedSummary;
  }

  getObservations(): readonly RawFaultObservation[] {
    return this.observations;
  }

  getSnapshot(): PartBEngineSnapshot {
    let status: PartBEngineRunStatus = 'in_progress';
    if (this.cachedSummary.seriousCount > 0) {
      status = 'failed';
    } else if (this.station !== 'full_part_b' && this.completedStations.includes(this.station)) {
      status = 'passed';
    } else if (
      this.station === 'full_part_b' &&
      this.completedStations.includes('s_park') &&
      this.completedStations.includes('l_park') &&
      this.completedStations.includes('three_point') &&
      this.completedStations.includes('slope_start')
    ) {
      status = 'passed';
    }

    const latestFault =
      this.cachedSummary.events.length > 0
        ? (this.cachedSummary.events[this.cachedSummary.events.length - 1] ?? null)
        : null;

    return {
      status,
      activeStation: this.station,
      completedStations: [...this.completedStations],
      minorCount: this.cachedSummary.minorCount,
      seriousCount: this.cachedSummary.seriousCount,
      escalatedItemIds: this.cachedSummary.escalatedItemIds,
      latestFault,
      threePointLegCount: this.threePointFsm.legCount,
      peakSlopeRollbackMeters: this.maxRecordedRollbackM,
    };
  }

  /**
   * Pure, strictly read-only snapshot of the current YellowSheetReport.
   * Never mutates FSM state, never marks stations completed, and never emits new faults.
   */
  peekReport(options?: {
    readonly completedAtIso?: string;
    readonly partCObservations?: readonly RawFaultObservation[];
    readonly partCSummary?: PartGradingSummary;
  }): YellowSheetReport {
    const completedAtIso = options?.completedAtIso ?? new Date().toISOString();
    const durationMs =
      this.firstTickMs !== null ? Math.max(0, this.lastTickMs - this.firstTickMs) : 0;
    const evaluationComplete = this.getSnapshot().status !== 'in_progress';

    return buildYellowSheetReport({
      reportId: this.reportId,
      examMode: this.examMode,
      vehicleSpecId: this.vehicleSpec.id,
      ...(this.routeId === undefined ? {} : { routeId: this.routeId }),
      startedAtIso: this.startedAtIso,
      completedAtIso,
      durationMs,
      partBSummary: this.cachedSummary,
      evaluationComplete,
      ...(options?.partCObservations === undefined
        ? {}
        : { partCObservations: options.partCObservations }),
      ...(options?.partCSummary === undefined ? {} : { partCSummary: options.partCSummary }),
      catalog: this.catalog,
    });
  }

  /**
   * Produces the final deterministic `YellowSheetReport` (single-part or Combined Test).
   * Strictly idempotent: pending episode faults/bay stops flush at most once until `reset()`.
   */
  finalize(options?: {
    readonly completedAtIso?: string;
    readonly partCObservations?: readonly RawFaultObservation[];
    readonly partCSummary?: PartGradingSummary;
  }): YellowSheetReport {
    if (!this.finalized) {
      this.flushPendingOnFinalize();
      this.finalized = true;
    }
    const hasCustomOptions =
      options?.completedAtIso !== undefined ||
      options?.partCObservations !== undefined ||
      options?.partCSummary !== undefined;
    if (!hasCustomOptions && this.cachedFinalReport !== null) {
      return this.cachedFinalReport;
    }
    const report = this.peekReport(options);
    if (!hasCustomOptions && report.evaluationComplete !== false) {
      this.cachedFinalReport = report;
    }
    return report;
  }
}
