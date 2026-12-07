import type { PartBStationId } from '@hk-drive/rule-pack-hk-td';
import type { HudStorageLike } from '../hud/hudLayoutStore.js';

export const MICRO_DRILL_STORAGE_KEY = 'hk_drive_micro_drill_v1' as const;
export const MICRO_DRILL_WINDOW_SIZE = 20 as const;
export const MAX_RECORDED_ATTEMPTS = 1_000_000 as const;

export const MICRO_DRILL_STATION_IDS: readonly PartBStationId[] = [
  's_park',
  'l_park',
  'three_point',
  'slope_start',
  'full_part_b',
];

export interface MicroDrillStationState {
  readonly recentOutcomes: readonly boolean[];
  readonly totalAttempts: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly lastRetryLatencyMs: number | null;
}

export type MicroDrillState = Readonly<Record<PartBStationId, MicroDrillStationState>>;

export interface MicroDrillStationStats {
  readonly attemptsInWindow: number;
  readonly passCount: number;
  readonly passRatePct: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly totalAttempts: number;
  readonly lastRetryLatencyMs: number | null;
}

function createEmptyStationState(): MicroDrillStationState {
  return {
    recentOutcomes: [],
    totalAttempts: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastRetryLatencyMs: null,
  };
}

export function createEmptyMicroDrillState(): MicroDrillState {
  return {
    s_park: createEmptyStationState(),
    l_park: createEmptyStationState(),
    three_point: createEmptyStationState(),
    slope_start: createEmptyStationState(),
    full_part_b: createEmptyStationState(),
  };
}

export function recordDrillAttempt(
  state: MicroDrillState,
  station: PartBStationId,
  passed: boolean,
  retryLatencyMs?: number,
): MicroDrillState {
  const prev = state[station] ?? createEmptyStationState();
  const nextOutcomes = [...prev.recentOutcomes, passed].slice(-MICRO_DRILL_WINDOW_SIZE);
  const currentStreak = passed ? prev.currentStreak + 1 : 0;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const validLatency =
    retryLatencyMs !== undefined && Number.isFinite(retryLatencyMs) && retryLatencyMs >= 0
      ? retryLatencyMs
      : prev.lastRetryLatencyMs;
  return {
    ...state,
    [station]: {
      recentOutcomes: nextOutcomes,
      totalAttempts: prev.totalAttempts + 1,
      currentStreak,
      bestStreak,
      lastRetryLatencyMs: validLatency,
    },
  };
}

export function recordRetryLatency(
  state: MicroDrillState,
  station: PartBStationId,
  retryLatencyMs: number,
): MicroDrillState {
  if (!Number.isFinite(retryLatencyMs) || retryLatencyMs < 0) {
    return state;
  }
  const prev = state[station] ?? createEmptyStationState();
  return {
    ...state,
    [station]: {
      ...prev,
      lastRetryLatencyMs: Math.min(retryLatencyMs, 60_000),
    },
  };
}

export function getStationStats(state: MicroDrillState, station: PartBStationId): MicroDrillStationStats {
  const stationState = state[station] ?? createEmptyStationState();
  const attemptsInWindow = stationState.recentOutcomes.length;
  let passCount = 0;
  for (const outcome of stationState.recentOutcomes) {
    if (outcome) {
      passCount += 1;
    }
  }
  const passRatePct = attemptsInWindow === 0 ? 0 : (passCount / attemptsInWindow) * 100;
  return {
    attemptsInWindow,
    passCount,
    passRatePct,
    currentStreak: stationState.currentStreak,
    bestStreak: stationState.bestStreak,
    totalAttempts: stationState.totalAttempts,
    lastRetryLatencyMs: stationState.lastRetryLatencyMs,
  };
}

