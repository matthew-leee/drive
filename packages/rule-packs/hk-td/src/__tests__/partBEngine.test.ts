import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  type GearPosition,
  type Pose3D,
  type VehicleSpec,
} from '@hk-drive/contracts';
import { PART_B_MAP_ZONES, getVehicleObb2D } from '@hk-drive/world-hk/spec';
import { describe, expect, it } from 'vitest';
import {
  HK_TD553_CATALOG,
  HkTd553GradingError,
  PartBRuleEngine,
  buildYellowSheetReport,
  classifyReverseReadjustment,
  classifyRollbackSeverity,
  evaluateBayAlignment,
  evaluateHazardContacts,
  evaluateLgvRearBox,
  evaluatePartFaults,
  findMainlandMandarinisms,
  findSimplifiedCharacters,
  resolveExamResultState,
  type PartBStationId,
  type RawFaultObservation,
} from '../index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function yawQuat(yawRad: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) };
}

function poseAt(x: number, z: number, yawRad: number, y = 0): Pose3D {
  return { position: { x, y, z }, rotation: yawQuat(yawRad), yawRad };
}

interface TickOpts {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly speed?: number;
  readonly gear?: GearPosition;
  readonly steer?: number;
  readonly handbrake?: boolean;
  readonly stalled?: boolean;
  readonly slope?: number;
  readonly rollback?: number;
}

let tickCounter = 0;
function nextTs(runId: number): number {
  tickCounter += 1;
  return runId * 100000 + tickCounter * 100;
}

function makeTick(opts: TickOpts, timestampMs: number): {
  timestampMs: number;
  simTick: number;
  pose: Pose3D;
  speedMps: number;
  speedKph: number;
  gear: GearPosition;
  steerAngleRad: number;
  handbrakeEngaged: boolean;
  stalled: boolean;
  signal: 'off';
  slopeGradeRatio: number;
  rollbackMeters: number;
} {
  const speedMps = opts.speed ?? 0;
  return {
    timestampMs,
    simTick: timestampMs / 100,
    pose: poseAt(opts.x, opts.z, opts.yaw),
    speedMps,
    speedKph: speedMps * 3.6,
    gear: opts.gear ?? 'D',
    steerAngleRad: opts.steer ?? 0,
    handbrakeEngaged: opts.handbrake ?? false,
    stalled: opts.stalled ?? false,
    signal: 'off' as const,
    slopeGradeRatio: opts.slope ?? 0,
    rollbackMeters: opts.rollback ?? 0,
  };
}

function makeEngine(spec: VehicleSpec, station: PartBStationId, reportId: string): PartBRuleEngine {
  return new PartBRuleEngine({ examMode: 'mock_part_b', vehicleSpec: spec, station, reportId });
}

/**
 * Reverses the vehicle 0.20 m into the target bay pose (arming the reverse FSM honestly)
 * and stops with handbrake engaged.
 */
function parkByReversing(
  engine: PartBRuleEngine,
  x: number,
  z: number,
  yaw: number,
  runId: number,
) {
  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);
  // Start 0.20 m forward along heading, then reverse in two 0.10 m steps to (x, z)
  engine.step(
    makeTick({ x: x + fwdX * 0.2, z: z + fwdZ * 0.2, yaw, speed: 0.5, gear: 'R' }, nextTs(runId)),
  );
  engine.step(
    makeTick({ x: x + fwdX * 0.1, z: z + fwdZ * 0.1, yaw, speed: 0.5, gear: 'R' }, nextTs(runId)),
  );
  engine.step(makeTick({ x, z, yaw, speed: 0.5, gear: 'R' }, nextTs(runId)));
  return engine.step(makeTick({ x, z, yaw, speed: 0, gear: 'R', handbrake: true }, nextTs(runId)));
}

const HATCH = PHASE1_VEHICLE_SPECS.hatchback_1a;
const VAN = PHASE1_VEHICLE_SPECS.van_2;
const VAN_A = PHASE1_VEHICLE_SPECS.van_2a;

// S-bay / L-bay / LGV OBBs from PART_B_MAP_ZONES (pinned golden coordinates).
const S_BAY_OBB = { center: { x: -26.0, z: -22.0 }, halfExtents: { x: 1.3, z: 3.25 }, yawRad: 0 };
const LGV_BOX_OBB = { center: { x: 4.0, z: -30.5 }, halfExtents: { x: 1.4, z: 0.5 }, yawRad: 0 };

function obs(eventId: string, itemId: string, severity: 'minor' | 'serious'): RawFaultObservation {
  return {
    eventId,
    itemId,
    severity,
    timestampMs: 5000,
    simTick: 300,
    worldPosition: { x: 0, y: 0, z: 0 },
    speedKph: 0,
  };
}

