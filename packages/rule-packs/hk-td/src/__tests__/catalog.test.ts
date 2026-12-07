import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExamMode, ExamResultState, FaultSeverity, VehicleClassCode } from '@hk-drive/contracts';
import { describe, expect, it } from 'vitest';
import {
  HK_TD553_CATALOG,
  HkTd553CatalogValidationError,
  HkTd553GradingError,
  classifyLgvRearBoxDepth,
  classifyReverseReadjustment,
  classifyRollbackSeverity,
  evaluatePartFaults,
  findMainlandMandarinisms,
  findMandarinColloquialisms,
  findSimplifiedCharacters,
  getFaultDefinition,
  getFaultsByPart,
  getFaultsForVehicleClass,
  hasCantoneseMarker,
  loadHkTd553Catalog,
  resolveExamResultState,
  validateHkTd553Catalog,
  type RawFaultObservation,
} from '../index.js';

const FIXTURES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../fixtures');

function readFixture<T>(filename: string): T {
  const raw = readFileSync(resolve(FIXTURES_DIR, filename), 'utf8');
  return JSON.parse(raw) as T;
}

interface StandardExamFixture {
  readonly fixtureId: string;
  readonly examMode: ExamMode;
  readonly vehicleClass: VehicleClassCode;
  readonly partBObservations?: readonly RawFaultObservation[];
  readonly partCObservations?: readonly RawFaultObservation[];
  readonly expected: {
    readonly resultState: ExamResultState;
    readonly partB?: {
      readonly passed: boolean;
      readonly minorCount: number;
      readonly seriousCount: number;
      readonly escalatedItemIds: readonly string[];
      readonly minorCountByItemId?: Readonly<Record<string, number>>;
    };
    readonly partC?: {
      readonly passed: boolean;
      readonly minorCount: number;
      readonly seriousCount: number;
      readonly escalatedItemIds: readonly string[];
      readonly minorCountByItemId?: Readonly<Record<string, number>>;
    };
  };
}

interface RollbackFixture {
  readonly itemId: string;
  readonly examMode: ExamMode;
  readonly cases: readonly {
    readonly caseId: string;
    readonly rollbackMeters: number;
    readonly expectedSeverity: FaultSeverity | null;
    readonly expectedResultState: ExamResultState;
  }[];
}

interface ReverseResetFixture {
  readonly itemId: string;
  readonly examMode: ExamMode;
  readonly cases: readonly {
    readonly caseId: string;
    readonly forwardReadjustMeters: number;
    readonly expectedSeverity: FaultSeverity | null;
    readonly expectedResultState: ExamResultState;
  }[];
}

interface LgvRearBoxFixture {
  readonly itemId: string;
  readonly examMode: ExamMode;
  readonly cases: readonly {
    readonly caseId: string;
    readonly rearDepthMeters: number;
    readonly expectedSeverity: FaultSeverity | null;
    readonly expectedResultState: ExamResultState;
  }[];
}

