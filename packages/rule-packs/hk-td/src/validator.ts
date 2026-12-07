import {
  TD553_ESCALATION_MINOR_COUNT,
  type BilingualText,
  type FaultNumericThreshold,
  type FaultSectionId,
  type FaultSeverity,
  type HkTd553FaultDefinition,
  type VehicleClassCode,
} from '@hk-drive/contracts';
import {
  FAULT_SECTION_PART,
  TD553_ITEM_ID_PATTERN,
  isFaultSeverity,
  isVehicleClassCode,
} from './constants.js';
import {
  findMandarinColloquialisms,
  findMainlandMandarinisms,
  findSimplifiedCharacters,
  hasCantoneseMarker,
} from './lexicon.js';
import type { HkTd553Catalog } from './types.js';

export class HkTd553CatalogValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid HK TD 553 catalog:\n- ${issues.join('\n- ')}`);
    this.name = 'HkTd553CatalogValidationError';
    this.issues = issues;
  }
}

type JsonObject = Record<string, unknown>;
type ZhCheck = 'formal' | 'colloquial';

const ITEM_FIELDS = [
  'itemId',
  'tdFormCode',
  'part',
  'section',
  'label',
  'colloquialHint',
  'allowedSeverities',
  'defaultSeverity',
  'escalateAtMinorCount',
  'applicableClasses',
  'instantFailOnSerious',
  'ruleNotes',
] as const;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFaultSectionId(value: unknown): value is FaultSectionId {
  return typeof value === 'string' && Object.hasOwn(FAULT_SECTION_PART, value);
}

function checkFields(
  value: JsonObject,
  path: string,
  required: readonly string[],
  optional: readonly string[],
  issues: string[],
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of required) {
    if (!Object.hasOwn(value, key)) {
      issues.push(`${path}.${key}: missing required field`);
    }
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      issues.push(`${path}.${key}: unknown field`);
    }
  }
}

function readText(value: unknown, path: string, issues: string[]): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push(`${path}: must be a non-empty string`);
    return undefined;
  }
  return value;
}

function checkZhHk(text: string, path: string, mode: ZhCheck, issues: string[]): void {
  for (const entry of findMainlandMandarinisms(text)) {
    issues.push(`${path}: Mainland Mandarinism "${entry.term}" is forbidden (use ${entry.preferred})`);
  }
  for (const character of findSimplifiedCharacters(text)) {
    issues.push(`${path}: simplified-only character "${character}" is forbidden in zh-HK text`);
  }
  if (mode === 'colloquial') {
    if (!hasCantoneseMarker(text)) {
      issues.push(`${path}: colloquial zh-HK text has no Cantonese marker`);
    }
    for (const entry of findMandarinColloquialisms(text)) {
      issues.push(`${path}: Mandarin colloquialism "${entry.term}" is forbidden (use ${entry.preferred})`);
    }
  }
}

function readBilingual(
  value: unknown,
  path: string,
  issues: string[],
  mode: ZhCheck,
): BilingualText | undefined {
  if (!isJsonObject(value)) {
    issues.push(`${path}: must be an object with zhHK and en`);
    return undefined;
  }
  checkFields(value, path, ['zhHK', 'en'], [], issues);
  const zhHK = readText(value['zhHK'], `${path}.zhHK`, issues);
  const en = readText(value['en'], `${path}.en`, issues);
  if (zhHK !== undefined) {
    checkZhHk(zhHK, `${path}.zhHK`, mode, issues);
  }
  if (zhHK === undefined || en === undefined) {
    return undefined;
  }
  return { zhHK, en };
}

function readNumericThreshold(
  value: unknown,
  path: string,
  issues: string[],
): FaultNumericThreshold | undefined {
  if (!isJsonObject(value)) {
    issues.push(`${path}: must be an object with metric, value and unit`);
    return undefined;
  }
  checkFields(value, path, ['metric', 'value', 'unit'], [], issues);
  const metric = readText(value['metric'], `${path}.metric`, issues);
  const unit = readText(value['unit'], `${path}.unit`, issues);
  const amount = value['value'];
  const validAmount = typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
  if (!validAmount) {
    issues.push(`${path}.value: must be a finite positive number`);
  }
  if (metric === undefined || unit === undefined || !validAmount) {
    return undefined;
  }
  return { metric, value: amount, unit };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

function validateItem(
  raw: unknown,
  index: number,
  seenIds: Set<string>,
  seenFormCodes: Set<string>,
  issues: string[],
): HkTd553FaultDefinition | undefined {
  const path = `items[${index}]`;
  if (!isJsonObject(raw)) {
    issues.push(`${path}: must be an object`);
    return undefined;
  }
  const issueCountBefore = issues.length;
  checkFields(raw, path, ITEM_FIELDS, ['numericThreshold'], issues);

  const itemId = readText(raw['itemId'], `${path}.itemId`, issues);
  let idPart: 'partB' | 'partC' | undefined;
  if (itemId !== undefined) {
    const match = TD553_ITEM_ID_PATTERN.exec(itemId);
    if (match === null) {
      issues.push(`${path}.itemId: must match TD553-B-NN or TD553-C-NN`);
    } else {
      idPart = match[1] === 'B' ? 'partB' : 'partC';
    }
    if (seenIds.has(itemId)) {
      issues.push(`${path}.itemId: duplicate itemId "${itemId}"`);
    }
    seenIds.add(itemId);
  }

  const tdFormCode = readText(raw['tdFormCode'], `${path}.tdFormCode`, issues);
  if (tdFormCode !== undefined) {
    if (seenFormCodes.has(tdFormCode)) {
      issues.push(`${path}.tdFormCode: duplicate tdFormCode "${tdFormCode}"`);
    }
    seenFormCodes.add(tdFormCode);
  }

  const part = raw['part'];
  if (part !== 'partB' && part !== 'partC') {
    issues.push(`${path}.part: must be "partB" or "partC"`);
  } else if (idPart !== undefined && idPart !== part) {
    issues.push(`${path}.itemId: prefix ${idPart} does not match part ${part}`);
  }

  const section = raw['section'];
  if (!isFaultSectionId(section)) {
    issues.push(`${path}.section: unknown FaultSectionId`);
  } else if ((part === 'partB' || part === 'partC') && FAULT_SECTION_PART[section] !== part) {
    issues.push(`${path}.section: "${section}" does not belong to ${String(part)}`);
  }

  const label = readBilingual(raw['label'], `${path}.label`, issues, 'formal');
  const colloquialHint = readBilingual(raw['colloquialHint'], `${path}.colloquialHint`, issues, 'colloquial');
  const ruleNotes = readBilingual(raw['ruleNotes'], `${path}.ruleNotes`, issues, 'formal');

  let allowedSeverities: FaultSeverity[] | undefined;
  const allowedRaw = raw['allowedSeverities'];
  if (!Array.isArray(allowedRaw) || allowedRaw.length === 0) {
    issues.push(`${path}.allowedSeverities: must be a non-empty array`);
  } else {
    const severities = allowedRaw.filter(isFaultSeverity);
    if (severities.length !== allowedRaw.length) {
      issues.push(`${path}.allowedSeverities: only "minor" and "serious" are allowed`);
    }
    if (new Set(severities).size !== severities.length) {
      issues.push(`${path}.allowedSeverities: duplicate severity`);
    }
    allowedSeverities = severities;
  }

  const defaultRaw = raw['defaultSeverity'];
  const defaultSeverity = isFaultSeverity(defaultRaw) ? defaultRaw : undefined;
  if (defaultSeverity === undefined || allowedSeverities?.includes(defaultSeverity) !== true) {
    issues.push(`${path}.defaultSeverity: must be one of allowedSeverities`);
  }

  if (raw['escalateAtMinorCount'] !== TD553_ESCALATION_MINOR_COUNT) {
    issues.push(`${path}.escalateAtMinorCount: must equal ${TD553_ESCALATION_MINOR_COUNT}`);
  }

  let applicableClasses: VehicleClassCode[] | undefined;
  const classesRaw = raw['applicableClasses'];
  if (!Array.isArray(classesRaw) || classesRaw.length === 0) {
    issues.push(`${path}.applicableClasses: must be a non-empty array`);
  } else {
    const classes = classesRaw.filter(isVehicleClassCode);
    if (classes.length !== classesRaw.length) {
      issues.push(`${path}.applicableClasses: unknown vehicle class`);
    }
    if (new Set(classes).size !== classes.length) {
      issues.push(`${path}.applicableClasses: duplicate vehicle class`);
    }
    applicableClasses = classes;
  }

  if (raw['instantFailOnSerious'] !== true) {
    issues.push(`${path}.instantFailOnSerious: must be true (any serious mistake fails the part)`);
  }

  const numericThreshold = Object.hasOwn(raw, 'numericThreshold')
    ? readNumericThreshold(raw['numericThreshold'], `${path}.numericThreshold`, issues)
    : undefined;

  if (
    issues.length !== issueCountBefore ||
    itemId === undefined ||
    tdFormCode === undefined ||
    (part !== 'partB' && part !== 'partC') ||
    !isFaultSectionId(section) ||
    label === undefined ||
    colloquialHint === undefined ||
    ruleNotes === undefined ||
    allowedSeverities === undefined ||
    defaultSeverity === undefined ||
    applicableClasses === undefined
  ) {
    return undefined;
  }
  return {
    itemId,
    tdFormCode,
    part,
    section,
    label,
    colloquialHint,
    allowedSeverities,
    defaultSeverity,
    escalateAtMinorCount: TD553_ESCALATION_MINOR_COUNT,
    applicableClasses,
    instantFailOnSerious: true,
    ruleNotes,
    ...(numericThreshold === undefined ? {} : { numericThreshold }),
  };
}

/**
 * Validates an untrusted TD 553 catalog and returns a deep-frozen typed copy.
 * Reports every issue found, not just the first one.
 */
export function validateHkTd553Catalog(raw: unknown): HkTd553Catalog {
  if (!isJsonObject(raw)) {
    throw new HkTd553CatalogValidationError(['$: catalog must be an object']);
  }
  const issues: string[] = [];
  checkFields(
    raw,
    '$',
    ['catalogVersion', 'jurisdiction', 'sourceReference', 'escalationMinorCount', 'disclaimer', 'items'],
    [],
    issues,
  );
  const catalogVersion = readText(raw['catalogVersion'], '$.catalogVersion', issues);
  if (raw['jurisdiction'] !== 'HK') {
    issues.push('$.jurisdiction: must be "HK"');
  }
  const sourceReference = readText(raw['sourceReference'], '$.sourceReference', issues);
  if (sourceReference !== undefined) {
    checkZhHk(sourceReference, '$.sourceReference', 'formal', issues);
  }
  if (raw['escalationMinorCount'] !== TD553_ESCALATION_MINOR_COUNT) {
    issues.push(`$.escalationMinorCount: must equal ${TD553_ESCALATION_MINOR_COUNT}`);
  }
  const disclaimer = readBilingual(raw['disclaimer'], '$.disclaimer', issues, 'formal');

  const itemsRaw = raw['items'];
  const items: HkTd553FaultDefinition[] = [];
  if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
    issues.push('$.items: must be a non-empty array');
  } else {
    const seenIds = new Set<string>();
    const seenFormCodes = new Set<string>();
    itemsRaw.forEach((item: unknown, index: number) => {
      const validItem = validateItem(item, index, seenIds, seenFormCodes, issues);
      if (validItem !== undefined) {
        items.push(validItem);
      }
    });
  }

  if (issues.length > 0 || catalogVersion === undefined || sourceReference === undefined || disclaimer === undefined) {
    throw new HkTd553CatalogValidationError(issues);
  }
  const catalog: HkTd553Catalog = {
    catalogVersion,
    jurisdiction: 'HK',
    sourceReference,
    escalationMinorCount: TD553_ESCALATION_MINOR_COUNT,
    disclaimer,
    items,
  };
  return deepFreeze(catalog);
}
