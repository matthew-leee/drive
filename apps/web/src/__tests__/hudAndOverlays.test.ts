import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isDebugModeEnabled } from '../hud/debugMode.js';
import { computeGuidedStepCoach, getNextPartBStation } from '../hud/guidedCoach.js';
import {
  HEAD_DRAG_DEG_PER_PX,
  HEAD_MAX_YAW_DEG,
  HeadDragController,
} from '../hud/headDragController.js';
import {
  detectDefaultTouchHud,
  resolveTouchHudVisible,
  shouldShowPortraitGuard,
} from '../hud/viewportPolicy.js';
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

describe('DRV-045: Setup modal & Portrait Guard pointer-events regression guard', () => {
  it('explicitly enables pointer-events: auto on .sim-setup-modal and .sim-portrait-guard', () => {
    const cssPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css');
    const css = readFileSync(cssPath, 'utf8');
    const setupMatch = css.match(/\.sim-setup-modal\s*\{([^}]+)\}/);
    expect(setupMatch).not.toBeNull();
    expect(setupMatch?.[1]).toMatch(/pointer-events:\s*auto/);

    const guardMatch = css.match(/\.sim-portrait-guard\s*\{([^}]+)\}/);
    expect(guardMatch).not.toBeNull();
    expect(guardMatch?.[1]).toMatch(/pointer-events:\s*auto/);
  });
});

describe('DRV-045: Portrait-to-Landscape Orientation Guard policy', () => {
  it('triggers strictly on narrow portrait viewports (width < 520 && height > width) unless dismissed', () => {
    expect(shouldShowPortraitGuard(390, 844, false)).toBe(true);
    expect(shouldShowPortraitGuard(414, 896, false)).toBe(true);
    expect(shouldShowPortraitGuard(390, 844, true)).toBe(false);
    expect(shouldShowPortraitGuard(844, 390, false)).toBe(false);
    expect(shouldShowPortraitGuard(1280, 720, false)).toBe(false);
    expect(shouldShowPortraitGuard(1368, 912, false)).toBe(false);
    expect(shouldShowPortraitGuard(768, 1024, false)).toBe(false);
  });
});

describe('DRV-046: Adaptive Desktop vs. Sculpted Touch HUD policy', () => {
  it('auto-hides touch controls on fine-pointer desktop and shows them on coarse touch or mobile viewports', () => {
    expect(
      detectDefaultTouchHud({ width: 1280, height: 720, coarsePointer: false, maxTouchPoints: 0 }),
    ).toBe(false);
    expect(
      detectDefaultTouchHud({ width: 1368, height: 912, coarsePointer: false, maxTouchPoints: 0 }),
    ).toBe(false);
    expect(
      detectDefaultTouchHud({ width: 844, height: 390, coarsePointer: false, maxTouchPoints: 0 }),
    ).toBe(true);
    expect(
      detectDefaultTouchHud({ width: 390, height: 844, coarsePointer: true, maxTouchPoints: 5 }),
    ).toBe(true);
    expect(
      detectDefaultTouchHud({ width: 1280, height: 720, coarsePointer: true, maxTouchPoints: 5 }),
    ).toBe(true);
  });

  it('respects explicit user Show/Hide override over Auto detection', () => {
    const desktop = { width: 1280, height: 720, coarsePointer: false, maxTouchPoints: 0 };
    const mobile = { width: 844, height: 390, coarsePointer: true, maxTouchPoints: 5 };
    expect(resolveTouchHudVisible('auto', desktop)).toBe(false);
    expect(resolveTouchHudVisible('show', desktop)).toBe(true);
    expect(resolveTouchHudVisible('auto', mobile)).toBe(true);
    expect(resolveTouchHudVisible('hide', mobile)).toBe(false);
  });
});

