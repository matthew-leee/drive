export { HK_TD553_CATALOG, loadHkTd553Catalog } from './loader.js';
export { getFaultDefinition, getFaultsByPart, getFaultsForVehicleClass } from './queries.js';
export { HkTd553CatalogValidationError, validateHkTd553Catalog } from './validator.js';
export {
  HkTd553GradingError,
  LGV_REAR_BOX_MAX_DEPTH_M,
  REVERSE_READJUSTMENT_THRESHOLD_M,
  ROLLBACK_NOISE_FLOOR_M,
  ROLLBACK_SERIOUS_THRESHOLD_M,
  classifyLgvRearBoxDepth,
  classifyReverseReadjustment,
  classifyRollbackSeverity,
  evaluatePartFaults,
  resolveExamResultState,
} from './grading.js';
export {
  findMainlandMandarinisms,
  findMandarinColloquialisms,
  findSimplifiedCharacters,
  hasCantoneseMarker,
} from './lexicon.js';
export {
  BAY_MINOR_HEADING_DEG,
  BAY_MINOR_OVERHANG_MAX_M,
  classifyHazardZoneKind,
  evaluateBayAlignment,
  evaluateHazardContacts,
  evaluateLgvRearBox,
  expandObb,
  normalizeAngleRad,
  toObbLocalPoint,
  type BayAlignmentResult,
  type HazardContactHit,
  type HazardContactKind,
  type LgvRearBoxResult,
} from './partBGeometry.js';
export {
  PartBRuleEngine,
  buildYellowSheetReport,
  spawnPresetToStation,
  type BuildYellowSheetReportOptions,
  type PartBEngineConfig,
  type PartBEngineRunStatus,
  type PartBEngineSnapshot,
  type PartBEvaluationTickInput,
  type PartBStationId,
  type PartBTickResult,
} from './partBEngine.js';
export type { HkTd553Catalog, RawFaultObservation } from './types.js';
