import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  type ControlFrame,
  type TelemetryFrame,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';
import { PART_B_SPAWN_PRESETS } from '@hk-drive/world-hk/spec';
import { VehicleSimulation } from '@hk-drive/sim-core';
import {
  PartBRuleEngine,
  findMainlandMandarinisms,
  findSimplifiedCharacters,
} from '@hk-drive/rule-pack-hk-td';
import { describe, expect, it } from 'vitest';

function makeControl(overrides: Partial<ControlFrame> = {}): ControlFrame {
  return {
    timestampMs: 0,
    seq: 1,
    steer: 0,
    throttle: 0,
    brake: 0,
    clutch: 1,
    handbrake: false,
    gear: 'D',
    signal: 'off',
    horn: false,
    glance: 'center',
    source: 'keyboard',
    ...overrides,
  };
}

function toEngineTick(t: TelemetryFrame): {
  timestampMs: number;
  simTick: number;
  pose: TelemetryFrame['pose'];
  speedMps: number;
  speedKph: number;
  gear: TelemetryFrame['gear'];
  steerAngleRad: number;
  handbrakeEngaged: boolean;
  stalled: boolean;
  signal: TelemetryFrame['signal'];
  slopeGradeRatio: number;
  rollbackMeters: number;
} {
  return {
    timestampMs: t.timestampMs,
    simTick: t.tick,
    pose: t.pose,
    speedMps: t.speedMps,
    speedKph: t.speedKph,
    gear: t.gear,
    steerAngleRad: t.steerAngleRad,
    handbrakeEngaged: t.handbrakeEngaged,
    stalled: t.stalled,
    signal: t.signal,
    slopeGradeRatio: t.slopeGradeRatio,
    rollbackMeters: t.rollbackMeters,
  };
}

function makeEngine(spec: VehicleSpec, reportId: string): PartBRuleEngine {
  return new PartBRuleEngine({
    examMode: 'mock_part_b',
    vehicleSpec: spec,
    station: 'slope_start',
    reportId,
  });
}

async function createSim(vehicleId: VehicleArchetypeId, spawn: typeof PART_B_SPAWN_PRESETS.slope_start.spawn) {
  return VehicleSimulation.create(vehicleId, { spawn });
}

// --- helpers shared by A/B -------------------------------------------------

const SLOPE_SPAWN = PART_B_SPAWN_PRESETS.slope_start.spawn;

describe('DRV-011 PartB physics golden — slope spawn sanity', () => {
  it('slope spawn sits on a 15% grade', async () => {
    const sim = await createSim('van_2', SLOPE_SPAWN);
    try {
      sim.applyControl(makeControl({ gear: '1', clutch: 0, handbrake: true }));
      const t = sim.step();
      expect(Math.abs(t.slopeGradeRatio - 0.15)).toBeLessThan(0.01);
    } finally {
      sim.dispose();
    }
  });
});

