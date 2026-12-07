import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  type CameraMode,
  type ExamMode,
  type ExamResultState,
  type FaultSectionId,
} from '@hk-drive/contracts';
import {
  findMainlandMandarinisms,
  findMandarinColloquialisms,
  findSimplifiedCharacters,
  hasCantoneseMarker,
} from '@hk-drive/rule-pack-hk-td';
import type { PartBSpawnPresetId } from '@hk-drive/world-hk/spec';
import { describe, expect, it } from 'vitest';
import {
  COLLOQUIAL_DICTIONARY_PATHS,
  HK_UI_DICTIONARY,
  pickText,
} from '../i18n/dictionary.js';

interface WalkedEntry {
  readonly path: string;
  readonly zhHK: string;
  readonly en: string;
}

function collectBilingualEntries(node: unknown, prefix = ''): WalkedEntry[] {
  if (
    typeof node === 'object' &&
    node !== null &&
    'zhHK' in node &&
    'en' in node &&
    typeof (node as Record<string, unknown>).zhHK === 'string' &&
    typeof (node as Record<string, unknown>).en === 'string'
  ) {
    const rec = node as { zhHK: string; en: string };
    return [{ path: prefix, zhHK: rec.zhHK, en: rec.en }];
  }
  if (typeof node === 'object' && node !== null) {
    const out: WalkedEntry[] = [];
    for (const [key, value] of Object.entries(node)) {
      if (prefix === '' && key === 'localeNames') {
        continue;
      }
      out.push(...collectBilingualEntries(value, prefix ? `${prefix}.${key}` : key));
    }
    return out;
  }
  return [];
}

describe('DRV-010 / DRV-011: Bilingual HK Cantonese UI Dictionary & Lexicon Guard', () => {
  const entries = collectBilingualEntries(HK_UI_DICTIONARY);
  const colloquialSet = new Set(COLLOQUIAL_DICTIONARY_PATHS);

  it('contains non-empty zhHK and en text for every dictionary entry and exact disclaimer', () => {
    expect(entries.length).toBeGreaterThanOrEqual(100);
    for (const entry of entries) {
      expect(entry.zhHK.trim().length, `${entry.path}.zhHK`).toBeGreaterThan(0);
      expect(entry.en.trim().length, `${entry.path}.en`).toBeGreaterThan(0);
    }
    expect(HK_UI_DICTIONARY.disclaimer).toEqual(DEFAULT_NON_OFFICIAL_DISCLAIMER);
    expect(HK_UI_DICTIONARY.localeNames.zhHK).toBe('繁體粵語');
    expect(HK_UI_DICTIONARY.localeNames.en).toBe('EN');
    expect(pickText(HK_UI_DICTIONARY.brandTitle, 'zhHK')).toBe(HK_UI_DICTIONARY.brandTitle.zhHK);
    expect(pickText(HK_UI_DICTIONARY.brandTitle, 'en')).toBe(HK_UI_DICTIONARY.brandTitle.en);
  });

  it('covers all ExamMode, PartBSpawnPresetId, CameraMode, FaultSectionId, and ExamResultState keys', () => {
    const examModes: readonly ExamMode[] = [
      'guided',
      'micro_drill',
      'mock_part_b',
      'mock_part_c',
      'mock_combined',
      'free_drive',
    ];
    for (const mode of examModes) {
      expect(HK_UI_DICTIONARY.examModes[mode]).toBeDefined();
    }

    const stations: readonly (PartBSpawnPresetId | 'full_part_b')[] = [
      'free_yard',
      's_park',
      'l_park',
      'three_point',
      'slope_start',
      'full_part_b',
    ];
    for (const s of stations) {
      expect(HK_UI_DICTIONARY.stations[s]).toBeDefined();
      expect(HK_UI_DICTIONARY.stationHints[s]).toBeDefined();
    }

    const cameras: readonly CameraMode[] = ['cockpit', 'topDown', 'chase'];
    for (const c of cameras) {
      expect(HK_UI_DICTIONARY.cameras[c]).toBeDefined();
    }

    const sections: readonly FaultSectionId[] = [
      'part_b_parking',
      'part_b_turnabout',
      'part_b_hill',
      'part_b_control',
      'part_c_observation',
      'part_c_signals',
      'part_c_positioning',
      'part_c_speed_control',
      'part_c_traffic_controls',
      'part_c_hazards',
      'part_c_examiner_action',
    ];
    for (const sec of sections) {
      expect(HK_UI_DICTIONARY.faultSections[sec]).toBeDefined();
    }

    const results: readonly ExamResultState[] = [
      'COMBINED_PASS',
      'PART_B_PASS_PART_C_FAIL',
      'PART_B_FAIL_PART_C_PASS',
      'COMBINED_FAIL',
      'PART_B_PASS',
      'PART_B_FAIL',
      'PART_C_PASS',
      'PART_C_FAIL',
    ];
    for (const r of results) {
      expect(HK_UI_DICTIONARY.examResults[r].badge).toBeDefined();
      expect(HK_UI_DICTIONARY.examResults[r].summary).toBeDefined();
    }
  });

  it('passes HK lexicon guard: zero Mainland Mandarinisms, zero simplified chars, and authentic Cantonese口語', () => {
    for (const entry of entries) {
      expect(findMainlandMandarinisms(entry.zhHK), `${entry.path} Mandarinism`).toEqual([]);
      expect(findSimplifiedCharacters(entry.zhHK), `${entry.path} Simplified`).toEqual([]);

      if (colloquialSet.has(entry.path)) {
        expect(
          findMandarinColloquialisms(entry.zhHK),
          `${entry.path} Mandarin colloquialism`,
        ).toEqual([]);
        expect(hasCantoneseMarker(entry.zhHK), `${entry.path} Cantonese marker`).toBe(true);
      }
    }

    // Ensure every path declared in COLLOQUIAL_DICTIONARY_PATHS resolves to a real entry
    const entryPaths = new Set(entries.map((e) => e.path));
    for (const colloquialPath of COLLOQUIAL_DICTIONARY_PATHS) {
      expect(entryPaths.has(colloquialPath), `Missing colloquial path ${colloquialPath}`).toBe(true);
    }
  });
});