describe('@hk-drive/rule-pack-hk-td — Authoritative TD 553 Catalog', () => {
  it('loads, validates, caches, and deep-freezes the bundled TD 553 catalog', () => {
    const loaded = loadHkTd553Catalog();
    expect(loaded).toBe(HK_TD553_CATALOG);
    expect(Object.isFrozen(loaded)).toBe(true);
    expect(Object.isFrozen(loaded.items)).toBe(true);
    expect(loaded.jurisdiction).toBe('HK');
    expect(loaded.escalationMinorCount).toBe(3);

    const partB = getFaultsByPart('partB');
    const partC = getFaultsByPart('partC');
    expect(partB.length).toBeGreaterThanOrEqual(12);
    expect(partC.length).toBeGreaterThanOrEqual(16);

    for (const item of loaded.items) {
      expect(item.escalateAtMinorCount).toBe(3);
      expect(item.instantFailOnSerious).toBe(true);
      expect(item.allowedSeverities).toContain(item.defaultSeverity);
    }
  });

  it('enforces authentic HK Traditional Chinese / Cantonese with zero Mainland Mandarinisms', () => {
    for (const item of HK_TD553_CATALOG.items) {
      expect(findMainlandMandarinisms(item.label.zhHK)).toEqual([]);
      expect(findMainlandMandarinisms(item.colloquialHint.zhHK)).toEqual([]);
      expect(findMainlandMandarinisms(item.ruleNotes.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.label.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.colloquialHint.zhHK)).toEqual([]);
      expect(findSimplifiedCharacters(item.ruleNotes.zhHK)).toEqual([]);
      expect(findMandarinColloquialisms(item.colloquialHint.zhHK)).toEqual([]);
      expect(hasCantoneseMarker(item.colloquialHint.zhHK)).toBe(true);
    }
  });

  it('encodes exact numeric thresholds and vehicle-class scoping', () => {
    const lgvBox = getFaultDefinition('TD553-B-03');
    expect(lgvBox?.applicableClasses).toEqual(['2', '2A']);
    expect(lgvBox?.numericThreshold).toEqual({
      metric: 'lgv_rear_box_depth',
      value: 1.0,
      unit: 'm',
    });

    const oneAttemptReverse = getFaultDefinition('TD553-B-04');
    expect(oneAttemptReverse?.allowedSeverities).toEqual(['serious']);
    expect(oneAttemptReverse?.numericThreshold).toEqual({
      metric: 'reverse_forward_reset',
      value: 0.25,
      unit: 'm',
    });

    const rollback = getFaultDefinition('TD553-B-08');
    expect(rollback?.numericThreshold).toEqual({
      metric: 'rollback_distance',
      value: 0.5,
      unit: 'm',
    });

    const stall = getFaultDefinition('TD553-B-09');
    expect(stall?.applicableClasses).toEqual(['1', '2']);

    // Class 1A should NOT include LGV box or manual engine stall
    const class1aPartBIds = getFaultsForVehicleClass('1A', 'partB').map((i) => i.itemId);
    expect(class1aPartBIds).not.toContain('TD553-B-03');
    expect(class1aPartBIds).not.toContain('TD553-B-09');

    // Class 2 (manual LGV) includes both LGV box and manual stall
    const class2PartBIds = getFaultsForVehicleClass('2', 'partB').map((i) => i.itemId);
    expect(class2PartBIds).toContain('TD553-B-03');
    expect(class2PartBIds).toContain('TD553-B-09');
  });

  it('rejects malformed catalogs, duplicate IDs, wrong escalation counts, and Mandarinisms', () => {
    const clone = structuredClone(HK_TD553_CATALOG) as unknown as {
      escalationMinorCount: number;
      items: Array<Record<string, unknown>>;
    };

    // Wrong escalation count & Mainland Mandarinism
    const badClone = structuredClone(clone);
    badClone.escalationMinorCount = 2;
    const first = badClone.items[0];
    if (first) {
      first['label'] = { zhHK: '方向盤倒車入庫', en: 'Bad' };
      first['escalateAtMinorCount'] = 2;
    }
    expect(() => validateHkTd553Catalog(badClone)).toThrow(HkTd553CatalogValidationError);

    // Duplicate itemId
    const dupClone = structuredClone(clone);
    if (dupClone.items[0]) {
      dupClone.items.push(structuredClone(dupClone.items[0]));
    }
    expect(() => validateHkTd553Catalog(dupClone)).toThrow(HkTd553CatalogValidationError);
  });

  it('resolves all 8 official ExamResultState values and guards missing inputs', () => {
    expect(resolveExamResultState('mock_combined', true, true)).toBe('COMBINED_PASS');
    expect(resolveExamResultState('mock_combined', true, false)).toBe('PART_B_PASS_PART_C_FAIL');
    expect(resolveExamResultState('mock_combined', false, true)).toBe('PART_B_FAIL_PART_C_PASS');
    expect(resolveExamResultState('mock_combined', false, false)).toBe('COMBINED_FAIL');
    expect(resolveExamResultState('mock_part_b', true)).toBe('PART_B_PASS');
    expect(resolveExamResultState('mock_part_b', false)).toBe('PART_B_FAIL');
    expect(resolveExamResultState('mock_part_c', undefined, true)).toBe('PART_C_PASS');
    expect(resolveExamResultState('mock_part_c', undefined, false)).toBe('PART_C_FAIL');
    expect(() => resolveExamResultState('mock_combined', true)).toThrow(HkTd553GradingError);
  });

  it('rejects invalid grading observations (cross-part item, disallowed severity, duplicate eventId, negative rollback)', () => {
    const baseObs: RawFaultObservation = {
      eventId: 'bad-1',
      itemId: 'TD553-B-04',
      severity: 'minor', // TD553-B-04 is serious-only
      timestampMs: 1000,
      simTick: 60,
      worldPosition: { x: 0, y: 0, z: 0 },
      speedKph: 5,
    };
    expect(() => evaluatePartFaults('partB', [baseObs])).toThrow(HkTd553GradingError);

    // Cross-part itemId (Part C item graded under Part B)
    expect(() =>
      evaluatePartFaults('partB', [{ ...baseObs, itemId: 'TD553-C-03', severity: 'serious' }]),
    ).toThrow(HkTd553GradingError);

    // Duplicate eventId
    expect(() =>
      evaluatePartFaults('partB', [
        { ...baseObs, itemId: 'TD553-B-07', severity: 'minor' },
        { ...baseObs, itemId: 'TD553-B-07', severity: 'minor' },
      ]),
    ).toThrow(HkTd553GradingError);

    // Negative distance guard
    expect(() => classifyRollbackSeverity(-0.1)).toThrow(HkTd553GradingError);
    expect(() => classifyReverseReadjustment(-0.1)).toThrow(HkTd553GradingError);
    expect(() => classifyLgvRearBoxDepth(Number.NaN)).toThrow(HkTd553GradingError);
  });
});

