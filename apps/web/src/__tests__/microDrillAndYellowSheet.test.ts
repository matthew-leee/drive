import { PHASE1_VEHICLE_SPECS } from '@hk-drive/contracts';
import {
  PartBRuleEngine,
  buildYellowSheetReport,
  evaluatePartFaults,
  type RawFaultObservation,
} from '@hk-drive/rule-pack-hk-td';
import { describe, expect, it } from 'vitest';
import {
  buildYellowSheetSectionRows,
  getYellowSheetBadgeTone,
} from '../components/YellowSheetModal.js';
import {
  MAX_RECORDED_ATTEMPTS,
  MICRO_DRILL_STORAGE_KEY,
  MICRO_DRILL_WINDOW_SIZE,
  createEmptyMicroDrillState,
  getStationStats,
  loadMicroDrillState,
  recordDrillAttempt,
  recordRetryLatency,
  resetMicroDrillState,
  saveMicroDrillState,
} from '../hud/microDrillStore.js';
import { WorkerEpochGuard, shouldAcceptWorkerEpoch } from '../hud/workerEpochGuard.js';
import type { HudStorageLike } from '../hud/hudLayoutStore.js';
import {
  LOCALE_STORAGE_KEY,
  loadLocale,
  saveLocale,
  toggleLocale,
} from '../i18n/localeStore.js';

class MockStorage implements HudStorageLike {
  private readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  clear(): void {
    this.data.clear();
  }
}

function obs(
  eventId: string,
  itemId: string,
  severity: 'minor' | 'serious',
): RawFaultObservation {
  return {
    eventId,
    itemId,
    severity,
    timestampMs: 1000,
    simTick: 60,
    worldPosition: { x: 0, y: 0, z: 0 },
    speedKph: 0,
  };
}

describe('DRV-010 localeStore', () => {
  it('defaults to zhHK and round-trips en via storage', () => {
    const storage = new MockStorage();
    expect(loadLocale(storage)).toBe('zhHK');
    expect(LOCALE_STORAGE_KEY).toBe('hk_drive_locale_v1');
    saveLocale('en', storage);
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(loadLocale(storage)).toBe('en');
    saveLocale('zhHK', storage);
    expect(loadLocale(storage)).toBe('zhHK');
  });

  it('toggleLocale flips between zhHK and en', () => {
    expect(toggleLocale('zhHK')).toBe('en');
    expect(toggleLocale('en')).toBe('zhHK');
  });

  it('recovers gracefully from corrupted or invalid storage', () => {
    const storage = new MockStorage();
    storage.setItem(LOCALE_STORAGE_KEY, '{not-json!!!');
    expect(loadLocale(storage)).toBe('zhHK');

    storage.setItem(LOCALE_STORAGE_KEY, 'fr');
    expect(loadLocale(storage)).toBe('zhHK');

    storage.setItem(LOCALE_STORAGE_KEY, '{"locale":1}');
    expect(loadLocale(storage)).toBe('zhHK');

    expect(loadLocale()).toBe('zhHK');
    expect(() => saveLocale('en')).not.toThrow();
    expect(() =>
      saveLocale('en', {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
        removeItem: () => {
          throw new Error('denied');
        },
      }),
    ).not.toThrow();
    expect(
      loadLocale({
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => undefined,
        removeItem: () => undefined,
      }),
    ).toBe('zhHK');
  });
});

