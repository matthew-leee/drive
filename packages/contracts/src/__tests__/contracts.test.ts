import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COORDINATE_SYSTEM,
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  TD553_ESCALATION_MINOR_COUNT,
  TELEMETRY_BUFFER_FLOAT_COUNT,
  decodeTelemetryFromBuffer,
  encodeTelemetryToBuffer,
  type CompactTelemetrySnapshot,
  type ExamResultState,
  type HkTd553FaultDefinition,
  type VehicleClassCode,
} from '../index.js';

describe('@hk-drive/contracts', () => {
  it('defines canonical RHD Three.js / Rapier coordinate system', () => {
    expect(COORDINATE_SYSTEM).toEqual({
      handedness: 'right-handed',
      upAxis: '+Y',
      rightAxis: '+X',
      forwardAxis: '-Z',
      driverSide: 'RHD',
      units: 'meters',
    });
  });

  it('defines numeric Phase 1 specs for all official TD classes (1A, 1, 2, 2A)', () => {
    const classes = new Set<VehicleClassCode>(
      Object.values(PHASE1_VEHICLE_SPECS).map((spec) => spec.classCode),
    );
    expect(classes).toEqual(new Set<VehicleClassCode>(['1A', '1', '2', '2A']));

    // Verify ARCHITECTURE.md §4.1 exact dimensions & LGV rear box flags
    expect(PHASE1_VEHICLE_SPECS.hatchback_1a.lengthM).toBe(4.05);
    expect(PHASE1_VEHICLE_SPECS.hatchback_1a.turningRadiusM).toBe(4.9);
    expect(PHASE1_VEHICLE_SPECS.sedan_1.transmission).toBe('manual');
    expect(PHASE1_VEHICLE_SPECS.sedan_1.turningRadiusM).toBe(5.3);
    expect(PHASE1_VEHICLE_SPECS.van_2.requiresLgvRearBox).toBe(true);
    expect(PHASE1_VEHICLE_SPECS.van_2a.requiresLgvRearBox).toBe(true);
    expect(PHASE1_VEHICLE_SPECS.hatchback_1a.requiresLgvRearBox).toBe(false);

    // Every vehicle must place RHD driver eye on +X side
    for (const spec of Object.values(PHASE1_VEHICLE_SPECS)) {
      expect(spec.driverEyeOffsetLocal.x).toBeGreaterThan(0);
      expect(spec.lengthM).toBeGreaterThan(spec.wheelbaseM);
    }
  });

  it('round-trips CompactTelemetrySnapshot via compact Float32Array wire buffer', () => {
    const sample: CompactTelemetrySnapshot = {
      tick: 120,
      pose: {
        position: { x: 1.5, y: 0.45, z: -12.25 },
        rotation: { x: 0, y: 0.25, z: 0, w: 0.9682458 },
        yawRad: 0.505,
      },
      linearVelocity: { x: 0.1, y: 0, z: -4.2 },
      speedMps: 4.201,
      speedKph: 15.124,
      engineRpm: 1650,
      stalled: false,
      clutchEngagement: 0.45,
      clutchBiteIntensity: 0.72,
      steerAngleRad: -0.22,
      slopeGradeRatio: 0.15,
      rollbackMeters: 0.12,
      handbrakeEngaged: true,
      stepMs: 0.85,
    };

    const buffer = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT);
    encodeTelemetryToBuffer(sample, buffer);
    const decoded = decodeTelemetryFromBuffer(buffer);

    expect(decoded.tick).toBe(120);
    expect(decoded.pose.position.x).toBeCloseTo(1.5, 5);
    expect(decoded.pose.position.z).toBeCloseTo(-12.25, 5);
    expect(decoded.speedKph).toBeCloseTo(15.124, 3);
    expect(decoded.engineRpm).toBeCloseTo(1650, 2);
    expect(decoded.stalled).toBe(false);
    expect(decoded.clutchBiteIntensity).toBeCloseTo(0.72, 5);
    expect(decoded.slopeGradeRatio).toBeCloseTo(0.15, 5);
    expect(decoded.rollbackMeters).toBeCloseTo(0.12, 5);
    expect(decoded.handbrakeEngaged).toBe(true);
  });

  it('rejects undersized telemetry buffers', () => {
    const small = new Float32Array(4);
    expect(() => decodeTelemetryFromBuffer(small)).toThrow(RangeError);
  });

  it('encodes TD 553 escalation threshold and exhaustive ExamResultState union', () => {
    expect(TD553_ESCALATION_MINOR_COUNT).toBe(3);
    expect(DEFAULT_NON_OFFICIAL_DISCLAIMER.zhHK).toContain('運輸署');
    expect(DEFAULT_NON_OFFICIAL_DISCLAIMER.en).toContain('Transport Department');

    const exhaustiveStates = {
      COMBINED_PASS: true,
      PART_B_PASS_PART_C_FAIL: true,
      PART_B_FAIL_PART_C_PASS: true,
      COMBINED_FAIL: true,
      PART_B_PASS: true,
      PART_B_FAIL: true,
      PART_C_PASS: true,
      PART_C_FAIL: true,
    } satisfies Record<ExamResultState, true>;
    expect(Object.keys(exhaustiveStates)).toHaveLength(8);

    const sampleFault: HkTd553FaultDefinition = {
      itemId: 'TD553-B-SAMPLE',
      tdFormCode: 'B1',
      part: 'partB',
      section: 'part_b_hill',
      label: { zhHK: '斜路溜後', en: 'Rolling back on slope' },
      colloquialHint: { zhHK: '斜路溜後超過半米即肥', en: 'Rollback >= 0.5m is serious' },
      allowedSeverities: ['minor', 'serious'],
      defaultSeverity: 'minor',
      escalateAtMinorCount: TD553_ESCALATION_MINOR_COUNT,
      applicableClasses: ['1A', '1', '2', '2A'],
      instantFailOnSerious: true,
      ruleNotes: { zhHK: '測試用途', en: 'Test sample' },
    };
    expect(sampleFault.escalateAtMinorCount).toBe(3);
  });

  it('has zero circular imports within packages/contracts', () => {
    const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const files = readdirSync(srcDir).filter((name) => name.endsWith('.ts'));
    const adj = new Map<string, string[]>();

    for (const file of files) {
      const content = readFileSync(resolve(srcDir, file), 'utf8');
      const deps: string[] = [];
      for (const match of content.matchAll(/from\s+['"]\.\/([^'"]+)\.js['"]/g)) {
        const dep = match[1];
        if (dep) {
          deps.push(`${dep}.ts`);
        }
      }
      adj.set(file, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (node: string): void => {
      if (visited.has(node)) {
        return;
      }
      if (visiting.has(node)) {
        throw new Error(`Circular import detected involving ${node}`);
      }
      visiting.add(node);
      for (const dep of adj.get(node) ?? []) {
        visit(dep);
      }
      visiting.delete(node);
      visited.add(node);
    };

    for (const file of files) {
      visit(file);
    }
    expect(visited.size).toBeGreaterThanOrEqual(6);
  });
});
