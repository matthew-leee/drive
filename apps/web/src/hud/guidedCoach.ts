import type {
  BilingualText,
  ExamMode,
  GearPosition,
  TurnSignalState,
} from '@hk-drive/contracts';
import type { PartBEngineRunStatus } from '@hk-drive/rule-pack-hk-td';
import type { PartBSpawnPresetId } from '@hk-drive/world-hk/spec';
import { HK_UI_DICTIONARY } from '../i18n/dictionary.js';
import { areGuidedOverlaysAllowed, isSingleStationSpawnAllowed } from './hudLayoutStore.js';

export type GuidedCoachStepKey = keyof typeof HK_UI_DICTIONARY.coachSteps;

export interface GuidedCoachContext {
  readonly examMode: ExamMode;
  readonly spawnId: PartBSpawnPresetId;
  readonly isManual: boolean;
  readonly handbrake: boolean;
  readonly gear: GearPosition;
  readonly signal: TurnSignalState;
  readonly runStatus: PartBEngineRunStatus;
}

export interface GuidedCoachState {
  readonly stepKey: GuidedCoachStepKey;
  readonly text: BilingualText;
}

/**
 * DRV-047 / UX-P1-05: Computes a concise 1-line dynamic step coach for the active drill.
 * Strictly returns `null` in Mock Exam modes (`mock_part_b`, `mock_part_c`, `mock_combined`).
 */
export function computeGuidedStepCoach(ctx: GuidedCoachContext): GuidedCoachState | null {
  if (!areGuidedOverlaysAllowed(ctx.examMode)) {
    return null;
  }

  let stepKey: GuidedCoachStepKey;

  if (ctx.runStatus === 'passed') {
    stepKey = 'completedStep';
  } else if (ctx.spawnId === 's_park' || ctx.spawnId === 'l_park') {
    if (ctx.handbrake) {
      stepKey = 'parkReleaseHb';
    } else if (ctx.gear !== 'R') {
      stepKey = 'parkShiftR';
    } else if (ctx.signal !== 'left') {
      stepKey = 'parkSignalLeft';
    } else {
      stepKey = 'parkReverseSteady';
    }
  } else if (ctx.spawnId === 'three_point') {
    if (ctx.handbrake) {
      stepKey = 'threePointReleaseHb';
    } else if (ctx.gear === 'R') {
      stepKey = 'threePointReverse';
    } else {
      stepKey = 'threePointForward';
    }
  } else if (ctx.spawnId === 'slope_start') {
    if (ctx.isManual) {
      stepKey = ctx.handbrake ? 'slopeManualHb' : 'slopeManualDrive';
    } else {
      stepKey = ctx.handbrake ? 'slopeAutoHb' : 'slopeAutoDrive';
    }
  } else {
    stepKey = ctx.handbrake ? 'freeYardHb' : 'freeYardDrive';
  }

  return {
    stepKey,
    text: HK_UI_DICTIONARY.coachSteps[stepKey],
  };
}

export const PART_B_DRILL_SEQUENCE: readonly PartBSpawnPresetId[] = [
  's_park',
  'l_park',
  'three_point',
  'slope_start',
];

/**
 * DRV-047 / UX-P2-01: Returns the next Part B drill station in the 4-station sequence
 * (`s_park` -> `l_park` -> `three_point` -> `slope_start` -> `s_park`), or `null` when
 * the current exam mode locks single-station spawns (Mock Part B / Mock Combined).
 */
export function getNextPartBStation(
  currentSpawn: PartBSpawnPresetId,
  examMode: ExamMode,
): PartBSpawnPresetId | null {
  if (!isSingleStationSpawnAllowed(examMode) || examMode === 'mock_part_c') {
    return null;
  }
  const idx = PART_B_DRILL_SEQUENCE.indexOf(currentSpawn);
  if (idx === -1) {
    return PART_B_DRILL_SEQUENCE[0] ?? 's_park';
  }
  return PART_B_DRILL_SEQUENCE[(idx + 1) % PART_B_DRILL_SEQUENCE.length] ?? 's_park';
}