describe('DRV-047: Guided Step Coach & Part B Next Station progression', () => {
  it('strictly hides Guided Step Coach in all Mock Exam modes', () => {
    for (const mode of ['mock_part_b', 'mock_part_c', 'mock_combined'] as const) {
      expect(
        computeGuidedStepCoach({
          examMode: mode,
          spawnId: 's_park',
          isManual: false,
          handbrake: true,
          gear: 'D',
          signal: 'off',
          runStatus: 'in_progress',
        }),
      ).toBeNull();
    }
  });

  it('progresses step-by-step for S-bay parking in Guided & Micro-Drill modes', () => {
    const step1 = computeGuidedStepCoach({
      examMode: 'guided',
      spawnId: 's_park',
      isManual: false,
      handbrake: true,
      gear: 'D',
      signal: 'off',
      runStatus: 'in_progress',
    });
    expect(step1?.stepKey).toBe('parkReleaseHb');

    const step2 = computeGuidedStepCoach({
      examMode: 'guided',
      spawnId: 's_park',
      isManual: false,
      handbrake: false,
      gear: 'D',
      signal: 'off',
      runStatus: 'in_progress',
    });
    expect(step2?.stepKey).toBe('parkShiftR');

    const step3 = computeGuidedStepCoach({
      examMode: 'guided',
      spawnId: 's_park',
      isManual: false,
      handbrake: false,
      gear: 'R',
      signal: 'off',
      runStatus: 'in_progress',
    });
    expect(step3?.stepKey).toBe('parkSignalLeft');

    const step4 = computeGuidedStepCoach({
      examMode: 'micro_drill',
      spawnId: 's_park',
      isManual: false,
      handbrake: false,
      gear: 'R',
      signal: 'left',
      runStatus: 'in_progress',
    });
    expect(step4?.stepKey).toBe('parkReverseSteady');
  });

  it('provides manual vs auto 15% slope start step coaching', () => {
    const manualSlope = computeGuidedStepCoach({
      examMode: 'guided',
      spawnId: 'slope_start',
      isManual: true,
      handbrake: true,
      gear: '1',
      signal: 'off',
      runStatus: 'in_progress',
    });
    expect(manualSlope?.stepKey).toBe('slopeManualHb');

    const autoSlope = computeGuidedStepCoach({
      examMode: 'guided',
      spawnId: 'slope_start',
      isManual: false,
      handbrake: true,
      gear: 'D',
      signal: 'off',
      runStatus: 'in_progress',
    });
    expect(autoSlope?.stepKey).toBe('slopeAutoHb');
  });

  it('cycles through all 4 Part B drill stations and disables Next Station in Mock Exam modes', () => {
    expect(getNextPartBStation('free_yard', 'guided')).toBe('s_park');
    expect(getNextPartBStation('s_park', 'micro_drill')).toBe('l_park');
    expect(getNextPartBStation('l_park', 'micro_drill')).toBe('three_point');
    expect(getNextPartBStation('three_point', 'micro_drill')).toBe('slope_start');
    expect(getNextPartBStation('slope_start', 'micro_drill')).toBe('s_park');
    expect(getNextPartBStation('free_yard', 'mock_part_b')).toBeNull();
    expect(getNextPartBStation('free_yard', 'mock_combined')).toBeNull();
    expect(getNextPartBStation('free_yard', 'mock_part_c')).toBeNull();
  });
});

describe('HeadDragController: drag-to-turn head & quick swipe back to center', () => {
  it('turns head left proportionally to drag distance (left mirror -> backseat window) and holds on release', () => {
    const ctrl = new HeadDragController();
    expect(ctrl.getTargetYawDeg()).toBe(0);

    // Drag left 150px over 350ms -> ~63 deg (physical 3D left wing mirror) and holds
    ctrl.onPointerDown(1, 600, 100);
    const midYaw = ctrl.onPointerMove(1, 450, 450);
    expect(midYaw).toBeCloseTo(150 * HEAD_DRAG_DEG_PER_PX, 4);
    const rel1 = ctrl.onPointerUp(1, 450, 450);
    expect(rel1?.recentered).toBe(false);
    expect(rel1?.targetYawDeg).toBeCloseTo(63, 1);

    // Drag left another 140px -> ~122 deg (left backseat window) and holds
    ctrl.onPointerDown(1, 600, 600);
    ctrl.onPointerMove(1, 460, 950);
    const rel2 = ctrl.onPointerUp(1, 460, 950);
    expect(rel2?.recentered).toBe(false);
    expect(rel2?.targetYawDeg).toBeGreaterThan(115);
    expect(rel2?.targetYawDeg).toBeLessThanOrEqual(HEAD_MAX_YAW_DEG);

    // Quick swipe right (80px in 90ms) returns smoothly to 0° original position
    ctrl.onPointerDown(1, 400, 1100);
    ctrl.onPointerMove(1, 480, 1190);
    const rel3 = ctrl.onPointerUp(1, 480, 1190);
    expect(rel3?.recentered).toBe(true);
    expect(rel3?.targetYawDeg).toBe(0);
  });

  it('works symmetrically for right side (drag right -> negative yaw, quick swipe left -> 0°)', () => {
    const ctrl = new HeadDragController();
    // Drag right 120px slowly -> ~-50.4 deg and holds
    ctrl.onPointerDown(2, 400, 100);
    ctrl.onPointerMove(2, 520, 500);
    const rel1 = ctrl.onPointerUp(2, 520, 500);
    expect(rel1?.recentered).toBe(false);
    expect(rel1?.targetYawDeg).toBeCloseTo(-50.4, 1);

    // Slow drag back left by 30px only turns head slightly back, does NOT snap to 0
    ctrl.onPointerDown(2, 500, 600);
    ctrl.onPointerMove(2, 470, 1100);
    const relSlow = ctrl.onPointerUp(2, 470, 1100);
    expect(relSlow?.recentered).toBe(false);
    expect(relSlow?.targetYawDeg).toBeCloseTo(-37.8, 1);

    // Quick swipe left (70px in 80ms) returns straight to 0°
    ctrl.onPointerDown(2, 500, 1200);
    ctrl.onPointerMove(2, 430, 1280);
    const relQuick = ctrl.onPointerUp(2, 430, 1280);
    expect(relQuick?.recentered).toBe(true);
    expect(relQuick?.targetYawDeg).toBe(0);
  });
});

describe('DRV-044: Debug header query-param gating', () => {
  it('enables debug telemetry strictly for ?debug=1 or ?debug=true', () => {
    expect(isDebugModeEnabled('')).toBe(false);
    expect(isDebugModeEnabled('?foo=bar')).toBe(false);
    expect(isDebugModeEnabled('?debug=0')).toBe(false);
    expect(isDebugModeEnabled('?debug=1')).toBe(true);
    expect(isDebugModeEnabled('?foo=bar&debug=1')).toBe(true);
    expect(isDebugModeEnabled('?debug=true')).toBe(true);
  });
});