describe('DRV-010 microDrillStore', () => {
  it('caps the rolling window at the last 20 outcomes (25 attempts keeps only latest 20)', () => {
    expect(MICRO_DRILL_WINDOW_SIZE).toBe(20);
    let state = createEmptyMicroDrillState();
    // First 5 fails, then 20 passes: latest 20 are all passes.
    for (let i = 0; i < 5; i += 1) {
      state = recordDrillAttempt(state, 's_park', false);
    }
    for (let i = 0; i < 20; i += 1) {
      state = recordDrillAttempt(state, 's_park', true);
    }
    const stats = getStationStats(state, 's_park');
    expect(stats.attemptsInWindow).toBe(20);
    expect(stats.passCount).toBe(20);
    expect(stats.passRatePct).toBe(100);
    expect(stats.totalAttempts).toBe(25);
    expect(state.s_park.recentOutcomes).toHaveLength(20);
    expect(state.s_park.recentOutcomes.every((o) => o === true)).toBe(true);
  });

  it('reports exact pass-rate percentages', () => {
    let state = createEmptyMicroDrillState();
    state = recordDrillAttempt(state, 'l_park', true);
    state = recordDrillAttempt(state, 'l_park', true);
    state = recordDrillAttempt(state, 'l_park', true);
    state = recordDrillAttempt(state, 'l_park', false);
    // 3 / 4 = 75%
    const stats = getStationStats(state, 'l_park');
    expect(stats.attemptsInWindow).toBe(4);
    expect(stats.passCount).toBe(3);
    expect(stats.passRatePct).toBe(75);
    expect(stats.totalAttempts).toBe(4);

    const emptyStats = getStationStats(createEmptyMicroDrillState(), 'three_point');
    expect(emptyStats.attemptsInWindow).toBe(0);
    expect(emptyStats.passCount).toBe(0);
    expect(emptyStats.passRatePct).toBe(0);
    expect(emptyStats.currentStreak).toBe(0);
    expect(emptyStats.bestStreak).toBe(0);
    expect(emptyStats.totalAttempts).toBe(0);
    expect(emptyStats.lastRetryLatencyMs).toBeNull();
  });

  it('increments streak on pass, resets on fail, and preserves bestStreak', () => {
    let state = createEmptyMicroDrillState();
    state = recordDrillAttempt(state, 'slope_start', true);
    expect(getStationStats(state, 'slope_start').currentStreak).toBe(1);
    expect(getStationStats(state, 'slope_start').bestStreak).toBe(1);
    state = recordDrillAttempt(state, 'slope_start', true);
    expect(getStationStats(state, 'slope_start').currentStreak).toBe(2);
    expect(getStationStats(state, 'slope_start').bestStreak).toBe(2);
    state = recordDrillAttempt(state, 'slope_start', false);
    expect(getStationStats(state, 'slope_start').currentStreak).toBe(0);
    expect(getStationStats(state, 'slope_start').bestStreak).toBe(2);
    state = recordDrillAttempt(state, 'slope_start', true);
    expect(getStationStats(state, 'slope_start').currentStreak).toBe(1);
    expect(getStationStats(state, 'slope_start').bestStreak).toBe(2);
  });

  it('tracks lastRetryLatencyMs per station and preserves it when no latency is supplied', () => {
    let state = createEmptyMicroDrillState();
    state = recordDrillAttempt(state, 'full_part_b', true, 123.4);
    expect(getStationStats(state, 'full_part_b').lastRetryLatencyMs).toBeCloseTo(123.4, 6);
    state = recordDrillAttempt(state, 'full_part_b', false);
    expect(getStationStats(state, 'full_part_b').lastRetryLatencyMs).toBeCloseTo(123.4, 6);
    state = recordDrillAttempt(state, 'full_part_b', true, 45);
    expect(getStationStats(state, 'full_part_b').lastRetryLatencyMs).toBe(45);
    // Latency is per-station and does not leak into other stations.
    expect(getStationStats(state, 's_park').lastRetryLatencyMs).toBeNull();
  });

  it('round-trips through storage and recovers from corruption', () => {
    const storage = new MockStorage();
    let state = createEmptyMicroDrillState();
    state = recordDrillAttempt(state, 's_park', true, 12);
    state = recordDrillAttempt(state, 's_park', false);
    saveMicroDrillState(state, storage);
    expect(storage.getItem(MICRO_DRILL_STORAGE_KEY)).toContain('s_park');
    const loaded = loadMicroDrillState(storage);
    expect(getStationStats(loaded, 's_park')).toEqual(getStationStats(state, 's_park'));
    expect(loaded.s_park.recentOutcomes).toEqual([true, false]);

    storage.setItem(MICRO_DRILL_STORAGE_KEY, '{corrupt!!!');
    expect(loadMicroDrillState(storage)).toEqual(createEmptyMicroDrillState());

    storage.setItem(MICRO_DRILL_STORAGE_KEY, '["not","an","object"]');
    expect(loadMicroDrillState(storage)).toEqual(createEmptyMicroDrillState());

    expect(loadMicroDrillState()).toEqual(createEmptyMicroDrillState());
    expect(() => saveMicroDrillState(createEmptyMicroDrillState())).not.toThrow();
  });

  it('resetMicroDrillState clears all stations and persists the reset', () => {
    const storage = new MockStorage();
    let state = createEmptyMicroDrillState();
    state = recordDrillAttempt(state, 'l_park', true, 99);
    saveMicroDrillState(state, storage);
    expect(getStationStats(loadMicroDrillState(storage), 'l_park').totalAttempts).toBe(1);
    const reset = resetMicroDrillState(storage);
    expect(reset).toEqual(createEmptyMicroDrillState());
    expect(getStationStats(loadMicroDrillState(storage), 'l_park').totalAttempts).toBe(0);
    expect(resetMicroDrillState()).toEqual(createEmptyMicroDrillState());
  });
});

