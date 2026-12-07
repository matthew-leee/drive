import {
  PHASE1_VEHICLE_SPECS,
  type ExamMode,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';

export type HudClusterId =
  | 'steering'
  | 'pedals'
  | 'clutch'
  | 'gears'
  | 'glances'
  | 'stalks';

export interface HudClusterConfig {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly scale: number;
  readonly opacity: number;
}

export type HudLayout = Readonly<Record<HudClusterId, HudClusterConfig>>;

export const HUD_LAYOUT_STORAGE_KEY = 'hk_drive_hud_layout_v1' as const;

export const HUD_CLUSTER_IDS: readonly HudClusterId[] = [
  'steering',
  'pedals',
  'clutch',
  'gears',
  'glances',
  'stalks',
];

export interface HudStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const HUD_OFFSET_MIN = -280;
export const HUD_OFFSET_MAX = 280;
export const HUD_SCALE_MIN = 0.7;
export const HUD_SCALE_MAX = 1.4;
export const HUD_OPACITY_MIN = 0.35;
export const HUD_OPACITY_MAX = 1.0;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

export function clampHudClusterConfig(config: HudClusterConfig): HudClusterConfig {
  return {
    offsetX: clamp(config.offsetX, HUD_OFFSET_MIN, HUD_OFFSET_MAX),
    offsetY: clamp(config.offsetY, HUD_OFFSET_MIN, HUD_OFFSET_MAX),
    scale: clamp(config.scale, HUD_SCALE_MIN, HUD_SCALE_MAX),
    opacity: clamp(config.opacity, HUD_OPACITY_MIN, HUD_OPACITY_MAX),
  };
}

export function createDefaultClusterConfig(): HudClusterConfig {
  return {
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    opacity: 1,
  };
}

export function createDefaultHudLayout(): HudLayout {
  return {
    steering: createDefaultClusterConfig(),
    pedals: createDefaultClusterConfig(),
    clutch: createDefaultClusterConfig(),
    gears: createDefaultClusterConfig(),
    glances: createDefaultClusterConfig(),
    stalks: createDefaultClusterConfig(),
  };
}

function resolveStorage(storage?: HudStorageLike): HudStorageLike | null {
  if (storage) {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined') {
      const g = globalThis as unknown as { localStorage?: HudStorageLike };
      if (g.localStorage) {
        return g.localStorage;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseClusterConfig(value: unknown): HudClusterConfig {
  const fallback = createDefaultClusterConfig();
  if (!isRecord(value)) {
    return fallback;
  }
  const offsetX = typeof value.offsetX === 'number' ? value.offsetX : fallback.offsetX;
  const offsetY = typeof value.offsetY === 'number' ? value.offsetY : fallback.offsetY;
  const scale = typeof value.scale === 'number' ? value.scale : fallback.scale;
  const opacity = typeof value.opacity === 'number' ? value.opacity : fallback.opacity;
  return clampHudClusterConfig({ offsetX, offsetY, scale, opacity });
}

function coerceToHudLayout(value: unknown): HudLayout {
  const fallback = createDefaultHudLayout();
  if (!isRecord(value)) {
    return fallback;
  }
  const result = {} as Record<HudClusterId, HudClusterConfig>;
  for (const id of HUD_CLUSTER_IDS) {
    result[id] = parseClusterConfig(value[id]);
  }
  return result;
}

export function loadHudLayout(storage?: HudStorageLike): HudLayout {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return createDefaultHudLayout();
  }
  try {
    const raw = resolved.getItem(HUD_LAYOUT_STORAGE_KEY);
    if (raw === null || raw === '') {
      return createDefaultHudLayout();
    }
    const parsed: unknown = JSON.parse(raw);
    return coerceToHudLayout(parsed);
  } catch {
    return createDefaultHudLayout();
  }
}

export function saveHudLayout(layout: HudLayout, storage?: HudStorageLike): void {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    return;
  }
  try {
    const clamped = coerceToHudLayout(layout);
    resolved.setItem(HUD_LAYOUT_STORAGE_KEY, JSON.stringify(clamped));
  } catch {
    return;
  }
}

export function updateClusterLayout(
  layout: HudLayout,
  id: HudClusterId,
  patch: Partial<HudClusterConfig>,
): HudLayout {
  const current = layout[id];
  const next: HudClusterConfig = clampHudClusterConfig({
    offsetX: patch.offsetX ?? current.offsetX,
    offsetY: patch.offsetY ?? current.offsetY,
    scale: patch.scale ?? current.scale,
    opacity: patch.opacity ?? current.opacity,
  });
  return {
    ...layout,
    [id]: next,
  };
}

export function resetHudLayout(storage?: HudStorageLike): HudLayout {
  const defaultLayout = createDefaultHudLayout();
  const resolved = resolveStorage(storage);
  if (resolved) {
    try {
      resolved.removeItem(HUD_LAYOUT_STORAGE_KEY);
    } catch {
      // Ignore remove errors and still attempt to persist defaults below
    }
    try {
      resolved.setItem(HUD_LAYOUT_STORAGE_KEY, JSON.stringify(defaultLayout));
    } catch {
      return defaultLayout;
    }
  }
  return defaultLayout;
}

export function areGuidedOverlaysAllowed(examMode: ExamMode): boolean {
  return (
    examMode === 'guided' ||
    examMode === 'micro_drill' ||
    examMode === 'free_drive'
  );
}

/**
 * Mock Part B and Mock Combined exams require the full Part B yard (all 4 stations)
 * from `free_yard`, preventing single-station spawns from passing a full mock exam.
 */
export function isSingleStationSpawnAllowed(examMode: ExamMode): boolean {
  return examMode !== 'mock_part_b' && examMode !== 'mock_combined';
}

export function shouldShowManualClutchControls(vehicleId: VehicleArchetypeId): boolean {
  return PHASE1_VEHICLE_SPECS[vehicleId].transmission === 'manual';
}