describe('@hk-drive/rule-pack-hk-td — Golden Spec Fixtures', () => {
  it('golden: same-item-3x-escalation.json escalates 3 minors on exact same itemId to serious', () => {
    const fixture = readFixture<StandardExamFixture>('same-item-3x-escalation.json');
    const summary = evaluatePartFaults('partB', fixture.partBObservations ?? []);
    const resultState = resolveExamResultState(fixture.examMode, summary.passed);

    expect(resultState).toBe(fixture.expected.resultState);
    expect(summary.passed).toBe(fixture.expected.partB?.passed);
    expect(summary.minorCount).toBe(fixture.expected.partB?.minorCount);
    expect(summary.seriousCount).toBe(fixture.expected.partB?.seriousCount);
    expect(summary.escalatedItemIds).toEqual(fixture.expected.partB?.escalatedItemIds);
    expect(summary.minorCountByItemId).toEqual(fixture.expected.partB?.minorCountByItemId);
    expect(summary.events[2]?.severity).toBe('serious');
    expect(summary.events[2]?.escalatedFromMinor).toBe(true);
  });

  it('golden: different-items-3x-no-escalation.json does NOT escalate across distinct itemIds in same section', () => {
    const fixture = readFixture<StandardExamFixture>('different-items-3x-no-escalation.json');
    const summary = evaluatePartFaults('partB', fixture.partBObservations ?? []);
    const resultState = resolveExamResultState(fixture.examMode, summary.passed);

    // Confirm all 3 observations share the exact same section (`part_b_control`)
    const sections = new Set(
      (fixture.partBObservations ?? []).map((obs) => getFaultDefinition(obs.itemId)?.section),
    );
    expect(sections).toEqual(new Set(['part_b_control']));

    expect(resultState).toBe(fixture.expected.resultState);
    expect(summary.passed).toBe(true);
    expect(summary.minorCount).toBe(3);
    expect(summary.seriousCount).toBe(0);
    expect(summary.escalatedItemIds).toEqual([]);
    expect(summary.minorCountByItemId).toEqual(fixture.expected.partB?.minorCountByItemId);
  });

  it('golden: combined-part-b-pass-part-c-fail.json retains Part B pass in combined exam', () => {
    const fixture = readFixture<StandardExamFixture>('combined-part-b-pass-part-c-fail.json');
    const partB = evaluatePartFaults('partB', fixture.partBObservations ?? []);
    const partC = evaluatePartFaults('partC', fixture.partCObservations ?? []);
    const resultState = resolveExamResultState(fixture.examMode, partB.passed, partC.passed);

    expect(resultState).toBe('PART_B_PASS_PART_C_FAIL');
    expect(partB.passed).toBe(fixture.expected.partB?.passed);
    expect(partC.passed).toBe(fixture.expected.partC?.passed);
  });

  it('golden: combined-part-b-fail-part-c-pass.json retains Part C pass in combined exam', () => {
    const fixture = readFixture<StandardExamFixture>('combined-part-b-fail-part-c-pass.json');
    const partB = evaluatePartFaults('partB', fixture.partBObservations ?? []);
    const partC = evaluatePartFaults('partC', fixture.partCObservations ?? []);
    const resultState = resolveExamResultState(fixture.examMode, partB.passed, partC.passed);

    expect(resultState).toBe('PART_B_FAIL_PART_C_PASS');
    expect(partB.passed).toBe(fixture.expected.partB?.passed);
    expect(partC.passed).toBe(fixture.expected.partC?.passed);
  });

  it('golden: hill-rollback-threshold.json verifies 0.05m floor, 0.49m minor PASS, 0.50m/0.51m serious FAIL', () => {
    const fixture = readFixture<RollbackFixture>('hill-rollback-threshold.json');
    for (const tc of fixture.cases) {
      const severity = classifyRollbackSeverity(tc.rollbackMeters);
      expect(severity, tc.caseId).toBe(tc.expectedSeverity);

      const observations: RawFaultObservation[] =
        severity === null
          ? []
          : [
              {
                eventId: tc.caseId,
                itemId: fixture.itemId,
                severity,
                timestampMs: 15000,
                simTick: 900,
                worldPosition: { x: 0, y: 1.5, z: -25 },
                speedKph: 1.0,
                metricValue: tc.rollbackMeters,
                metricUnit: 'm',
              },
            ];
      const summary = evaluatePartFaults('partB', observations);
      expect(resolveExamResultState(fixture.examMode, summary.passed), tc.caseId).toBe(
        tc.expectedResultState,
      );
    }
  });

  it('golden: one-attempt-reverse-fail.json enforces > 0.25m forward readjustment = serious fail', () => {
    const fixture = readFixture<ReverseResetFixture>('one-attempt-reverse-fail.json');
    for (const tc of fixture.cases) {
      const severity = classifyReverseReadjustment(tc.forwardReadjustMeters);
      expect(severity, tc.caseId).toBe(tc.expectedSeverity);

      const observations: RawFaultObservation[] =
        severity === null
          ? []
          : [
              {
                eventId: tc.caseId,
                itemId: fixture.itemId,
                severity,
                timestampMs: 25000,
                simTick: 1500,
                worldPosition: { x: 4, y: 0, z: -12 },
                speedKph: 3.0,
                metricValue: tc.forwardReadjustMeters,
                metricUnit: 'm',
              },
            ];
      const summary = evaluatePartFaults('partB', observations);
      expect(resolveExamResultState(fixture.examMode, summary.passed), tc.caseId).toBe(
        tc.expectedResultState,
      );
    }
  });

  it('golden: lgv-rear-yellow-box.json enforces Class 2 1.0m rear yellow stopping box', () => {
    const fixture = readFixture<LgvRearBoxFixture>('lgv-rear-yellow-box.json');
    for (const tc of fixture.cases) {
      const severity = classifyLgvRearBoxDepth(tc.rearDepthMeters);
      expect(severity, tc.caseId).toBe(tc.expectedSeverity);

      const observations: RawFaultObservation[] =
        severity === null
          ? []
          : [
              {
                eventId: tc.caseId,
                itemId: fixture.itemId,
                severity,
                timestampMs: 32000,
                simTick: 1920,
                worldPosition: { x: 10, y: 0, z: -16 },
                speedKph: 0,
                metricValue: tc.rearDepthMeters,
                metricUnit: 'm',
              },
            ];
      const summary = evaluatePartFaults('partB', observations);
      expect(resolveExamResultState(fixture.examMode, summary.passed), tc.caseId).toBe(
        tc.expectedResultState,
      );
    }
  });
});
