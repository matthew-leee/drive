import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HUD_LAYOUT_STORAGE_KEY,
  areGuidedOverlaysAllowed,
  createDefaultHudLayout,
  isSingleStationSpawnAllowed,
  loadHudLayout,
  resetHudLayout,
  saveHudLayout,
  shouldShowManualClutchControls,
  updateClusterLayout,
  type HudLayout,
  type HudStorageLike,
} from '../hud/hudLayoutStore.js';
import { computeAckermannTrajectoryPoints } from '../scene/guidedOverlays.js';

class MockStorage implements HudStorageLike {
  private readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  clear(): void {
    this.data.clear();
  }

  get size(): number {
    return this.data.size;
  }
}

describe('DRV-007: areGuidedOverlaysAllowed', () => {
  it('allows guided, micro_drill and free_drive but strictly blocks all Mock Exam modes', () => {
    expect(areGuidedOverlaysAllowed('mock_part_b')).toBe(false);
    expect(areGuidedOverlaysAllowed('mock_part_c')).toBe(false);
    expect(areGuidedOverlaysAllowed('mock_combined')).toBe(false);
    expect(areGuidedOverlaysAllowed('guided')).toBe(true);
    expect(areGuidedOverlaysAllowed('micro_drill')).toBe(true);
    expect(areGuidedOverlaysAllowed('free_drive')).toBe(true);
  });
});

describe('DRV-012 P1-1: isSingleStationSpawnAllowed', () => {
  it('locks mock_part_b and mock_combined to full yard while allowing single-station spawns in practice/drill modes', () => {
    expect(isSingleStationSpawnAllowed('mock_part_b')).toBe(false);
    expect(isSingleStationSpawnAllowed('mock_combined')).toBe(false);
    expect(isSingleStationSpawnAllowed('guided')).toBe(true);
    expect(isSingleStationSpawnAllowed('micro_drill')).toBe(true);
    expect(isSingleStationSpawnAllowed('free_drive')).toBe(true);
  });
});

describe('DRV-007: shouldShowManualClutchControls', () => {
  it('shows clutch only for manual Class 1 / Class 2 and hides it for all 1A / 2A', () => {
    expect(shouldShowManualClutchControls('sedan_1')).toBe(true);
    expect(shouldShowManualClutchControls('van_2')).toBe(true);
    expect(shouldShowManualClutchControls('hatchback_1a')).toBe(false);
    expect(shouldShowManualClutchControls('sedan_1a')).toBe(false);
    expect(shouldShowManualClutchControls('suv_1a')).toBe(false);
    expect(shouldShowManualClutchControls('van_2a')).toBe(false);
  });
});

