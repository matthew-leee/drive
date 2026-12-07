import type {
  BilingualText,
  FaultSeverity,
  HkTd553FaultDefinition,
  TD553_ESCALATION_MINOR_COUNT,
  Vec3,
} from '@hk-drive/contracts';

export interface HkTd553Catalog {
  readonly catalogVersion: string;
  readonly jurisdiction: 'HK';
  readonly sourceReference: string;
  readonly escalationMinorCount: typeof TD553_ESCALATION_MINOR_COUNT;
  readonly disclaimer: BilingualText;
  readonly items: readonly HkTd553FaultDefinition[];
}

/** One fault observation as proposed by an upstream evaluator, before per-item escalation. */
export interface RawFaultObservation {
  readonly eventId: string;
  readonly itemId: string;
  readonly severity: FaultSeverity;
  readonly timestampMs: number;
  readonly simTick: number;
  readonly worldPosition: Vec3;
  readonly speedKph: number;
  readonly detail?: BilingualText;
  readonly metricValue?: number;
  readonly metricUnit?: string;
}