describe('DRV-011 PartB physics golden — 0.49 boundary (minor PASS)', () => {
  it('Scenario A: controlled rollback in [0.35,0.49] then bite-point climb logs 1x B-08 minor', async () => {
    const spec = PHASE1_VEHICLE_SPECS.van_2;
    const sim = await createSim('van_2', SLOPE_SPAWN);
    const engine = makeEngine(spec, 'phys-A');
    try {
      // Step 1: settle with handbrake.
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, handbrake: true }));
      let t = sim.step();
      engine.step(toEngineTick(t));
      for (let i = 0; i < 30; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
      }
      expect(t.rollbackMeters).toBe(0);

      // Step 2: release handbrake, clutch depressed, roll back to >=0.35.
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, handbrake: false }));
      for (let i = 0; i < 120; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
        if (t.rollbackMeters >= 0.35) break;
      }
      const peakAtCatch = engine.getSnapshot().peakSlopeRollbackMeters;
      expect(
        peakAtCatch,
        `expected engine peak in [0.35,0.49] at catch, got ${peakAtCatch}`,
      ).toBeGreaterThanOrEqual(0.35);
      expect(peakAtCatch).toBeLessThanOrEqual(0.49);

      // Step 2b: arrest rollback with foot brake (measured +0.04 m during 6 braking ticks;
      // direct bite-point catch from 0.95 m/s would overshoot past 0.50 m — see debug).
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, brake: 1, handbrake: false }));
      for (let i = 0; i < 60; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
        if (t.speedMps < 0.05) break;
      }
      expect(t.speedMps).toBeLessThan(0.05);

      // Step 3: catch with bite point and climb past 1.2 m pullaway.
      sim.applyControl(makeControl({ gear: '1', clutch: 0.52, throttle: 0.35, handbrake: false }));
      for (let i = 0; i < 240; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
        if (
          t.pose.position.z < SLOPE_SPAWN.position.z - 1.2 ||
          engine.getSnapshot().completedStations.includes('slope_start')
        ) {
          break;
        }
      }
      expect(
        t.pose.position.z,
        `expected uphill progress past 1.2 m, z=${t.pose.position.z} stalled=${t.stalled}`,
      ).toBeLessThan(SLOPE_SPAWN.position.z - 1.2);

      const summary = engine.getSummary();
      const b08 = summary.events.filter((e) => e.itemId === 'TD553-B-08');
      expect(b08).toHaveLength(1);
      expect(b08[0]?.severity).toBe('minor');
      expect(b08[0]?.escalatedFromMinor).toBe(false);
      expect(summary.seriousCount).toBe(0);
      const snap = engine.getSnapshot();
      expect(snap.peakSlopeRollbackMeters).toBeGreaterThanOrEqual(0.35);
      expect(snap.peakSlopeRollbackMeters).toBeLessThanOrEqual(0.49);
      const report = engine.finalize();
      expect(report.resultState).toBe('PART_B_PASS');
      expect(report.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
      for (const e of summary.events) {
        expect(findMainlandMandarinisms(e.detail.zhHK)).toEqual([]);
        expect(findSimplifiedCharacters(e.detail.zhHK)).toEqual([]);
      }
    } finally {
      sim.dispose();
    }
  });
});

describe('DRV-011 PartB physics golden — >=0.50 serious (FAIL)', () => {
  it('Scenario B: unbraked rollback >=0.55 logs B-08 serious immediately', async () => {
    const spec = PHASE1_VEHICLE_SPECS.van_2;
    const sim = await createSim('van_2', SLOPE_SPAWN);
    const engine = makeEngine(spec, 'phys-B');
    try {
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, handbrake: true }));
      let t = sim.step();
      engine.step(toEngineTick(t));
      for (let i = 0; i < 30; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
      }
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, handbrake: false }));
      for (let i = 0; i < 200; i += 1) {
        t = sim.step();
        engine.step(toEngineTick(t));
        if (t.rollbackMeters >= 0.55) break;
      }
      expect(t.rollbackMeters).toBeGreaterThanOrEqual(0.55);
      const summary = engine.getSummary();
      const b08 = summary.events.filter((e) => e.itemId === 'TD553-B-08');
      expect(b08).toHaveLength(1);
      expect(b08[0]?.severity).toBe('serious');
      expect(summary.seriousCount).toBe(1);
      const report = engine.finalize();
      expect(report.resultState).toBe('PART_B_FAIL');
    } finally {
      sim.dispose();
    }
  });
});