describe('DRV-007: hudLayoutStore', () => {
  it('returns the default layout with zero offsets and full scale / opacity', () => {
    const layout = createDefaultHudLayout();
    expect(layout.steering).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(layout.pedals).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(layout.clutch).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(layout.gears).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(layout.glances).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(layout.stalks).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
  });

  it('clamps scale, opacity and offsets to their documented bounds', () => {
    const base = createDefaultHudLayout();
    const high = updateClusterLayout(base, 'steering', {
      offsetX: 9999,
      offsetY: -9999,
      scale: 99,
      opacity: 99,
    });
    expect(high.steering.offsetX).toBe(280);
    expect(high.steering.offsetY).toBe(-280);
    expect(high.steering.scale).toBe(1.4);
    expect(high.steering.opacity).toBe(1.0);

    const low = updateClusterLayout(base, 'pedals', {
      offsetX: -9999,
      offsetY: 9999,
      scale: 0.01,
      opacity: 0.01,
    });
    expect(low.pedals.offsetX).toBe(-280);
    expect(low.pedals.offsetY).toBe(280);
    expect(low.pedals.scale).toBe(0.7);
    expect(low.pedals.opacity).toBe(0.35);
  });

  it('round-trips layout through mock Storage', () => {
    const storage = new MockStorage();
    let layout: HudLayout = createDefaultHudLayout();
    layout = updateClusterLayout(layout, 'clutch', {
      offsetX: 42,
      offsetY: -18,
      scale: 1.25,
      opacity: 0.62,
    });
    saveHudLayout(layout, storage);
    expect(storage.getItem(HUD_LAYOUT_STORAGE_KEY)).toContain('"offsetX":42');
    const loaded = loadHudLayout(storage);
    expect(loaded.clutch).toEqual({
      offsetX: 42,
      offsetY: -18,
      scale: 1.25,
      opacity: 0.62,
    });
    expect(loaded.steering).toEqual(createDefaultHudLayout().steering);
  });

  it('recovers from corrupted JSON and missing storage', () => {
    const storage = new MockStorage();
    storage.setItem(HUD_LAYOUT_STORAGE_KEY, '{not-json!!!');
    expect(loadHudLayout(storage)).toEqual(createDefaultHudLayout());

    storage.setItem(HUD_LAYOUT_STORAGE_KEY, '["array", "instead"]');
    expect(loadHudLayout(storage)).toEqual(createDefaultHudLayout());

    expect(loadHudLayout()).toEqual(createDefaultHudLayout());
    expect(() => saveHudLayout(createDefaultHudLayout())).not.toThrow();
    expect(() => {
      saveHudLayout(createDefaultHudLayout(), {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
        removeItem: () => {
          throw new Error('denied');
        },
      });
    }).not.toThrow();
  });

  it('resets to defaults and persists the reset', () => {
    const storage = new MockStorage();
    let layout: HudLayout = createDefaultHudLayout();
    layout = updateClusterLayout(layout, 'gears', { offsetX: 100, scale: 1.3 });
    saveHudLayout(layout, storage);
    const reset = resetHudLayout(storage);
    expect(reset.gears).toEqual({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
    expect(loadHudLayout(storage).gears.offsetX).toBe(0);
    expect(resetHudLayout()).toEqual(createDefaultHudLayout());
  });
});

describe('DRV-007: computeAckermannTrajectoryPoints', () => {
  it('produces a straight line when steerAngleRad is zero', () => {
    const { left, right } = computeAckermannTrajectoryPoints({
      wheelbaseM: 2.7,
      trackWidthM: 1.54,
      steerAngleRad: 0,
      reverse: false,
      lengthM: 8,
      steps: 32,
    });
    expect(left).toHaveLength(32);
    expect(right).toHaveLength(32);
    expect(left[0]?.x).toBeCloseTo(-0.77, 8);
    expect(right[0]?.x).toBeCloseTo(0.77, 8);
    for (const p of left) {
      expect(p.x).toBeCloseTo(-0.77, 8);
      expect(p.z).toBeLessThanOrEqual(0);
    }
    for (const p of right) {
      expect(p.x).toBeCloseTo(0.77, 8);
      expect(p.z).toBeLessThanOrEqual(0);
    }
    // Forward travel is strictly toward -Z.
    expect(left[left.length - 1]?.z).toBeCloseTo(-8, 6);
    expect(right[right.length - 1]?.z).toBeCloseTo(-8, 6);
  });

  it('curves rightward on positive steer in forward gear', () => {
    const { left, right } = computeAckermannTrajectoryPoints({
      wheelbaseM: 2.7,
      trackWidthM: 1.54,
      steerAngleRad: 0.35,
      reverse: false,
      lengthM: 8,
      steps: 32,
    });
    const firstRight = right[0]?.x ?? 0;
    const lastRight = right[right.length - 1]?.x ?? 0;
    const firstLeft = left[0]?.x ?? 0;
    const lastLeft = left[left.length - 1]?.x ?? 0;
    // Both tires shift toward +X (right) relative to their start positions.
    expect(lastRight).toBeGreaterThan(firstRight + 0.5);
    expect(lastLeft).toBeGreaterThan(firstLeft + 0.5);
    // Still traveling forward (-Z).
    expect(right[right.length - 1]?.z).toBeLessThan(0);
  });

  it('curves rearward from -Z to +Z when reverse is true', () => {
    const straightReverse = computeAckermannTrajectoryPoints({
      wheelbaseM: 2.7,
      trackWidthM: 1.54,
      steerAngleRad: 0,
      reverse: true,
      lengthM: 6,
      steps: 16,
    });
    expect(straightReverse.left[0]?.z).toBe(0);
    expect(straightReverse.left[straightReverse.left.length - 1]?.z).toBeCloseTo(6, 6);
    expect(straightReverse.right[straightReverse.right.length - 1]?.z).toBeCloseTo(6, 6);

    const curvedReverse = computeAckermannTrajectoryPoints({
      wheelbaseM: 2.7,
      trackWidthM: 1.54,
      steerAngleRad: 0.4,
      reverse: true,
      lengthM: 8,
      steps: 32,
    });
    for (const p of [...curvedReverse.left, ...curvedReverse.right]) {
      expect(p.z).toBeGreaterThanOrEqual(-1e-9);
    }
    expect(curvedReverse.left[curvedReverse.left.length - 1]?.z).toBeGreaterThan(1);
  });

  it('always returns valid finite coordinates', () => {
    const cases = [
      { wheelbaseM: 2.57, trackWidthM: 1.47, steerAngleRad: 0.62, reverse: false },
      { wheelbaseM: 2.57, trackWidthM: 1.47, steerAngleRad: -0.62, reverse: true },
      { wheelbaseM: 2.53, trackWidthM: 1.48, steerAngleRad: 0, reverse: false },
    ] as const;
    for (const params of cases) {
      const { left, right } = computeAckermannTrajectoryPoints({
        ...params,
        lengthM: 10,
        steps: 40,
      });
      for (const p of [...left, ...right]) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.z)).toBe(true);
      }
    }
  });
});

describe('DRV-007: Setup popover pointer-events regression guard', () => {
  it('explicitly restores pointer-events: auto on .sim-setup-popover under pointer-events: none .sim-topbar', () => {
    const cssPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css');
    const css = readFileSync(cssPath, 'utf8');
    const match = css.match(/\.sim-setup-popover\s*\{([^}]+)\}/);
    expect(match).not.toBeNull();
    expect(match?.[1]).toMatch(/pointer-events:\s*auto/);
  });
});
