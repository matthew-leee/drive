import type { BilingualText, Vec3 } from './geometry.js';
import type { VehicleArchetypeId, VehicleClassCode } from './vehicle.js';

export type FaultSeverity = 'minor' | 'serious';

export type ExamPart = 'partB' | 'partC';

export type ExamMode =
  | 'guided'
  | 'micro_drill'
  | 'mock_part_b'
  | 'mock_part_c'
  | 'mock_combined'
  | 'free_drive';

/**
 * Official Hong Kong Transport Department test result states, including
 * Combined Test partial-pass retention (保留乙部/丙部及格成績).
 */
export type ExamResultState =
  | 'COMBINED_PASS'
  | 'PART_B_PASS_PART_C_FAIL'
  | 'PART_B_FAIL_PART_C_PASS'
  | 'COMBINED_FAIL'
  | 'PART_B_PASS'
  | 'PART_B_FAIL'
  | 'PART_C_PASS'
  | 'PART_C_FAIL';

export type FaultSectionId =
  | 'part_b_parking'
  | 'part_b_turnabout'
  | 'part_b_hill'
  | 'part_b_control'
  | 'part_c_observation'
  | 'part_c_signals'
  | 'part_c_positioning'
  | 'part_c_speed_control'
  | 'part_c_traffic_controls'
  | 'part_c_hazards'
  | 'part_c_examiner_action';

export interface FaultNumericThreshold {
  readonly metric: string;
  readonly value: number;
  readonly unit: string;
}

/**
 * Authoritative HK TD 553 ("黃紙") fault catalog entry.
 * Per-item escalation (`同一項目`) is strictly keyed by `itemId`, never by section/category.
 */
export interface FaultDefinition {
  readonly itemId: string;
  /** Reference code mapping to TD 553 layout/sectioning. */
  readonly tdFormCode: string;
  readonly part: ExamPart;
  readonly section: FaultSectionId;
  readonly label: BilingualText;
  /** Natural Hong Kong driving-school / Cantonese colloquial hint. */
  readonly colloquialHint: BilingualText;
  readonly allowedSeverities: readonly FaultSeverity[];
  readonly defaultSeverity: FaultSeverity;
  /**
   * Number of minor faults on this EXACT `itemId` (`同一項目`) that escalates to Serious.
   * For HK TD 553 this is 3.
   */
  readonly escalateAtMinorCount: number;
  readonly applicableClasses: readonly VehicleClassCode[];
  readonly instantFailOnSerious: boolean;
  readonly ruleNotes: BilingualText;
  readonly numericThreshold?: FaultNumericThreshold;
}

export interface FaultEvent {
  readonly eventId: string;
  readonly itemId: string;
  readonly part: ExamPart;
  readonly severity: FaultSeverity;
  /** True when promoted to serious via reaching `escalateAtMinorCount` on this exact `itemId`. */
  readonly escalatedFromMinor: boolean;
  readonly timestampMs: number;
  readonly simTick: number;
  readonly worldPosition: Vec3;
  readonly speedKph: number;
  readonly detail: BilingualText;
  readonly metricValue?: number;
  readonly metricUnit?: string;
}

export interface PartGradingSummary {
  readonly part: ExamPart;
  readonly passed: boolean;
  readonly minorCount: number;
  readonly seriousCount: number;
  /** Per-item minor fault tally keyed strictly by `FaultDefinition.itemId`. */
  readonly minorCountByItemId: Readonly<Record<string, number>>;
  readonly escalatedItemIds: readonly string[];
  readonly events: readonly FaultEvent[];
}

export interface YellowSheetReport {
  readonly reportId: string;
  readonly catalogVersion: string;
  readonly examMode: ExamMode;
  readonly vehicleClass: VehicleClassCode;
  readonly vehicleSpecId: VehicleArchetypeId;
  readonly routeId?: string;
  readonly startedAtIso: string;
  readonly completedAtIso: string;
  readonly durationMs: number;
  readonly resultState: ExamResultState;
  /**
   * False when generated mid-run (e.g. Yellow Sheet preview while still driving) or
   * finalized before all required stations were completed. Omitted on legacy fixtures
   * that represent completed evaluations.
   */
  readonly evaluationComplete?: boolean;
  readonly partB?: PartGradingSummary;
  readonly partC?: PartGradingSummary;
  readonly disclaimer: BilingualText;
}

/** Official HK TD 553 per-item minor-to-serious escalation count (`同一項目累計3次`). */
export const TD553_ESCALATION_MINOR_COUNT = 3 as const;

export interface HkTd553FaultDefinition extends FaultDefinition {
  readonly escalateAtMinorCount: typeof TD553_ESCALATION_MINOR_COUNT;
}

export const DEFAULT_NON_OFFICIAL_DISCLAIMER: BilingualText = {
  zhHK: '本軟件為獨立駕駛考試訓練模擬工具，與香港特別行政區政府運輸署並無任何官方聯繫或認可，模擬成績僅供參考。',
  en: 'Independent driving test training simulator. Not affiliated with or endorsed by the Transport Department of the HKSAR Government. Simulated results are for practice reference only.',
};
