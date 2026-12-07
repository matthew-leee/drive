import catalogJson from './catalog.json' with { type: 'json' };
import { validateHkTd553Catalog } from './validator.js';
import type { HkTd553Catalog } from './types.js';

let cachedCatalog: HkTd553Catalog | undefined;

/** Validates the bundled `catalog.json` once and returns the same frozen catalog thereafter. */
export function loadHkTd553Catalog(): HkTd553Catalog {
  cachedCatalog ??= validateHkTd553Catalog(catalogJson);
  return cachedCatalog;
}

export const HK_TD553_CATALOG: HkTd553Catalog = loadHkTd553Catalog();