describe('DRV-010 PartBRuleEngine instant reset latency', () => {
  it('resets in < 50 ms (well under the < 500 ms retry budget) and clears faults cleanly', () => {
    const engine = new PartBRuleEngine({
      examMode: 'micro_drill',
      vehicleSpec: PHASE1_VEHICLE_SPECS.hatchback_1a,
      station: 's_park',
      reportId: 'retry-latency-test',
    });
    engine.recordObservation(obs('retry-1', 'TD553-B-07', 'minor'));
    engine.recordObservation(obs('retry-2', 'TD553-B-07', 'minor'));
    expect(engine.getSummary().events).toHaveLength(2);
    expect(engine.getSnapshot().minorCount).toBe(2);

    const startedMs = performance.now();
    engine.reset({
      examMode: 'micro_drill',
      vehicleSpec: PHASE1_VEHICLE_SPECS.hatchback_1a,
      station: 's_park',
    });
    const elapsedMs = performance.now() - startedMs;
    expect(elapsedMs).toBeLessThan(50);
    expect(engine.getSummary().events).toHaveLength(0);
    expect(engine.getSummary().minorCount).toBe(0);
    expect(engine.getSummary().seriousCount).toBe(0);
    expect(engine.getSummary().escalatedItemIds).toEqual([]);
    const snapshot = engine.getSnapshot();
    expect(snapshot.status).toBe('in_progress');
    expect(snapshot.minorCount).toBe(0);
    expect(snapshot.seriousCount).toBe(0);
    expect(snapshot.completedStations).toEqual([]);
    expect(snapshot.latestFault).toBeNull();
  });
});