function resolveStorage(storage?: HudStorageLike): HudStorageLike | null {
  if (storage) {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined') {
      const g = globalThis as unknown as { localStorage?: HudStorageLike };
      if (g.localStorage) {
        return g.localStorage;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toNonNegativeInt(
  value: unknown,
  fallback: number,
  max: number = MAX_RECORDED_ATTEMPTS,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.min(max, Math.floor(value));
}

function toLatencyOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.min(value, 60_000);
}

function countTrailingPasses(outcomes: readonly boolean[]): number {
  let count = 0;
  for (let i = outcomes.length - 1; i >= 0; i -= 1) {
    if (outcomes[i]) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

function coerceStationState(value: unknown): MicroDrillStationState {
  const fallback = createEmptyStationState();
  if (!isRecord(value)) {
    return fallback;
  }
  const rawOutcomes = Array.isArray(value.recentOutcomes) ? value.recentOutcomes : [];
  const outcomes = rawOutcomes.filter((o): o is boolean => typeof o === 'boolean');
  const recentOutcomes = outcomes.slice(-MICRO_DRILL_WINDOW_SIZE);
  const totalAttempts = Math.max(recentOutcomes.length, toNonNegativeInt(value.totalAttempts, 0));
  const trailingPasses = countTrailingPasses(recentOutcomes);
  const rawCurrent = toNonNegativeInt(value.currentStreak, trailingPasses, totalAttempts);
  // Reconcile currentStreak with recentOutcomes:
  // - If no outcomes exist or the latest outcome is a fail, currentStreak must be 0.
  // - If all outcomes fit inside the window (< 20) or trailing passes < window size, streak equals trailingPasses.
  // - If all 20 recent outcomes are passes, allow stored streak up to totalAttempts (at least 20).
  let currentStreak: number;
  if (recentOutcomes.length === 0 || trailingPasses === 0) {
    currentStreak = 0;
  } else if (trailingPasses < MICRO_DRILL_WINDOW_SIZE) {
    currentStreak = trailingPasses;
  } else {
    currentStreak = Math.max(trailingPasses, Math.min(rawCurrent, totalAttempts));
  }
  const bestStreak = Math.min(
    totalAttempts,
    Math.max(toNonNegativeInt(value.bestStreak, currentStreak, totalAttempts), currentStreak),
  );
  const lastRetryLatencyMs = toLatencyOrNull(value.lastRetryLatencyMs);
  return {
    recentOutcomes,
    totalAttempts,
    currentStreak,
    bestStreak,
    lastRetryLatencyMs,
  };
}

function coerceToMicroDrillState(value: unknown): MicroDrillState {
  const fallback = createEmptyMicroDrillState();
  if (!isRecord(value)) {
    return fallback;
  }
  // Accept both `{ stations: {...} }` wrappers and the flat record shape.
  const source: Record<string, unknown> = isRecord(value.stations)
    ? (value.stations as Record<string, unknown>)
    : value;
  const result = {} as Record<PartBStationId, MicroDrillStationState>;
  for (const id of MICRO_DRILL_STATION_IDS) {
    result[id] = coerceStationState(source[id]);
  }
  return result;
}

export function loadMicroDrillState(storage?: HudStorageLike): MicroDrillState {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return createEmptyMicroDrillState();
  }
  try {
    const raw = resolved.getItem(MICRO_DRILL_STORAGE_KEY);
    if (raw === null || raw === '') {
      return createEmptyMicroDrillState();
    }
    const parsed: unknown = JSON.parse(raw);
    return coerceToMicroDrillState(parsed);
  } catch {
    return createEmptyMicroDrillState();
  }
}

export function saveMicroDrillState(state: MicroDrillState, storage?: HudStorageLike): void {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return;
  }
  try {
    resolved.setItem(MICRO_DRILL_STORAGE_KEY, JSON.stringify(coerceToMicroDrillState(state)));
  } catch {
    return;
  }
}

export function resetMicroDrillState(storage?: HudStorageLike): MicroDrillState {
  const empty = createEmptyMicroDrillState();
  const resolved = resolveStorage(storage);
  if (resolved) {
    try {
      resolved.removeItem(MICRO_DRILL_STORAGE_KEY);
    } catch {
      // Ignore remove errors and still attempt to persist defaults below.
    }
    try {
      resolved.setItem(MICRO_DRILL_STORAGE_KEY, JSON.stringify(empty));
    } catch {
      return empty;
    }
  }
  return empty;
}