// ---------------------------------------------------------------------------
// 1. Hazard contacts (TD553-B-06) + clean parks
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — hazard contacts (TD553-B-06)', () => {
  it('clean S park yields 0 faults and PART_B_PASS', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-s-clean');
    const r = parkByReversing(engine, -26, -22, Math.PI, 1);
    expect(r.newFaults).toHaveLength(0);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.getSummary().seriousCount).toBe(0);
    expect(engine.getSnapshot().completedStations).toContain('s_park');
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('clean L park yields 0 faults and PART_B_PASS', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'l_park', 'golden-l-clean');
    parkByReversing(engine, 4, -28, Math.PI, 2);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.getSummary().seriousCount).toBe(0);
    expect(engine.getSnapshot().completedStations).toContain('l_park');
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('S-bay kerb back clip logs TD553-B-06 serious and fails', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-s-kerb');
    const r = engine.step(
      makeTick({ x: -28.5, z: -22, yaw: 0, speed: 0.5, gear: 'D' }, nextTs(3)),
    );
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-06' && f.severity === 'serious')).toBe(
      true,
    );
    expect(engine.getSummary().seriousCount).toBeGreaterThanOrEqual(1);
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it.each([31.2, 24.8])('L-bay cone clip at z=-%.1f logs TD553-B-06 serious', (cz) => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'l_park', `golden-l-cone-${cz}`);
    // cone_l_nw / cone_l_sw at x=2.35
    const r = engine.step(
      makeTick({ x: 2.35, z: -cz, yaw: 0, speed: 0.5, gear: 'D' }, nextTs(4)),
    );
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-06')).toBe(true);
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('3-point kerb/railing overlap logs TD553-B-06 with kerb and railing kinds', () => {
    const vehicleObb = getVehicleObb2D({ x: -20, z: 18.05 }, 0, HATCH);
    const hits = evaluateHazardContacts(vehicleObb, PART_B_MAP_ZONES);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    // Vehicle at the kerb line also overlaps the adjacent railing line (zones 0.3 m apart,
    // vehicle 4.05 m long): assert both kinds are reported, not a single zone.
    const kinds = new Set(hits.map((h) => h.kind));
    expect(kinds.has('kerb')).toBe(true);
    expect(kinds.has('railing')).toBe(true);
    expect(hits.some((h) => h.zoneId === 'part_b_3pt_kerb_north')).toBe(true);

    tickCounter = 0;
    const engine = makeEngine(HATCH, 'three_point', 'golden-3pt-kerb');
    const r = engine.step(
      makeTick({ x: -20, z: 18.05, yaw: 0, speed: 0.5, gear: 'D' }, nextTs(5)),
    );
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-06' && f.severity === 'serious')).toBe(
      true,
    );
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('pure hazard evaluator classifies cone hits as kind=cone', () => {
    const vehicleObb = getVehicleObb2D({ x: 2.35, z: -31.2 }, 0, HATCH);
    const hits = evaluateHazardContacts(vehicleObb, PART_B_MAP_ZONES);
    expect(hits.some((h) => h.kind === 'cone')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Bay alignment (TD553-B-01 / B-02)
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — bay alignment', () => {
  it('pure: large S-bay overhang is serious', () => {
    const vehicleObb = getVehicleObb2D({ x: -24.0, z: -22 }, Math.PI, HATCH);
    const result = evaluateBayAlignment(vehicleObb, S_BAY_OBB);
    expect(result.fullyContained).toBe(false);
    expect(result.severity).toBe('serious');
    expect(result.maxOverhangM).toBeGreaterThan(0.08);
  });

  it('pure: 5 cm S-bay overhang is minor', () => {
    const vehicleObb = getVehicleObb2D({ x: -25.5, z: -22 }, Math.PI, HATCH);
    const result = evaluateBayAlignment(vehicleObb, S_BAY_OBB);
    expect(result.fullyContained).toBe(false);
    expect(result.maxOverhangM).toBeCloseTo(0.05, 6);
    expect(result.severity).toBe('minor');
  });

  it('pure: contained 13-degree skew is minor via heading', () => {
    const yaw = Math.PI + (13 * Math.PI) / 180;
    const vehicleObb = getVehicleObb2D({ x: -26, z: -22 }, yaw, HATCH);
    const result = evaluateBayAlignment(vehicleObb, S_BAY_OBB);
    expect(result.fullyContained).toBe(true);
    expect(result.headingErrorDeg).toBeGreaterThan(12);
    expect(result.severity).toBe('minor');
    // Skewed pose must still be hazard-free.
    expect(evaluateHazardContacts(vehicleObb, PART_B_MAP_ZONES)).toHaveLength(0);
  });

  it('engine: S-bay overhang serious fails Part B', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-bay-serious');
    // Center within bay margin so grading triggers: cx=-25 gives 0.55 m overhang.
    const r = parkByReversing(engine, -25.0, -22, Math.PI, 6);
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-01' && f.severity === 'serious')).toBe(
      true,
    );
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('engine: contained 13-degree skew is minor PASS with no serious', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-bay-skew');
    const yaw = Math.PI + (13 * Math.PI) / 180;
    const r = parkByReversing(engine, -26, -22, yaw, 7);
    expect(r.newFaults).toHaveLength(1);
    expect(r.newFaults[0]?.itemId).toBe('TD553-B-01');
    expect(r.newFaults[0]?.severity).toBe('minor');
    expect(engine.getSummary().seriousCount).toBe(0);
    const report = engine.finalize();
    expect(report.resultState).toBe('PART_B_PASS');
  });
});

// ---------------------------------------------------------------------------
// 3. LGV rear box (TD553-B-03)
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — LGV 1.0 m rear box (TD553-B-03)', () => {
  it('pure: van_2 at depth 0.50 m is compliant', () => {
    const vehicleObb = getVehicleObb2D({ x: 4, z: -28.15 }, Math.PI, VAN);
    const result = evaluateLgvRearBox(vehicleObb, LGV_BOX_OBB, VAN);
    expect(result.applicable).toBe(true);
    expect(result.rearDepthMeters).toBeCloseTo(0.5, 6);
    expect(result.compliant).toBe(true);
    expect(result.severity).toBeNull();
  });

  it('pure: van_2 at depth 1.15 m is serious', () => {
    const vehicleObb = getVehicleObb2D({ x: 4, z: -27.5 }, Math.PI, VAN);
    const result = evaluateLgvRearBox(vehicleObb, LGV_BOX_OBB, VAN);
    expect(result.rearDepthMeters).toBeCloseTo(1.15, 6);
    expect(result.severity).toBe('serious');
  });

  it('pure: van_2 overhung at depth -0.10 m is serious', () => {
    const vehicleObb = getVehicleObb2D({ x: 4, z: -28.75 }, Math.PI, VAN);
    const result = evaluateLgvRearBox(vehicleObb, LGV_BOX_OBB, VAN);
    expect(result.rearDepthMeters).toBeCloseTo(-0.1, 6);
    expect(result.severity).toBe('serious');
  });

  it('pure: hatchback has no LGV requirement (not applicable)', () => {
    const vehicleObb = getVehicleObb2D({ x: 4, z: -27.5 }, Math.PI, HATCH);
    const result = evaluateLgvRearBox(vehicleObb, LGV_BOX_OBB, HATCH);
    expect(result.applicable).toBe(false);
    expect(result.severity).toBeNull();
  });

  it('pure: van_2a at depth 0.50 m is compliant', () => {
    const vehicleObb = getVehicleObb2D({ x: 4, z: -28.15 }, Math.PI, VAN_A);
    const result = evaluateLgvRearBox(vehicleObb, LGV_BOX_OBB, VAN_A);
    expect(result.rearDepthMeters).toBeCloseTo(0.5, 6);
    expect(result.compliant).toBe(true);
  });

  it('engine: van_2 compliant L park passes with 0 faults', () => {
    tickCounter = 0;
    const engine = makeEngine(VAN, 'l_park', 'golden-lgv-pass');
    parkByReversing(engine, 4, -28.15, Math.PI, 8);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('engine: van_2a compliant L park passes with 0 faults', () => {
    tickCounter = 0;
    const engine = makeEngine(VAN_A, 'l_park', 'golden-lgva-pass');
    parkByReversing(engine, 4, -28.15, Math.PI, 9);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('engine: van_2 short-of-box (1.15 m) logs only TD553-B-03 serious and fails', () => {
    tickCounter = 0;
    const engine = makeEngine(VAN, 'l_park', 'golden-lgv-fail');
    const r = parkByReversing(engine, 4, -27.5, Math.PI, 10);
    expect(r.newFaults).toHaveLength(1);
    expect(r.newFaults[0]?.itemId).toBe('TD553-B-03');
    expect(r.newFaults[0]?.severity).toBe('serious');
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('engine: van_2 overhung (-0.10 m) logs TD553-B-03 (bay overhang coexists)', () => {
    tickCounter = 0;
    const engine = makeEngine(VAN, 'l_park', 'golden-lgv-overhang');
    const r = parkByReversing(engine, 4, -28.75, Math.PI, 11);
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-03' && f.severity === 'serious')).toBe(
      true,
    );
    // Depth -0.10 puts the rear 0.10 m outside the bay (serious TD553-B-02 coexists);
    // the kerb is NOT hit (0.075 m gap), so exactly two faults are expected.
    // This documents the finalize-flush / bay-vs-box interplay for the overhung case.
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-02')).toBe(true);
    expect(r.newFaults.some((f) => f.itemId === 'TD553-B-06')).toBe(false);
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('engine: hatchback L park at same pose is not subject to B-03', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'l_park', 'golden-hatch-l');
    const r = parkByReversing(engine, 4, -27.5, Math.PI, 12);
    expect(r.newFaults).toHaveLength(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });
});

// ---------------------------------------------------------------------------
// 4. One-attempt reverse (TD553-B-04)
// ---------------------------------------------------------------------------

function driveReverseThenForward(
  spec: VehicleSpec,
  station: PartBStationId,
  startX: number,
  startZ: number,
  fwdGear: GearPosition,
  reportId: string,
): { engine: PartBRuleEngine; faultAfter20cm: boolean; faultAfter30cm: boolean } {
  tickCounter = 0;
  const engine = makeEngine(spec, station, reportId);
  // Anchor tick.
  engine.step(makeTick({ x: startX, z: startZ, yaw: Math.PI, speed: 0.5, gear: 'R' }, nextTs(20)));
  let z = startZ;
  // Reverse 0.30 m (6 x 0.05 backward: yaw PI forward=+Z, so -Z is backward).
  for (let i = 0; i < 6; i += 1) {
    z -= 0.05;
    engine.step(makeTick({ x: startX, z, yaw: Math.PI, speed: 0.5, gear: 'R' }, nextTs(20)));
  }
  // Forward 0.20 m: within 0.25 tolerance.
  for (let i = 0; i < 4; i += 1) {
    z += 0.05;
    engine.step(makeTick({ x: startX, z, yaw: Math.PI, speed: 0.5, gear: fwdGear }, nextTs(20)));
  }
  const faultAfter20cm = engine.getSummary().events.some((e) => e.itemId === 'TD553-B-04');
  // Forward a further 0.10 m (total 0.30 m): exceeds threshold.
  for (let i = 0; i < 2; i += 1) {
    z += 0.05;
    engine.step(makeTick({ x: startX, z, yaw: Math.PI, speed: 0.5, gear: fwdGear }, nextTs(20)));
  }
  const faultAfter30cm = engine.getSummary().events.some((e) => e.itemId === 'TD553-B-04');
  return { engine, faultAfter20cm, faultAfter30cm };
}

describe('DRV-011 PartB golden — one-attempt reverse (TD553-B-04)', () => {
  it('pure classifier boundaries: 0.25 m null, 0.30 m serious', () => {
    expect(classifyReverseReadjustment(0.25)).toBeNull();
    expect(classifyReverseReadjustment(0.3)).toBe('serious');
  });

  it('S-bay: 20 cm readjustment tolerated, 30 cm fails', () => {
    const { engine, faultAfter20cm, faultAfter30cm } = driveReverseThenForward(
      HATCH,
      's_park',
      -20,
      -22,
      'D',
      'golden-once-s',
    );
    expect(faultAfter20cm).toBe(false);
    expect(faultAfter30cm).toBe(true);
    const ev = engine.getSummary().events.find((e) => e.itemId === 'TD553-B-04');
    expect(ev?.severity).toBe('serious');
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('L-bay (manual gear 1): 20 cm tolerated, 30 cm fails', () => {
    const { engine, faultAfter20cm, faultAfter30cm } = driveReverseThenForward(
      VAN,
      'l_park',
      10,
      -28,
      '1',
      'golden-once-l',
    );
    expect(faultAfter20cm).toBe(false);
    expect(faultAfter30cm).toBe(true);
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });
});

// ---------------------------------------------------------------------------
// 5. 3-point turn (TD553-B-05 / TD553-B-11)
// ---------------------------------------------------------------------------

interface LegDef {
  readonly dir: 'F' | 'R';
  readonly dist: number;
  readonly yawDelta: number;
}

function driveThreePoint(
  legs: readonly LegDef[],
  withGlances: boolean,
  reportId: string,
): PartBRuleEngine {
  tickCounter = 0;
  const engine = makeEngine(HATCH, 'three_point', reportId);
  let x = -30;
  let z = 22;
  let yaw = -Math.PI / 2;
  let ts = 1000;
  tickCounter = 1;
  engine.step(makeTick({ x, z, yaw, speed: 0.5, gear: 'D' }, ts));
  for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
    const leg = legs[legIdx];
    if (leg === undefined) throw new Error('missing leg');
    if (legIdx > 0 && withGlances) {
      const glanceAt = ts + 100;
      engine.recordGlance({
        direction: leg.dir === 'F' ? 'right' : 'left',
        startedAtMs: glanceAt - 300,
        reachedThresholdAtMs: glanceAt,
        endedAtMs: glanceAt,
        durationMs: 300,
        peakYawDeg: 100,
        verified: true,
      });
    }
    const steps = Math.round(leg.dist / 0.05);
    const perStepYaw = leg.yawDelta / steps;
    for (let s = 0; s < steps; s += 1) {
      yaw += perStepYaw;
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const sign = leg.dir === 'F' ? 1 : -1;
      x += fx * 0.05 * sign;
      z += fz * 0.05 * sign;
      ts += 100;
      engine.step(
        makeTick({ x, z, yaw, speed: 0.5, gear: leg.dir === 'F' ? 'D' : 'R' }, ts),
      );
    }
  }
  return engine;
}

describe('DRV-011 PartB golden — 3-point turn (TD553-B-05 / TD553-B-11)', () => {
  it('3-leg with glances completes cleanly with no B-05 and no B-11', () => {
    const total = (160 * Math.PI) / 180;
    const engine = driveThreePoint(
      [
        { dir: 'F', dist: 0.6, yawDelta: total / 3 },
        { dir: 'R', dist: 0.6, yawDelta: total / 3 },
        { dir: 'F', dist: 1.2, yawDelta: total / 3 },
      ],
      true,
      'golden-3pt-3leg',
    );
    expect(engine.getSnapshot().completedStations).toContain('three_point');
    expect(engine.getSnapshot().threePointLegCount).toBe(3);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('3-leg without glances logs 2x TD553-B-11 minors but still passes', () => {
    const total = (160 * Math.PI) / 180;
    const engine = driveThreePoint(
      [
        { dir: 'F', dist: 0.6, yawDelta: total / 3 },
        { dir: 'R', dist: 0.6, yawDelta: total / 3 },
        { dir: 'F', dist: 1.2, yawDelta: total / 3 },
      ],
      false,
      'golden-3pt-noglance',
    );
    const b11 = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-11');
    expect(b11).toHaveLength(2);
    expect(b11.every((e) => e.severity === 'minor')).toBe(true);
    expect(engine.getSummary().events.some((e) => e.itemId === 'TD553-B-05')).toBe(false);
    expect(engine.getSummary().seriousCount).toBe(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('4-leg with final stop logs TD553-B-05 minor and passes', () => {
    const total = (160 * Math.PI) / 180;
    // Inline drive with stop so final pose is known.
    const legs: readonly LegDef[] = [
      { dir: 'F', dist: 0.6, yawDelta: total / 4 },
      { dir: 'R', dist: 0.6, yawDelta: total / 4 },
      { dir: 'F', dist: 0.6, yawDelta: total / 4 },
      { dir: 'R', dist: 0.6, yawDelta: total / 4 },
    ];
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'three_point', 'golden-3pt-4leg-stop');
    let x = -30;
    let z = 22;
    let yaw = -Math.PI / 2;
    let ts = 1000;
    engine.step(makeTick({ x, z, yaw, speed: 0.5, gear: 'D' }, ts));
    for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
      const leg = legs[legIdx];
      if (leg === undefined) throw new Error('missing leg');
      if (legIdx > 0) {
        const glanceAt = ts + 100;
        engine.recordGlance({
          direction: leg.dir === 'F' ? 'right' : 'left',
          startedAtMs: glanceAt - 300,
          reachedThresholdAtMs: glanceAt,
          endedAtMs: glanceAt,
          durationMs: 300,
          peakYawDeg: 100,
          verified: true,
        });
      }
      const steps = Math.round(leg.dist / 0.05);
      const perStepYaw = leg.yawDelta / steps;
      for (let s = 0; s < steps; s += 1) {
        yaw += perStepYaw;
        const fx = -Math.sin(yaw);
        const fz = -Math.cos(yaw);
        const sign = leg.dir === 'F' ? 1 : -1;
        x += fx * 0.05 * sign;
        z += fz * 0.05 * sign;
        ts += 100;
        engine.step(
          makeTick({ x, z, yaw, speed: 0.5, gear: leg.dir === 'F' ? 'D' : 'R' }, ts),
        );
      }
    }
    ts += 100;
    engine.step(makeTick({ x, z, yaw, speed: 0, gear: 'R' }, ts));
    expect(engine.getSnapshot().completedStations).toContain('three_point');
    expect(engine.getSnapshot().threePointLegCount).toBe(4);
    const b05 = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-05');
    expect(b05).toHaveLength(1);
    expect(b05[0]?.severity).toBe('minor');
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('5-leg logs TD553-B-05 serious and fails', () => {
    const total = (160 * Math.PI) / 180;
    const legs: readonly LegDef[] = [
      { dir: 'F', dist: 0.6, yawDelta: total / 5 },
      { dir: 'R', dist: 0.6, yawDelta: total / 5 },
      { dir: 'F', dist: 0.6, yawDelta: total / 5 },
      { dir: 'R', dist: 0.6, yawDelta: total / 5 },
      { dir: 'F', dist: 0.6, yawDelta: total / 5 },
    ];
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'three_point', 'golden-3pt-5leg');
    let x = -30;
    let z = 22;
    let yaw = -Math.PI / 2;
    let ts = 1000;
    engine.step(makeTick({ x, z, yaw, speed: 0.5, gear: 'D' }, ts));
    for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
      const leg = legs[legIdx];
      if (leg === undefined) throw new Error('missing leg');
      if (legIdx > 0) {
        const glanceAt = ts + 100;
        engine.recordGlance({
          direction: leg.dir === 'F' ? 'right' : 'left',
          startedAtMs: glanceAt - 300,
          reachedThresholdAtMs: glanceAt,
          endedAtMs: glanceAt,
          durationMs: 300,
          peakYawDeg: 100,
          verified: true,
        });
      }
      const steps = Math.round(leg.dist / 0.05);
      const perStepYaw = leg.yawDelta / steps;
      for (let s = 0; s < steps; s += 1) {
        yaw += perStepYaw;
        const fx = -Math.sin(yaw);
        const fz = -Math.cos(yaw);
        const sign = leg.dir === 'F' ? 1 : -1;
        x += fx * 0.05 * sign;
        z += fz * 0.05 * sign;
        ts += 100;
        engine.step(
          makeTick({ x, z, yaw, speed: 0.5, gear: leg.dir === 'F' ? 'D' : 'R' }, ts),
        );
      }
    }
    expect(engine.getSnapshot().threePointLegCount).toBe(5);
    const b05 = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-05');
    expect(b05).toHaveLength(1);
    expect(b05[0]?.severity).toBe('serious');
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });
});

// ---------------------------------------------------------------------------
// 6. Dry steering (TD553-B-07)
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — dry steering (TD553-B-07)', () => {
  it('3 stationary sweeps escalate on the 3rd to serious FAIL', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'golden-dry-3x');
    let ts = 1000;
    const steers: readonly number[] = [0, 0.55, 0, 0.55, 0, 0.55, 0, 0.55, 0, 0.55, 0, 0.55, 0, 0.55, 0];
    for (const steer of steers) {
      engine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0, steer }, ts));
      ts += 100;
    }
    const events = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-07');
    expect(events).toHaveLength(3);
    expect(events[0]?.severity).toBe('minor');
    expect(events[1]?.severity).toBe('minor');
    expect(events[2]?.severity).toBe('serious');
    expect(events[2]?.escalatedFromMinor).toBe(true);
    expect(engine.getSummary().escalatedItemIds).toContain('TD553-B-07');
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('rolling steering sweep produces 0 faults and passes once slope completes', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'golden-dry-rolling');
    let ts = 1000;
    for (const steer of [0, 0.6, -0.6, 0.6, 0]) {
      engine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0.5, steer }, ts));
      ts += 100;
    }
    expect(engine.getSummary().events).toHaveLength(0);
    // Before station completion, peekReport must report incomplete (never fake PASS)
    expect(engine.peekReport().evaluationComplete).toBe(false);
    // Complete slope_start cleanly
    engine.step(makeTick({ x: 30, z: 20, yaw: 0, speed: 0, gear: 'D', slope: 0.15 }, ts + 100));
    engine.step(makeTick({ x: 30, z: 18.5, yaw: 0, speed: 1, gear: 'D', slope: 0.15 }, ts + 200));
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('single dry steer is minor PASS once station completes', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'golden-dry-1x');
    engine.step(makeTick({ x: 30, z: 20, yaw: 0, speed: 0, steer: 0, slope: 0.15 }, 1000));
    engine.step(makeTick({ x: 30, z: 20, yaw: 0, speed: 0, steer: 0.55, slope: 0.15 }, 1100));
    const events = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-07');
    expect(events).toHaveLength(1);
    expect(events[0]?.severity).toBe('minor');
    // Complete slope pullaway
    engine.step(makeTick({ x: 30, z: 18.5, yaw: 0, speed: 1, steer: 0, slope: 0.15 }, 1200));
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });
});

