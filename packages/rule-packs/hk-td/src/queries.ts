import type { ExamPart, HkTd553FaultDefinition, VehicleClassCode } from '@hk-drive/contracts';
import { HK_TD553_CATALOG } from './loader.js';

const ITEMS_BY_ID: ReadonlyMap<string, HkTd553FaultDefinition> = new Map(
  HK_TD553_CATALOG.items.map((item) => [item.itemId, item] as const),
);

export function getFaultDefinition(itemId: string): HkTd553FaultDefinition | undefined {
  return ITEMS_BY_ID.get(itemId);
}

export function getFaultsByPart(part: ExamPart): readonly HkTd553FaultDefinition[] {
  return HK_TD553_CATALOG.items.filter((item) => item.part === part);
}

export function getFaultsForVehicleClass(
  classCode: VehicleClassCode,
  part?: ExamPart,
): readonly HkTd553FaultDefinition[] {
  return HK_TD553_CATALOG.items.filter(
    (item) => item.applicableClasses.includes(classCode) && (part === undefined || item.part === part),
  );
}