describe('DRV-010 buildYellowSheetSectionRows', () => {
  it('Part B: 3x same-item minors compute minorCount 3, seriousCount 1, escalated true', () => {
    const summary = evaluatePartFaults('partB', [
      obs('b-esc-1', 'TD553-B-09', 'minor'),
      obs('b-esc-2', 'TD553-B-09', 'minor'),
      obs('b-esc-3', 'TD553-B-09', 'minor'),
      obs('b-minor-1', 'TD553-B-07', 'minor'),
    ]);
    const rows = buildYellowSheetSectionRows(summary, '1', 'partB');
    const allItems = rows.flatMap((r) => r.items);
    const b09 = allItems.find((item) => item.itemId === 'TD553-B-09');
    expect(b09).toBeDefined();
    expect(b09?.minorCount).toBe(3);
    expect(b09?.seriousCount).toBe(1);
    expect(b09?.escalated).toBe(true);
    expect(b09?.tdFormCode).toBe('B9');
    expect(b09?.colloquialHint.zhHK.length).toBeGreaterThan(5);
    expect(b09?.colloquialHint.en.length).toBeGreaterThan(5);
    const b07 = allItems.find((item) => item.itemId === 'TD553-B-07');
    expect(b07?.minorCount).toBe(1);
    expect(b07?.seriousCount).toBe(0);
    expect(b07?.escalated).toBe(false);
    // Grouping respects FaultSectionId sections.
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const row of rows) {
      expect(typeof row.section).toBe('string');
      expect(row.items.length).toBeGreaterThan(0);
    }
  });

  it('Combined Test: Part B and Part C summaries group independently', () => {
    const partB = evaluatePartFaults('partB', [obs('cb-1', 'TD553-B-06', 'serious')]);
    const partC = evaluatePartFaults('partC', [
      obs('cc-1', 'TD553-C-03', 'serious'),
      obs('cc-2', 'TD553-C-01', 'minor'),
    ]);
    const report = buildYellowSheetReport({
      reportId: 'combined-rows-test',
      examMode: 'mock_combined',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-07T00:00:00.000Z',
      completedAtIso: '2026-12-07T00:10:00.000Z',
      durationMs: 600000,
      partBSummary: partB,
      partCSummary: partC,
    });
    expect(report.partB).toBeDefined();
    expect(report.partC).toBeDefined();

    const bRows = buildYellowSheetSectionRows(report.partB, report.vehicleClass, 'partB');
    const cRows = buildYellowSheetSectionRows(report.partC, report.vehicleClass, 'partC');
    const bItems = bRows.flatMap((r) => r.items);
    const cItems = cRows.flatMap((r) => r.items);
    expect(bItems.some((item) => item.itemId === 'TD553-B-06')).toBe(true);
    expect(bItems.some((item) => item.itemId.startsWith('TD553-C-'))).toBe(false);
    expect(cItems.some((item) => item.itemId === 'TD553-C-03')).toBe(true);
    expect(cItems.some((item) => item.itemId.startsWith('TD553-B-'))).toBe(false);

    const b06 = bItems.find((item) => item.itemId === 'TD553-B-06');
    expect(b06?.seriousCount).toBe(1);
    expect(b06?.minorCount).toBe(0);
    expect(b06?.escalated).toBe(false);

    const c01 = cItems.find((item) => item.itemId === 'TD553-C-01');
    expect(c01?.minorCount).toBe(1);
    expect(c01?.seriousCount).toBe(0);
    expect(c01?.escalated).toBe(false);

    const c03 = cItems.find((item) => item.itemId === 'TD553-C-03');
    expect(c03?.seriousCount).toBe(1);
  });

  it('Class 1A excludes LGV/manual items while Class 2 includes them', () => {
    const emptyB = evaluatePartFaults('partB', []);
    const rows1A = buildYellowSheetSectionRows(emptyB, '1A', 'partB');
    const items1A = rows1A.flatMap((r) => r.items);
    const ids1A = new Set(items1A.map((item) => item.itemId));
    // LGV rear box (Class 2/2A only) and stall (manual Class 1/2 only).
    expect(ids1A.has('TD553-B-03')).toBe(false);
    expect(ids1A.has('TD553-B-09')).toBe(false);
    expect(ids1A.has('TD553-B-01')).toBe(true);
    expect(ids1A.has('TD553-B-10')).toBe(true);

    const rows2 = buildYellowSheetSectionRows(emptyB, '2', 'partB');
    const items2 = rows2.flatMap((r) => r.items);
    const ids2 = new Set(items2.map((item) => item.itemId));
    expect(ids2.has('TD553-B-03')).toBe(true);
    expect(ids2.has('TD553-B-09')).toBe(true);
    // Class 2 is a superset that includes everything Class 1A has for Part B.
    for (const id of ids1A) {
      expect(ids2.has(id)).toBe(true);
    }
    expect(items2.length).toBeGreaterThan(items1A.length);
  });

  it('undefined summary yields zero counts with no escalations', () => {
    const rows = buildYellowSheetSectionRows(undefined, '1A', 'partB');
    const items = rows.flatMap((r) => r.items);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.minorCount).toBe(0);
      expect(item.seriousCount).toBe(0);
      expect(item.escalated).toBe(false);
    }
  });
});