describe('DRV-011 PartB physics golden — stall 3x escalation', () => {
  it('Scenario C: 3 stalls escalate B-09 to serious FAIL on flat ground', async () => {
    const spec = PHASE1_VEHICLE_SPECS.sedan_1;
    const sim = await createSim('sedan_1', PART_B_SPAWN_PRESETS.free_yard.spawn);
    const engine = makeEngine(spec, 'phys-C');
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        sim.applyControl(makeControl({ gear: '1', clutch: 1.0, throttle: 0, brake: 0 }));
        let stalled = false;
        for (let i = 0; i < 60; i += 1) {
          const t = sim.step();
          engine.step(toEngineTick(t));
          if (t.stalled) {
            stalled = true;
            break;
          }
        }
        expect(stalled, `stall not reached on attempt ${attempt}`).toBe(true);
        // Starter restart.
        sim.applyControl(
          makeControl({ gear: '1', clutch: 0.1, brake: 1, ignitionStarter: true }),
        );
        for (let i = 0; i < 2; i += 1) {
          const t = sim.step();
          engine.step(toEngineTick(t));
        }
        const t2 = sim.step();
        engine.step(toEngineTick(t2));
        expect(t2.stalled).toBe(false);
      }
      const summary = engine.getSummary();
      const b09 = summary.events.filter((e) => e.itemId === 'TD553-B-09');
      expect(b09).toHaveLength(3);
      expect(b09[0]?.severity).toBe('minor');
      expect(b09[0]?.escalatedFromMinor).toBe(false);
      expect(b09[1]?.severity).toBe('minor');
      expect(b09[1]?.escalatedFromMinor).toBe(false);
      expect(b09[2]?.severity).toBe('serious');
      expect(b09[2]?.escalatedFromMinor).toBe(true);
      expect(summary.escalatedItemIds).toContain('TD553-B-09');
      expect(engine.finalize().resultState).toBe('PART_B_FAIL');
    } finally {
      sim.dispose();
    }
  });
});

describe('DRV-011 PartB physics golden — rear-axle pivot (reverse full lock)', () => {
  it('Scenario D: near-zero rear-axle lateral slip and turning radius near 4.9 m', async () => {
    const spec = PHASE1_VEHICLE_SPECS.hatchback_1a;
    const spawn = { position: { x: 0, y: 0, z: 0 }, yawRad: 0 };
    const sim = await VehicleSimulation.create('hatchback_1a', { spawn });
    try {
      // Reverse straight.
      sim.applyControl(makeControl({ gear: 'R', throttle: 0.25, steer: 0 }));
      for (let i = 0; i < 60; i += 1) {
        sim.step();
      }
      // Full right lock in reverse until ~PI yaw.
      sim.applyControl(makeControl({ gear: 'R', throttle: 0.15, steer: 1.0 }));
      // Settle ticks for actuator smoothing.
      let t: TelemetryFrame = sim.step();
      for (let i = 0; i < 20; i += 1) {
        t = sim.step();
      }
      const startPos = { x: t.pose.position.x, z: t.pose.position.z };
      let prevYaw = t.pose.yawRad;
      let cumYaw = 0;
      let endPos = startPos;
      const rearLatSamples: number[] = [];
      const zRear = spec.lengthM / 2 - spec.rearOverhangM; // 1.305
      // Collect settle samples first (the 20 above would need capturing; capture here too).
      for (let i = 0; i < 800; i += 1) {
        t = sim.step();
        const yaw = t.pose.yawRad;
        let dyaw = yaw - prevYaw;
        if (dyaw > Math.PI) dyaw -= Math.PI * 2;
        if (dyaw < -Math.PI) dyaw += Math.PI * 2;
        cumYaw += Math.abs(dyaw);
        prevYaw = yaw;
        endPos = { x: t.pose.position.x, z: t.pose.position.z };
        const v = t.linearVelocity;
        const yawRate = t.angularVelocity.y;
        const rightX = Math.cos(yaw);
        const rightZ = -Math.sin(yaw);
        const vRearLat = v.x * rightX + v.z * rightZ + zRear * yawRate;
        rearLatSamples.push(vRearLat);
        if (cumYaw >= Math.PI) break;
      }
      expect(cumYaw).toBeGreaterThanOrEqual(Math.PI);
      const displacement = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
      expect(displacement).toBeGreaterThan(1);
      expect(rearLatSamples.length).toBeGreaterThan(20);
      const meanAbs =
        rearLatSamples.reduce((sum, v) => sum + Math.abs(v), 0) / rearLatSamples.length;
      const maxAbs = Math.max(...rearLatSamples.map((v) => Math.abs(v)));
      expect(meanAbs).toBeLessThan(0.12);
      expect(maxAbs).toBeLessThan(0.35);
      // Chord-method turning radius over the ~PI yaw span.
      const chord = displacement;
      const R = chord / (2 * Math.sin(cumYaw * 0.5));
      expect(Math.abs(R - 4.9)).toBeLessThan(0.25);
    } finally {
      sim.dispose();
    }
  });
});