// ---------------------------------------------------------------------------
// 7. Hill rollback analytic (TD553-B-08)
// ---------------------------------------------------------------------------

function runHill(rollback: number, reportId: string): PartBRuleEngine {
  tickCounter = 0;
  const engine = makeEngine(VAN, 'slope_start', reportId);
  engine.step(makeTick({ x: 30, z: 20, yaw: 0, speed: 0, gear: '1', slope: 0.15 }, nextTs(30)));
  engine.step(
    makeTick(
      { x: 30, z: 20 + rollback, yaw: 0, speed: 0, gear: '1', slope: 0.15, rollback },
      nextTs(30),
    ),
  );
  engine.step(makeTick({ x: 30, z: 18.7, yaw: 0, speed: 1, gear: '1', slope: 0.15 }, nextTs(30)));
  return engine;
}

describe('DRV-011 PartB golden — hill rollback analytic (TD553-B-08)', () => {
  it('pure boundaries: 0.05 null, 0.49 minor, 0.50 serious, 0.51 serious', () => {
    expect(classifyRollbackSeverity(0.05)).toBeNull();
    expect(classifyRollbackSeverity(0.49)).toBe('minor');
    expect(classifyRollbackSeverity(0.5)).toBe('serious');
    expect(classifyRollbackSeverity(0.51)).toBe('serious');
  });

  it('0.03 m rollback + pullaway passes with 0 faults and completes', () => {
    const engine = runHill(0.03, 'golden-hill-003');
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.getSnapshot().completedStations).toContain('slope_start');
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('0.49 m is minor PASS with seriousCount 0', () => {
    const engine = runHill(0.49, 'golden-hill-049');
    const events = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-08');
    expect(events).toHaveLength(1);
    expect(events[0]?.severity).toBe('minor');
    expect(events[0]?.metricValue).toBeCloseTo(0.49, 6);
    expect(engine.getSummary().seriousCount).toBe(0);
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });

  it('0.51 m is serious FAIL', () => {
    const engine = runHill(0.51, 'golden-hill-051');
    const events = engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-08');
    expect(events).toHaveLength(1);
    expect(events[0]?.severity).toBe('serious');
    expect(events[0]?.metricValue).toBeCloseTo(0.51, 6);
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });
});

// ---------------------------------------------------------------------------
// 8. Per-item 3x escalation
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — per-item 3x escalation', () => {
  it('3x same-item minors escalate to serious FAIL', () => {
    const summary = evaluatePartFaults('partB', [
      obs('esc-1', 'TD553-B-09', 'minor'),
      obs('esc-2', 'TD553-B-09', 'minor'),
      obs('esc-3', 'TD553-B-09', 'minor'),
    ]);
    expect(summary.minorCount).toBe(3);
    expect(summary.seriousCount).toBe(1);
    expect(summary.passed).toBe(false);
    expect(summary.escalatedItemIds).toEqual(['TD553-B-09']);
    expect(summary.events[2]?.severity).toBe('serious');
    expect(summary.events[2]?.escalatedFromMinor).toBe(true);
    expect(resolveExamResultState('mock_part_b', summary.passed)).toBe('PART_B_FAIL');
  });

  it('1x B-07 + 1x B-09 + 1x B-11 (same part_b_control section) does NOT escalate', () => {
    const summary = evaluatePartFaults('partB', [
      obs('mix-1', 'TD553-B-07', 'minor'),
      obs('mix-2', 'TD553-B-09', 'minor'),
      obs('mix-3', 'TD553-B-11', 'minor'),
    ]);
    expect(summary.minorCount).toBe(3);
    expect(summary.seriousCount).toBe(0);
    expect(summary.passed).toBe(true);
    expect(summary.escalatedItemIds).toEqual([]);
    expect(resolveExamResultState('mock_part_b', summary.passed)).toBe('PART_B_PASS');
  });

  it('engine recordObservation 3x B-07 escalates and fails', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'golden-esc-engine');
    engine.recordObservation(obs('obs-1', 'TD553-B-07', 'minor'));
    engine.recordObservation(obs('obs-2', 'TD553-B-07', 'minor'));
    engine.recordObservation(obs('obs-3', 'TD553-B-07', 'minor'));
    const summary = engine.getSummary();
    expect(summary.seriousCount).toBe(1);
    expect(summary.events[2]?.escalatedFromMinor).toBe(true);
    expect(summary.escalatedItemIds).toEqual(['TD553-B-07']);
    // finalize must be callable without extra ticks (no prevTick flush needed).
    engine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0.5 }, nextTs(40)));
    expect(engine.finalize().resultState).toBe('PART_B_FAIL');
  });
});

