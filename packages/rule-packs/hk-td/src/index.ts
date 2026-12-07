export { HK_TD553_CATALOG, loadHkTd553Catalog } from './loader.js';
export { getFaultDefinition, getFaultsByPart, getFaultsForVehicleClass } from './queries.js';
export { HkTd553CatalogValidationError, validateHkTd553Catalog } from './validator.js';
export {
  HkTd553GradingError,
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
export type { HkTd553Catalog, RawFaultObservation } from './types.js';
