import type {
  ExamMode,
  ExamPart,
  ExamResultState,
  FaultEvent,
  FaultSeverity,
  HkTd553FaultDefinition,
  PartGradingSummary,
} from '@hk-drive/contracts';
import { HK_TD553_CATALOG } from './loader.js';
import type { HkTd553Catalog, RawFaultObservation } from './types.js';

export const ROLLBACK_NOISE_FLOOR_M = 0.05;
export const ROLLBACK_SERIOUS_THRESHOLD_M = 0.5;
export const REVERSE_READJUSTMENT_THRESHOLD_M = 0.25;
export const LGV_REAR_BOX_MAX_DEPTH_M = 1.0;

export class HkTd553GradingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HkTd553GradingError';
  }
}

function assertFiniteNumber(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HkTd553GradingError(`${name} must be a finite number, got ${String(value)}`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  assertFiniteNumber(value, name);
  if (value < 0) {
    throw new HkTd553GradingError(`${name} must be >= 0, got ${value}`);
  }
}

/**
 * Classifies hill-start rollback distance on an incline (TD553-B-08):
 * - <= 0.05 m: ignored (physics noise floor)
 * - > 0.05 m and < 0.50 m: minor fault
 * - >= 0.50 m: serious fault (instant Part B fail)
 */
export function classifyRollbackSeverity(rollbackMeters: number): FaultSeverity | null {
  assertNonNegativeFinite(rollbackMeters, 'rollbackMeters');
  if (rollbackMeters <= ROLLBACK_NOISE_FLOOR_M) {
    return null;
  }
  if (rollbackMeters < ROLLBACK_SERIOUS_THRESHOLD_M) {
    return 'minor';
  }
  return 'serious';
}

/**
 * Classifies forward re-adjustment distance after entering the S/L reverse parking maneuver
 * (TD553-B-04 one-attempt reverse parking rule):
 * - <= 0.25 m: ignored
 * - > 0.25 m: serious fault (instant Part B fail)
 */
export function classifyReverseReadjustment(forwardMeters: number): FaultSeverity | null {
  assertNonNegativeFinite(forwardMeters, 'forwardMeters');
  return forwardMeters > REVERSE_READJUSTMENT_THRESHOLD_M ? 'serious' : null;
}

/**
 * Classifies LGV Class 2/2A extreme-rear position relative to the 1.0 m yellow stopping box
 * (TD553-B-03):
 * - 0 <= rearDepthMeters <= 1.0: compliant (null)
 * - < 0 (overhung past bay end line) or > 1.0 (stopped too far forward): serious fault
 */
export function classifyLgvRearBoxDepth(rearDepthMeters: number): FaultSeverity | null {
  assertFiniteNumber(rearDepthMeters, 'rearDepthMeters');
  if (rearDepthMeters < 0 || rearDepthMeters > LGV_REAR_BOX_MAX_DEPTH_M) {
    return 'serious';
  }
  return null;
}

/**
 * Resolves the official Hong Kong Transport Department ExamResultState,
 * preserving Combined Test partial passes (`保留乙部／丙部及格成績`).
 */
export function resolveExamResultState(
  mode: ExamMode,
  partBPassed?: boolean,
  partCPassed?: boolean,
): ExamResultState {
  if (mode === 'mock_combined') {
    if (partBPassed === undefined || partCPassed === undefined) {
      throw new HkTd553GradingError(
        'mock_combined requires both partBPassed and partCPassed booleans',
      );
    }
    return combinePartResults(partBPassed, partCPassed);
  }
  if (mode === 'mock_part_b') {
    if (partBPassed === undefined) {
      throw new HkTd553GradingError('mock_part_b requires partBPassed boolean');
    }
    return partBPassed ? 'PART_B_PASS' : 'PART_B_FAIL';
  }
  if (mode === 'mock_part_c') {
    if (partCPassed === undefined) {
      throw new HkTd553GradingError('mock_part_c requires partCPassed boolean');
    }
    return partCPassed ? 'PART_C_PASS' : 'PART_C_FAIL';
  }

  // Non-mock modes (guided, micro_drill, free_drive)
  if (partBPassed !== undefined && partCPassed !== undefined) {
    return combinePartResults(partBPassed, partCPassed);
  }
  if (partBPassed !== undefined) {
    return partBPassed ? 'PART_B_PASS' : 'PART_B_FAIL';
  }
  if (partCPassed !== undefined) {
    return partCPassed ? 'PART_C_PASS' : 'PART_C_FAIL';
  }
  throw new HkTd553GradingError(
    `resolveExamResultState(${mode}) requires at least one of partBPassed or partCPassed`,
  );
}

function combinePartResults(partBPassed: boolean, partCPassed: boolean): ExamResultState {
  if (partBPassed && partCPassed) {
    return 'COMBINED_PASS';
  }
  if (partBPassed && !partCPassed) {
    return 'PART_B_PASS_PART_C_FAIL';
  }
  if (!partBPassed && partCPassed) {
    return 'PART_B_FAIL_PART_C_PASS';
  }
  return 'COMBINED_FAIL';
}

function validateObservation(
  obs: RawFaultObservation,
  part: ExamPart,
  itemsById: ReadonlyMap<string, HkTd553FaultDefinition>,
  seenEventIds: Set<string>,
): HkTd553FaultDefinition {
  if (typeof obs.eventId !== 'string' || obs.eventId.trim().length === 0) {
    throw new HkTd553GradingError('Observation eventId must be a non-empty string');
  }
  if (seenEventIds.has(obs.eventId)) {
    throw new HkTd553GradingError(`Duplicate observation eventId "${obs.eventId}"`);
  }
  seenEventIds.add(obs.eventId);

  const def = itemsById.get(obs.itemId);
  if (def === undefined) {
    throw new HkTd553GradingError(`Unknown TD 553 itemId "${obs.itemId}"`);
  }
  if (def.part !== part) {
    throw new HkTd553GradingError(
      `Item "${obs.itemId}" belongs to ${def.part}, cannot be graded under ${part}`,
    );
  }
  if (!def.allowedSeverities.includes(obs.severity)) {
    throw new HkTd553GradingError(
      `Severity "${obs.severity}" is not allowed for item "${obs.itemId}" (allowed: ${def.allowedSeverities.join(', ')})`,
    );
  }
  assertNonNegativeFinite(obs.timestampMs, `observation[${obs.eventId}].timestampMs`);
  if (!Number.isInteger(obs.simTick) || obs.simTick < 0) {
    throw new HkTd553GradingError(
      `observation[${obs.eventId}].simTick must be a non-negative integer`,
    );
  }
  assertFiniteNumber(obs.worldPosition.x, `observation[${obs.eventId}].worldPosition.x`);
  assertFiniteNumber(obs.worldPosition.y, `observation[${obs.eventId}].worldPosition.y`);
  assertFiniteNumber(obs.worldPosition.z, `observation[${obs.eventId}].worldPosition.z`);
  assertNonNegativeFinite(obs.speedKph, `observation[${obs.eventId}].speedKph`);
  if (obs.metricValue !== undefined) {
    assertFiniteNumber(obs.metricValue, `observation[${obs.eventId}].metricValue`);
  }
  return def;
}

/**
 * Deterministic HK TD 553 per-part fault evaluator:
 * - Enforces exact per-item (`同一項目`) minor escalation keyed strictly by `itemId`
 *   (NEVER aggregated across different items in the same section).
 * - Reaching `escalateAtMinorCount` (3) minors on the same `itemId` promotes that event
 *   to `severity: 'serious'` (`escalatedFromMinor: true`) and fails the part.
 * - Any serious fault fails the part (`passed = seriousCount === 0`).
 */
export function evaluatePartFaults(
  part: ExamPart,
  observations: readonly RawFaultObservation[],
  catalog: HkTd553Catalog = HK_TD553_CATALOG,
): PartGradingSummary {
  const itemsById = new Map<string, HkTd553FaultDefinition>(
    catalog.items.map((item) => [item.itemId, item] as const),
  );
  const seenEventIds = new Set<string>();
  const minorCounts = new Map<string, number>();
  const escalatedSet = new Set<string>();
  const events: FaultEvent[] = [];

  let minorCount = 0;
  let seriousCount = 0;

  for (const obs of observations) {
    const def = validateObservation(obs, part, itemsById, seenEventIds);

    let effectiveSeverity: FaultSeverity = obs.severity;
    let escalatedFromMinor = false;

    if (obs.severity === 'minor') {
      const nextCount = (minorCounts.get(obs.itemId) ?? 0) + 1;
      minorCounts.set(obs.itemId, nextCount);
      minorCount += 1;

      if (nextCount === def.escalateAtMinorCount) {
        effectiveSeverity = 'serious';
        escalatedFromMinor = true;
        seriousCount += 1;
        escalatedSet.add(obs.itemId);
      }
    } else {
      seriousCount += 1;
    }

    const detail = obs.detail ?? def.label;
    events.push({
      eventId: obs.eventId,
      itemId: obs.itemId,
      part,
      severity: effectiveSeverity,
      escalatedFromMinor,
      timestampMs: obs.timestampMs,
      simTick: obs.simTick,
      worldPosition: obs.worldPosition,
      speedKph: obs.speedKph,
      detail,
      ...(obs.metricValue === undefined ? {} : { metricValue: obs.metricValue }),
      ...(obs.metricUnit === undefined ? {} : { metricUnit: obs.metricUnit }),
    });
  }

  const sortedMinorCountByItemId: Record<string, number> = {};
  for (const key of [...minorCounts.keys()].sort()) {
    const count = minorCounts.get(key);
    if (count !== undefined) {
      sortedMinorCountByItemId[key] = count;
    }
  }

  return {
    part,
    passed: seriousCount === 0,
    minorCount,
    seriousCount,
    minorCountByItemId: sortedMinorCountByItemId,
    escalatedItemIds: [...escalatedSet].sort(),
    events,
  };
}