// ---------------------------------------------------------------------------
// 9. Combined / yellow-sheet reports + language guards
// ---------------------------------------------------------------------------

describe('DRV-011 PartB golden — combined reports + language', () => {
  const cleanBSummary = evaluatePartFaults('partB', []);
  const cleanCSummary = evaluatePartFaults('partC', []);
  const failBSummary = evaluatePartFaults('partB', [obs('cb-fail', 'TD553-B-06', 'serious')]);
  const failCSummary = evaluatePartFaults('partC', [obs('cc-fail', 'TD553-C-03', 'serious')]);

  function combinedState(partB: typeof cleanBSummary, partC: typeof cleanCSummary) {
    const report = buildYellowSheetReport({
      reportId: 'golden-combined',
      examMode: 'mock_combined',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:10:00.000Z',
      durationMs: 600000,
      partBSummary: partB,
      partCSummary: partC,
    });
    return report;
  }

  it('COMBINED_PASS when both parts pass', () => {
    const report = combinedState(cleanBSummary, cleanCSummary);
    expect(report.resultState).toBe('COMBINED_PASS');
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('PART_B_PASS_PART_C_FAIL retains Part B pass', () => {
    const report = combinedState(cleanBSummary, failCSummary);
    expect(report.resultState).toBe('PART_B_PASS_PART_C_FAIL');
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('PART_B_FAIL_PART_C_PASS retains Part C pass', () => {
    const report = combinedState(failBSummary, cleanCSummary);
    expect(report.resultState).toBe('PART_B_FAIL_PART_C_PASS');
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('COMBINED_FAIL when both fail', () => {
    const report = combinedState(failBSummary, failCSummary);
    expect(report.resultState).toBe('COMBINED_FAIL');
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('mock_part_b PASS / FAIL', () => {
    const pass = buildYellowSheetReport({
      reportId: 'golden-pb-pass',
      examMode: 'mock_part_b',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:01:00.000Z',
      durationMs: 60000,
      partBSummary: cleanBSummary,
    });
    expect(pass.resultState).toBe('PART_B_PASS');
    expect(pass.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
    const fail = buildYellowSheetReport({
      reportId: 'golden-pb-fail',
      examMode: 'mock_part_b',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:01:00.000Z',
      durationMs: 60000,
      partBSummary: failBSummary,
    });
    expect(fail.resultState).toBe('PART_B_FAIL');
    expect(fail.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('mock_part_c PASS / FAIL', () => {
    const pass = buildYellowSheetReport({
      reportId: 'golden-pc-pass',
      examMode: 'mock_part_c',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:01:00.000Z',
      durationMs: 60000,
      partCSummary: cleanCSummary,
    });
    expect(pass.resultState).toBe('PART_C_PASS');
    expect(pass.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
    const fail = buildYellowSheetReport({
      reportId: 'golden-pc-fail',
      examMode: 'mock_part_c',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:01:00.000Z',
      durationMs: 60000,
      partCSummary: failCSummary,
    });
    expect(fail.resultState).toBe('PART_C_FAIL');
    expect(fail.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
  });

  it('engine finalize: clean S park yields PART_B_PASS with disclaimer and clean language', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-fin-clean');
    parkByReversing(engine, -26, -22, Math.PI, 50);
    const report = engine.finalize({ completedAtIso: '2026-12-07T00:05:00.000Z' });
    expect(report.resultState).toBe('PART_B_PASS');
    expect(report.evaluationComplete).toBe(true);
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
    for (const e of report.partB?.events ?? []) {
      expect(findMainlandMandarinisms(e.detail.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(e.detail.zhHK)).toEqual([]);
    }
  });

  it('engine finalize: hazard yields PART_B_FAIL with clean language', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'golden-fin-fail');
    engine.step(makeTick({ x: -28.5, z: -22, yaw: 0, speed: 0.5, gear: 'D' }, nextTs(51)));
    const report = engine.finalize({ completedAtIso: '2026-12-07T00:05:00.000Z' });
    expect(report.resultState).toBe('PART_B_FAIL');
    expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
    for (const e of report.partB?.events ?? []) {
      expect(findMainlandMandarinisms(e.detail.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(e.detail.zhHK)).toEqual([]);
    }
  });

  it('catalog zhHK strings are free of Mandarinisms and simplified characters', () => {
    for (const item of HK_TD553_CATALOG.items) {
      expect(findMainlandMandarinisms(item.label.zhHK)).toEqual([]);
      expect(findMainlandMandarinisms(item.colloquialHint.zhHK)).toEqual([]);
      expect(findMainlandMandarinisms(item.ruleNotes.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.label.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.colloquialHint.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.ruleNotes.zhHK)).toEqual([]);
    }
  });

  it('combined report event details pass language guards', () => {
    const report = combinedState(failBSummary, failCSummary);
    for (const e of [...(report.partB?.events ?? []), ...(report.partC?.events ?? [])]) {
      expect(findMainlandMandarinisms(e.detail.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(e.detail.zhHK)).toEqual([]);
    }
  });
});

describe('DRV-009 audit regression suite (P1 & P2 fixes)', () => {
  it('P1-2: rejects mismatched future-clock glance (endedAtMs=600000 vs sim=2000) and accepts sim-remapped glances', () => {
    tickCounter = 0;
    const engineBadClock = makeEngine(HATCH, 'three_point', 'reg-glance-offset');
    // Inject a glance stamped on a much larger page clock (600,000 ms) while sim is at ~1,000 ms
    engineBadClock.recordGlance({
      direction: 'right',
      startedAtMs: 599600,
      reachedThresholdAtMs: 599800,
      endedAtMs: 600000,
      durationMs: 400,
      peakYawDeg: 115,
      verified: true,
    });
    // Leg 1 forward (+X) then Leg 2 reverse (-X) inside narrow road
    engineBadClock.step(makeTick({ x: -30, z: 20.4, yaw: -Math.PI / 2, speed: 0.8, gear: 'D' }, 1000));
    engineBadClock.step(makeTick({ x: -29.2, z: 20.4, yaw: -Math.PI / 2, speed: 0.8, gear: 'D' }, 1500));
    engineBadClock.step(makeTick({ x: -29.6, z: 21.0, yaw: -Math.PI / 2, speed: 0.8, gear: 'R' }, 2000));
    const b11Bad = engineBadClock.getSummary().events.filter((e) => e.itemId === 'TD553-B-11');
    expect(b11Bad).toHaveLength(1);

    // Now test simTimestampMs remapping (as App.tsx does when translating performance.now() -> sim time)
    const engineMapped = makeEngine(HATCH, 'three_point', 'reg-glance-mapped');
    engineMapped.step(makeTick({ x: -30, z: 20.4, yaw: -Math.PI / 2, speed: 0.8, gear: 'D' }, 1000));
    engineMapped.step(makeTick({ x: -29.2, z: 20.4, yaw: -Math.PI / 2, speed: 0.8, gear: 'D' }, 1500));
    engineMapped.recordGlance(
      {
        direction: 'right',
        startedAtMs: 599600,
        reachedThresholdAtMs: 599800,
        endedAtMs: 600000,
        durationMs: 400,
        peakYawDeg: 115,
        verified: true,
      },
      1800,
    );
    engineMapped.step(makeTick({ x: -29.6, z: 21.0, yaw: -Math.PI / 2, speed: 0.8, gear: 'R' }, 2000));
    const b11Mapped = engineMapped.getSummary().events.filter((e) => e.itemId === 'TD553-B-11');
    expect(b11Mapped).toHaveLength(0);
  });

  it('P1-3: never fabricates a passing Part C in mock_combined or mock_part_c without Part C data', () => {
    // mock_combined without Part C returns partC=undefined and PART_B_PASS (NOT COMBINED_PASS)
    const engine = new PartBRuleEngine({
      examMode: 'mock_combined',
      vehicleSpec: HATCH,
      station: 's_park',
      reportId: 'reg-no-fake-part-c',
    });
    parkByReversing(engine, -26, -22, Math.PI, 60);
    const report = engine.finalize();
    expect(report.partC).toBeUndefined();
    expect(report.resultState).toBe('PART_B_PASS');

    // mock_part_c without Part C observations or summary must throw
    expect(() =>
      buildYellowSheetReport({
        reportId: 'reg-fake-pc',
        examMode: 'mock_part_c',
        vehicleSpecId: 'hatchback_1a',
        startedAtIso: '2026-12-07T00:00:00.000Z',
        completedAtIso: '2026-12-07T00:01:00.000Z',
        durationMs: 1000,
      }),
    ).toThrow(HkTd553GradingError);
  });

  it('P1-4: peekReport() is strictly pure/non-mutating mid-maneuver and finalize() is idempotent', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 's_park', 'reg-peek-idempotent');
    // Mid-maneuver overlapping bay edge while moving (not parked yet!)
    engine.step(makeTick({ x: -24.8, z: -22, yaw: 0.2, speed: 0.6, gear: 'R' }, 1000));

    // Peeking must NOT mark s_park completed or emit bay-overhang faults
    const peeked = engine.peekReport();
    expect(peeked.partB?.seriousCount).toBe(0);
    expect(peeked.evaluationComplete).toBe(false);
    expect(peeked.partB?.passed).toBe(false);
    expect(peeked.resultState).not.toBe('PART_B_PASS');
    expect(engine.getSnapshot().completedStations).toEqual([]);
    expect(engine.getSnapshot().status).toBe('in_progress');

    // Subsequent clean reverse park inside S-bay still grades cleanly and passes!
    engine.step(makeTick({ x: -26, z: -21.8, yaw: Math.PI, speed: 0.5, gear: 'R' }, 1500));
    engine.step(makeTick({ x: -26, z: -22.0, yaw: Math.PI, speed: 0.5, gear: 'R' }, 1800));
    engine.step(makeTick({ x: -26, z: -22.0, yaw: Math.PI, speed: 0, gear: 'R', handbrake: true }, 2000));
    expect(engine.getSnapshot().completedStations).toEqual(['s_park']);
    expect(engine.getSnapshot().status).toBe('passed');

    // Finalizing twice is strictly idempotent
    const fin1 = engine.finalize();
    const fin2 = engine.finalize();
    expect(fin2).toBe(fin1);
    expect(fin1.evaluationComplete).toBe(true);
    expect(fin1.resultState).toBe('PART_B_PASS');
    expect(fin1.partB?.events).toHaveLength(0);
  });

  it('P2-1: completed hill-start does not re-trigger subsequent TD553-B-08 faults', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'reg-hill-once');
    // Clean hill start on 15% ramp: anchor at z=20 -> climb past 1.2 m to z=18.5
    engine.step(makeTick({ x: 30, z: 20.0, yaw: 0, speed: 0, slope: 0.15, gear: 'D' }, 1000));
    engine.step(makeTick({ x: 30, z: 18.5, yaw: 0, speed: 1.0, slope: 0.15, gear: 'D' }, 2000));
    expect(engine.getSnapshot().completedStations).toContain('slope_start');
    // Later stop and rollback on slope must NOT log new B-08 faults after completion
    engine.step(makeTick({ x: 30, z: 18.5, yaw: 0, speed: 0, slope: 0.15, gear: 'D' }, 3000));
    engine.step(makeTick({ x: 30, z: 19.2, yaw: 0, speed: 0.5, slope: 0.15, rollback: 0.7, gear: 'D' }, 4000));
    expect(engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-08')).toHaveLength(0);
  });

  it('P2-2: passive steering auto-centering while stopped does NOT trigger dry-steer false positives', () => {
    tickCounter = 0;
    const engine = makeEngine(HATCH, 'slope_start', 'reg-dry-recenter');
    // Car arrives rolling at full lock (0.6 rad), stops, and releases wheel smoothly back to 0 three times
    for (let i = 0; i < 3; i += 1) {
      const baseTs = 1000 + i * 2000;
      engine.step(makeTick({ x: 0, z: -i, yaw: 0, speed: 0.5, steer: 0.6 }, baseTs));
      engine.step(makeTick({ x: 0, z: -i, yaw: 0, speed: 0, steer: 0.6 }, baseTs + 100));
      engine.step(makeTick({ x: 0, z: -i, yaw: 0, speed: 0, steer: 0.3 }, baseTs + 200));
      engine.step(makeTick({ x: 0, z: -i, yaw: 0, speed: 0, steer: 0.0 }, baseTs + 300));
    }
    expect(engine.getSummary().events.filter((e) => e.itemId === 'TD553-B-07')).toHaveLength(0);
  });

  it('P2-3: manual-only TD553-B-09 logs stall for Class 1/2 manual and ignores Class 1A auto', () => {
    const manualEngine = makeEngine(PHASE1_VEHICLE_SPECS.sedan_1, 'slope_start', 'reg-stall-manual');
    manualEngine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0, stalled: false }, 1000));
    manualEngine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0, stalled: true }, 1100));
    expect(manualEngine.getSummary().events.filter((e) => e.itemId === 'TD553-B-09')).toHaveLength(1);

    const autoEngine = makeEngine(HATCH, 'slope_start', 'reg-stall-auto');
    autoEngine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0, stalled: false }, 1000));
    autoEngine.step(makeTick({ x: 0, z: 0, yaw: 0, speed: 0, stalled: true }, 1100));
    expect(autoEngine.getSummary().events.filter((e) => e.itemId === 'TD553-B-09')).toHaveLength(0);
  });

  it('DRV-012 P1-1: incomplete exam never produces PART_B_PASS in peekReport() or finalize()', () => {
    for (const examMode of ['mock_part_b', 'mock_combined', 'micro_drill', 'guided'] as const) {
      const engine = new PartBRuleEngine({
        examMode,
        vehicleSpec: HATCH,
        station: 'full_part_b',
        reportId: `drv012-incomplete-${examMode}`,
      });
      expect(engine.getSnapshot().status).toBe('in_progress');
      const peek = engine.peekReport();
      expect(peek.evaluationComplete).toBe(false);
      expect(peek.partB?.passed).toBe(false);
      expect(peek.resultState).toBe('PART_B_FAIL');

      const fin = engine.finalize();
      expect(fin.evaluationComplete).toBe(false);
      expect(fin.partB?.passed).toBe(false);
      expect(fin.resultState).toBe('PART_B_FAIL');
    }
  });

  it('DRV-012 P2-1 (R1): driving forward into s_park or l_park without reversing never passes', () => {
    // Dedicated s_park forward drive-in + handbrake
    const sEngine = makeEngine(HATCH, 's_park', 'drv012-r1-s');
    sEngine.step(makeTick({ x: -26, z: -20, yaw: 0, speed: 0.8, gear: 'D' }, 1000));
    sEngine.step(makeTick({ x: -26, z: -22, yaw: 0, speed: 0.8, gear: 'D' }, 2000));
    sEngine.step(makeTick({ x: -26, z: -22, yaw: 0, speed: 0, gear: 'D', handbrake: true }, 3000));
    expect(sEngine.getSnapshot().status).toBe('in_progress');
    expect(sEngine.getSnapshot().completedStations).toEqual([]);
    expect(sEngine.finalize().evaluationComplete).toBe(false);
    expect(sEngine.finalize().resultState).toBe('PART_B_FAIL');

    // Dedicated l_park forward drive-in + handbrake
    const lEngine = makeEngine(HATCH, 'l_park', 'drv012-r1-l');
    lEngine.step(makeTick({ x: 4, z: -25, yaw: 0, speed: 0.8, gear: 'D' }, 1000));
    lEngine.step(makeTick({ x: 4, z: -28, yaw: 0, speed: 0.8, gear: 'D' }, 2000));
    lEngine.step(makeTick({ x: 4, z: -28, yaw: 0, speed: 0, gear: 'D', handbrake: true }, 3000));
    expect(lEngine.getSnapshot().status).toBe('in_progress');
    expect(lEngine.getSnapshot().completedStations).toEqual([]);
    expect(lEngine.finalize().evaluationComplete).toBe(false);
    expect(lEngine.finalize().resultState).toBe('PART_B_FAIL');
  });

  it('DRV-012 P2-2: stopping on ramp entry apron (z=32, outside slope_zone) never completes slope_start', () => {
    const engine = makeEngine(VAN, 'slope_start', 'drv012-apron');
    // Entry apron at z=32 has grade ~0.075 >= 0.04, but is OUTSIDE slope_zone OBB (z in [10, 30])
    engine.step(makeTick({ x: 30, z: 32.0, yaw: 0, speed: 0, gear: '1', slope: 0.075 }, 1000));
    engine.step(makeTick({ x: 30, z: 30.5, yaw: 0, speed: 1.0, gear: '1', slope: 0.13 }, 2000));
    expect(engine.getSnapshot().completedStations).toEqual([]);
    expect(engine.getSnapshot().status).toBe('in_progress');

    // Now stop properly inside slope_zone (z=20, 15% incline) and climb 1.5 m -> completes!
    engine.step(makeTick({ x: 30, z: 20.0, yaw: 0, speed: 0, gear: '1', slope: 0.15 }, 3000));
    engine.step(makeTick({ x: 30, z: 18.5, yaw: 0, speed: 1.0, gear: '1', slope: 0.15 }, 4000));
    expect(engine.getSnapshot().completedStations).toContain('slope_start');
    expect(engine.finalize().resultState).toBe('PART_B_PASS');
  });
});
