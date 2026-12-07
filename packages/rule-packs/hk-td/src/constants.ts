import type { ExamPart, FaultSectionId, FaultSeverity, VehicleClassCode } from '@hk-drive/contracts';

export const FAULT_SECTION_PART = {
  part_b_parking: 'partB',
  part_b_turnabout: 'partB',
  part_b_hill: 'partB',
  part_b_control: 'partB',
  part_c_observation: 'partC',
  part_c_signals: 'partC',
  part_c_positioning: 'partC',
  part_c_speed_control: 'partC',
  part_c_traffic_controls: 'partC',
  part_c_hazards: 'partC',
  part_c_examiner_action: 'partC',
} as const satisfies Record<FaultSectionId, ExamPart>;

const VEHICLE_CLASS_LOOKUP = {
  '1A': true,
  '1': true,
  '2': true,
  '2A': true,
} as const satisfies Record<VehicleClassCode, true>;

const FAULT_SEVERITY_LOOKUP = {
  minor: true,
  serious: true,
} as const satisfies Record<FaultSeverity, true>;

export const TD553_ITEM_ID_PATTERN = /^TD553-([BC])-(\d{2})$/;

export function isVehicleClassCode(value: unknown): value is VehicleClassCode {
  return typeof value === 'string' && Object.hasOwn(VEHICLE_CLASS_LOOKUP, value);
}

export function isFaultSeverity(value: unknown): value is FaultSeverity {
  return typeof value === 'string' && Object.hasOwn(FAULT_SEVERITY_LOOKUP, value);
}