describe('DRV-010 audit regressions: WorkerEpochGuard & microDrillStore coercion bounds', () => {
  it('P1-1: drops stale in-flight kerb-hit / stalled ticks emitted before instant retry reset', () => {
    const guard = new WorkerEpochGuard();
    const epoch1 = guard.advance();
    const engine = new PartBRuleEngine({
      examMode: 'micro_drill',
      vehicleSpec: PHASE1_VEHICLE_SPECS.van_2,
      station: 's_park',
      reportId: 'epoch-race-test',
    });

    // Run 1 fails with a kerb contact at epoch 1
    const failTick = {
      timestampMs: 5000,
      simTick: 300,
      pose: {
        position: { x: -27.7, y: 0, z: -22.0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        yawRad: 0,
      },
      speedMps: 0.5,
      speedKph: 1.8,
      gear: 'R' as const,
      steerAngleRad: 0,
      handbrakeEngaged: false,
      stalled: true,
      signal: 'off' as const,
      slopeGradeRatio: 0,
      rollbackMeters: 0,
    };
    expect(guard.accepts(epoch1)).toBe(true);
    engine.step(failTick);
    expect(engine.getSnapshot().status).toBe('failed');

    // User clicks Instant Retry -> epoch advances to 2 and engine resets synchronously
    const epoch2 = guard.advance();
    engine.reset({
      examMode: 'micro_drill',
      vehicleSpec: PHASE1_VEHICLE_SPECS.van_2,
      station: 's_park',
    });

    // Stale in-flight telemetry from epoch 1 arrives after reset -> MUST be dropped!
    expect(guard.accepts(epoch1)).toBe(false);
    expect(shouldAcceptWorkerEpoch(epoch1, epoch2)).toBe(false);
    if (guard.accepts(epoch1)) {
      engine.step(failTick);
    }
    expect(engine.getSnapshot().status).toBe('in_progress');
    expect(engine.getSummary().events).toHaveLength(0);

    // First fresh telemetry at epoch 2 is accepted cleanly
    expect(guard.accepts(epoch2)).toBe(true);
    engine.step({
      ...failTick,
      timestampMs: 16.67,
      simTick: 1,
      pose: {
        position: { x: -21.5, y: 0, z: -21.5 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        yawRad: 0,
      },
      stalled: false,
    });
    expect(engine.getSnapshot().status).toBe('in_progress');
    expect(engine.getSummary().events).toHaveLength(0);
  });

  it('P2-6: bounds corrupted 1e300 streak/totalAttempts and reconciles streak with recentOutcomes', () => {
    const storage = new MockStorage();
    storage.setItem(
      MICRO_DRILL_STORAGE_KEY,
      JSON.stringify({
        s_park: {
          recentOutcomes: [true, true, false],
          totalAttempts: 1e300,
          currentStreak: 1e300,
          bestStreak: 1e300,
          lastRetryLatencyMs: 99999999,
        },
        l_park: {
          recentOutcomes: [false, true, true],
          totalAttempts: 1, // inconsistent: less than recentOutcomes.length
          currentStreak: 99,
          bestStreak: 999,
          lastRetryLatencyMs: 24,
        },
      }),
    );

    const loaded = loadMicroDrillState(storage);
    const sStats = getStationStats(loaded, 's_park');
    expect(sStats.totalAttempts).toBe(MAX_RECORDED_ATTEMPTS);
    expect(sStats.currentStreak).toBe(0); // latest outcome is false!
    expect(sStats.bestStreak).toBe(MAX_RECORDED_ATTEMPTS);
    expect(sStats.lastRetryLatencyMs).toBe(60_000);

    const lStats = getStationStats(loaded, 'l_park');
    expect(lStats.totalAttempts).toBe(3); // bumped up to recentOutcomes.length
    expect(lStats.currentStreak).toBe(2); // reconciled to trailing passes
    expect(lStats.bestStreak).toBe(3); // capped at totalAttempts

    // recordRetryLatency updates latency cleanly without modifying attempt count
    const withLatency = recordRetryLatency(loaded, 'l_park', 18.5);
    expect(getStationStats(withLatency, 'l_park').lastRetryLatencyMs).toBe(18.5);
    expect(getStationStats(withLatency, 'l_park').totalAttempts).toBe(3);
  });

  it('DRV-044: getYellowSheetBadgeTone maps IN PROGRESS -> sky blue, PASS -> emerald, FAIL -> crimson', () => {
    const cleanPartB = evaluatePartFaults('partB', []);
    const failedPartB = evaluatePartFaults('partB', [obs('f1', 'TD553-B-06', 'serious')]);

    const inProgressReport = buildYellowSheetReport({
      reportId: 'tone-in-progress',
      examMode: 'guided',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-08T00:00:00.000Z',
      completedAtIso: '2026-12-08T00:00:10.000Z',
      durationMs: 10000,
      partBSummary: cleanPartB,
      evaluationComplete: false,
    });
    expect(getYellowSheetBadgeTone(inProgressReport)).toBe('in_progress');

    const passReport = buildYellowSheetReport({
      reportId: 'tone-pass',
      examMode: 'micro_drill',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-08T00:00:00.000Z',
      completedAtIso: '2026-12-08T00:01:00.000Z',
      durationMs: 60000,
      partBSummary: cleanPartB,
      evaluationComplete: true,
    });
    expect(getYellowSheetBadgeTone(passReport)).toBe('pass');

    const failReport = buildYellowSheetReport({
      reportId: 'tone-fail',
      examMode: 'micro_drill',
      vehicleSpecId: 'hatchback_1a',
      startedAtIso: '2026-12-08T00:00:00.000Z',
      completedAtIso: '2026-12-08T00:01:00.000Z',
      durationMs: 60000,
      partBSummary: failedPartB,
      evaluationComplete: true,
    });
    expect(getYellowSheetBadgeTone(failReport)).toBe('fail');
  });
});
