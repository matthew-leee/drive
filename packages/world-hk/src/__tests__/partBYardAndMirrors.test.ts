import {
  PHASE1_VEHICLE_SPECS,
  type CameraMode,
  type ExamMode,
  type GlanceObservationEvent,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import { describe, expect, it } from 'vitest';
import {
  BLIND_SPOT_GLANCE_DEG,
  CockpitCameraController,
  GPU_TIER_PROFILES,
  MirrorCadenceScheduler,
  PART_B_MAP_ZONES,
  PART_B_SPAWN_PRESETS,
  PART_B_YARD_SPEC,
  RENDER_LAYER_MIRROR,
  buildPartBYardScene,
  buildVehicleRig,
  computeDirectionalGradeRatio,
  detectGpuTier,
  getVehicleObb2D,
  isCameraModeAllowed,
  obbContainsObb,
  obbIntersectsObb,
  resolveAllowedCameraMode,
  samplePartBYardSurface,
  type PartBSpawnPresetId,
} from '../index.js';

describe('DRV-003: Part B Yard Spec, Declarative MapZones & OBB Geometry', () => {
  it('exports all required Part B MapZones including exact 1.0m LGV rear box and 15% slope', () => {
    const byType = (type: string) => PART_B_MAP_ZONES.filter((z) => z.type === type);

    expect(byType('s_bay').length).toBe(1);
    expect(byType('l_bay').length).toBe(1);
    expect(byType('lgv_rear_box').length).toBe(1);
    expect(byType('three_point_lane').length).toBe(1);
    expect(byType('slope_zone').length).toBe(1);
    expect(byType('stop_line').length).toBe(1);
    expect(byType('kerb').length).toBeGreaterThanOrEqual(5);
    expect(byType('railing').length).toBeGreaterThanOrEqual(2);

    // LGV yellow rear stopping zone is exact 1.0 m deep (halfExtents.z = 0.5) inside the rear of L-bay
    const lBay = byType('l_bay')[0]!;
    const lgvBox = byType('lgv_rear_box')[0]!;
    expect(lgvBox.obb.halfExtents.z * 2).toBeCloseTo(1.0, 5);
    expect(obbContainsObb(lBay.obb, lgvBox.obb, 1e-4)).toBe(true);

    // Slope zone reports exact 15% grade ratio
    const slopeZone = byType('slope_zone')[0]!;
    expect(slopeZone.slopeGradeRatio).toBeCloseTo(0.15, 5);
  });

  it('samples C1-continuous 15% slope ramp elevation and closes smoothly back to y=0', () => {
    // Flat yard away from ramp
    const flat = samplePartBYardSurface(0, 0);
    expect(flat.elevationY).toBe(0);
    expect(flat.gradeForwardMinusZ).toBe(0);
    expect(flat.onRamp).toBe(false);

    // Constant 15% uphill segment z in [10, 30]
    const s25 = samplePartBYardSurface(30, 25);
    const s15 = samplePartBYardSurface(30, 15);
    expect(s25.inSlopeZone).toBe(true);
    expect(s15.inSlopeZone).toBe(true);
    expect(s25.gradeForwardMinusZ).toBeCloseTo(0.15, 5);
    expect(s15.gradeForwardMinusZ).toBeCloseTo(0.15, 5);
    expect(s15.elevationY - s25.elevationY).toBeCloseTo(1.5, 5); // 10m * 0.15 = 1.5m

    // Directional grade projection: +0.15 facing -Z (yaw=0), -0.15 facing +Z (yaw=PI)
    expect(computeDirectionalGradeRatio(s25, 0)).toBeCloseTo(0.15, 5);
    expect(computeDirectionalGradeRatio(s25, Math.PI)).toBeCloseTo(-0.15, 5);

    // Crest platform flat at 3.60m, return ramp closes cleanly back to 0.00m at z=-42
    expect(samplePartBYardSurface(30, 0).elevationY).toBeCloseTo(3.6, 5);
    expect(samplePartBYardSurface(30, 0).gradeForwardMinusZ).toBeCloseTo(0, 5);
    expect(samplePartBYardSurface(30, -42).elevationY).toBeCloseTo(0, 5);
    expect(samplePartBYardSurface(30, -42).gradeForwardMinusZ).toBeCloseTo(0, 5);
  });

  it('provides valid Part B spawn presets with slope_start positioned on the 15% ramp', () => {
    const presetIds: PartBSpawnPresetId[] = [
      'free_yard',
      's_park',
      'l_park',
      'three_point',
      'slope_start',
    ];
    for (const id of presetIds) {
      const p = PART_B_SPAWN_PRESETS[id];
      const surf = samplePartBYardSurface(p.spawn.position.x, p.spawn.position.z);
      expect(p.spawn.position.y).toBeCloseTo(surf.elevationY, 4);
    }

    const slopeSpawn = PART_B_SPAWN_PRESETS.slope_start;
    expect(slopeSpawn.recommendedHandbrake).toBe(true);
    const slopeSurf = samplePartBYardSurface(
      slopeSpawn.spawn.position.x,
      slopeSpawn.spawn.position.z,
    );
    expect(slopeSurf.inSlopeZone).toBe(true);
    expect(computeDirectionalGradeRatio(slopeSurf, slopeSpawn.spawn.yawRad)).toBeCloseTo(0.15, 5);
  });

  it('evaluates OBB containment & kerb collision analytically without physics contact jitter', () => {
    const lBay = PART_B_MAP_ZONES.find((z) => z.id === 'part_b_l_bay')!;
    const rearKerb = PART_B_MAP_ZONES.find((z) => z.id === 'part_b_l_bay_kerb_back')!;
    const hatchSpec = PHASE1_VEHICLE_SPECS.hatchback_1a;

    // Cleanly parked inside L-bay
    const cleanObb = getVehicleObb2D({ x: 4.0, z: -28.0 }, 0, hatchSpec);
    expect(obbContainsObb(lBay.obb, cleanObb)).toBe(true);
    expect(obbIntersectsObb(cleanObb, rearKerb.obb)).toBe(false);

    // Reversed too far back -> clips rear kerb
    const clippedObb = getVehicleObb2D({ x: 4.0, z: -29.3 }, 0, hatchSpec);
    expect(obbIntersectsObb(clippedObb, rearKerb.obb)).toBe(true);
  });
});

describe('DRV-003: Procedural Stylized 3D Yard & Vehicle Shells Budget', () => {
  it('stays well under 50k triangles and 75 draw calls using InstancedMesh and strict mirror layers', () => {
    const yard = buildPartBYardScene(PART_B_YARD_SPEC);
    try {
      const stats = yard.getBudgetStats();
      expect(stats.triangleCount).toBeGreaterThan(200);
      expect(stats.triangleCount).toBeLessThan(50_000);
      expect(stats.drawCallEstimate).toBeLessThan(75);
      expect(stats.instancedMeshCount).toBeGreaterThanOrEqual(8);

      // Verify strict mirror culling layer: decor props must NOT be on RENDER_LAYER_MIRROR
      const decorTowers = yard.root.getObjectByName('decor_hk_towers_a');
      const decorLamps = yard.root.getObjectByName('decor_lampposts');
      const cones = yard.root.getObjectByName('yard_cones_body');
      const yellowMarkings = yard.root.getObjectByName('yard_yellow_markings');
      const railings = yard.root.getObjectByName('yard_railings_bars');

      expect(decorTowers?.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(false);
      expect(decorLamps?.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(false);
      expect(cones?.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(true);
      expect(yellowMarkings?.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(true);
      expect(railings?.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(true);
    } finally {
      yard.dispose();
    }
  });

  it('builds all 6 Phase 1 vehicle shells with RHD cockpit, 3 mirrors, and cab-over van sightlines', () => {
    const ids: VehicleArchetypeId[] = [
      'hatchback_1a',
      'sedan_1a',
      'sedan_1',
      'suv_1a',
      'van_2',
      'van_2a',
    ];

    for (const id of ids) {
      const rig = buildVehicleRig(id);
      try {
        expect(rig.spec.id).toBe(id);
        // Physical mirrors present for rearview + left wing + right wing
        expect(rig.mirrors.rearview.screenMesh).toBeDefined();
        expect(rig.mirrors.leftWing.screenMesh).toBeDefined();
        expect(rig.mirrors.rightWing.screenMesh).toBeDefined();

        // Cockpit interior must not pollute mirror layer
        expect(rig.cockpitGroup.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(false);
        // Exterior body must be mirror-visible
        expect(rig.exteriorGroup.layers.isEnabled(RENDER_LAYER_MIRROR)).toBe(true);

        // Steering wheel responds to steer input
        rig.updateVisuals({
          frontWheelSteerRad: [0.3, 0.35],
          wheelSpinRad: 2.5,
          steerAngleRad: 0.32,
          brakeActive: true,
          reverseActive: false,
          handbrakeEngaged: true,
          signal: 'left',
          elapsedSec: 0.1,
        });
        expect(rig.steeringWheelPivot.rotation.z).toBeLessThan(-2.0);
      } finally {
        rig.dispose();
      }
    }

    // Cab-over van has higher & further-forward driver eye point than sedan
    expect(PHASE1_VEHICLE_SPECS.van_2.driverEyeOffsetLocal.y).toBeGreaterThan(
      PHASE1_VEHICLE_SPECS.sedan_1.driverEyeOffsetLocal.y + 0.35,
    );
    expect(PHASE1_VEHICLE_SPECS.van_2.driverEyeOffsetLocal.z).toBeLessThan(
      PHASE1_VEHICLE_SPECS.sedan_1.driverEyeOffsetLocal.z - 0.9,
    );
  });
});

describe('DRV-005: GPU-Tier Mirror Scheduler, Thermal Throttle, Camera Lock & 120° Glance', () => {
  it('enforces GPU-tier resolution & DPR caps and throttles cleanly when p95 > 20ms', () => {
    expect(GPU_TIER_PROFILES.low).toMatchObject({ mirrorWidth: 192, mirrorHeight: 96, maxDpr: 1.5 });
    expect(GPU_TIER_PROFILES.mid).toMatchObject({ mirrorWidth: 256, mirrorHeight: 128, maxDpr: 1.5 });
    expect(GPU_TIER_PROFILES.high).toMatchObject({ mirrorWidth: 512, mirrorHeight: 256, maxDpr: 2.0 });

    expect(detectGpuTier({ isMobileUa: true, hardwareConcurrency: 4 })).toBe('low');
    expect(detectGpuTier({ isMobileUa: true, hardwareConcurrency: 8 })).toBe('mid');
    expect(detectGpuTier({ isMobileUa: false, hardwareConcurrency: 8 })).toBe('high');

    // High tier updates all 3 mirrors at 30 Hz
    const highSched = new MirrorCadenceScheduler('high', 30);
    expect(highSched.selectMirrorsToUpdate(100, 16.0)).toEqual(['rearview', 'leftWing', 'rightWing']);
    expect(highSched.selectMirrorsToUpdate(116, 16.0)).toEqual([]); // < 33ms since last update
    expect(highSched.selectMirrorsToUpdate(134, 16.0)).toEqual(['rearview', 'leftWing', 'rightWing']);

    // Sustained >20ms frames trigger thermal throttle -> drops high tier to staggered + DPR 1.5
    let now = 200;
    for (let i = 0; i < 25; i += 1) {
      now += 24;
      highSched.selectMirrorsToUpdate(now, 24.0);
    }
    expect(highSched.getStatus().thermalThrottled).toBe(true);
    expect(highSched.getActiveCadence()).toBe('staggered');
    expect(highSched.getRecommendedMaxDpr()).toBe(1.5);
    expect(highSched.selectMirrorsToUpdate(now + 24, 24.0).length).toBe(1);

    // Mid tier staggers 1 mirror/frame in round-robin order and drops to every-other-frame under throttle
    const midSched = new MirrorCadenceScheduler('mid', 20);
    expect(midSched.selectMirrorsToUpdate(16, 16)).toEqual(['rearview']);
    expect(midSched.selectMirrorsToUpdate(32, 16)).toEqual(['leftWing']);
    expect(midSched.selectMirrorsToUpdate(48, 16)).toEqual(['rightWing']);

    for (let i = 0; i < 20; i += 1) {
      midSched.selectMirrorsToUpdate(100 + i * 25, 25);
    }
    expect(midSched.getStatus().thermalThrottled).toBe(true);
    expect(midSched.getActiveCadence()).toBe('throttled_staggered');
    expect(midSched.getRecommendedMaxDpr()).toBe(1.0);
  });

  it('strictly locks Top-Down and Chase cameras off in all Mock Exam modes', () => {
    const mockModes: ExamMode[] = ['mock_part_b', 'mock_part_c', 'mock_combined'];
    const practiceModes: ExamMode[] = ['guided', 'micro_drill', 'free_drive'];
    const externalCams: CameraMode[] = ['chase', 'topDown'];

    for (const mode of mockModes) {
      expect(isCameraModeAllowed('cockpit', mode)).toBe(true);
      for (const cam of externalCams) {
        expect(isCameraModeAllowed(cam, mode)).toBe(false);
        expect(resolveAllowedCameraMode(cam, mode)).toBe('cockpit');
      }
    }

    for (const mode of practiceModes) {
      for (const cam of externalCams) {
        expect(isCameraModeAllowed(cam, mode)).toBe(true);
        expect(resolveAllowedCameraMode(cam, mode)).toBe(cam);
      }
    }

    // Switching from Guided/Top-Down into Mock Exam forces cockpit immediately
    const ctrl = new CockpitCameraController({ examMode: 'guided', cameraMode: 'topDown' });
    expect(ctrl.getState().cameraMode).toBe('topDown');
    expect(ctrl.setExamMode('mock_part_b')).toBe('cockpit');
    expect(ctrl.requestCameraMode('chase')).toBe('cockpit');
  });

  it('smoothly interpolates 120° blind-spot glances and emits verified glance observation events', () => {
    const events: GlanceObservationEvent[] = [];
    const ctrl = new CockpitCameraController({
      examMode: 'mock_part_b',
      onGlanceEvent: (evt) => events.push(evt),
    });

    // Brief 60 ms tap -> NOT verified
    let t = 0;
    ctrl.setGlance('left', t);
    for (let i = 0; i < 4; i += 1) {
      t += 16;
      ctrl.stepGlance(0.016, t);
    }
    ctrl.setGlance('center', t);
    expect(events.length).toBe(1);
    expect(events[0]?.verified).toBe(false);

    // Proper 450 ms right blind-spot shoulder check -> approaches -120° and verifies cleanly!
    ctrl.setGlance('right', t);
    for (let i = 0; i < 30; i += 1) {
      t += 16;
      ctrl.stepGlance(0.016, t);
    }
    expect(ctrl.getState().currentGlanceYawDeg).toBeLessThan(-(BLIND_SPOT_GLANCE_DEG - 5));
    expect(ctrl.hasRecentVerifiedGlance('right', t)).toBe(true);

    ctrl.setGlance('center', t);
    expect(events.length).toBe(2);
    expect(events[1]?.direction).toBe('right');
    expect(events[1]?.verified).toBe(true);
    expect(events[1]?.peakYawDeg).toBeGreaterThan(110);
    expect(ctrl.getVerifiedGlances().length).toBe(1);
  });

  it('supports continuous drag-to-look yaw (real 3D left mirror ~64° -> backseat window ~120°) and verifies shoulder checks', () => {
    const events: GlanceObservationEvent[] = [];
    const ctrl = new CockpitCameraController({
      examMode: 'mock_part_b',
      onGlanceEvent: (evt) => events.push(evt),
    });

    // 1. Drag smoothly to real 3D left wing mirror (~64°) and hold without snapping to 120°
    let t = 0;
    ctrl.setTargetYawDeg(64, t);
    for (let i = 0; i < 30; i += 1) {
      t += 16;
      ctrl.stepGlance(0.016, t);
    }
    expect(ctrl.getState().currentGlanceYawDeg).toBeGreaterThan(60);
    expect(ctrl.getState().currentGlanceYawDeg).toBeLessThan(66);
    expect(ctrl.hasRecentVerifiedGlance('left', t)).toBe(false); // Mirror look alone is not a 95°+ shoulder check

    // 2. Drag further left to 120° backseat window and hold >= 180ms -> verified blind-spot check!
    ctrl.setTargetYawDeg(120, t);
    for (let i = 0; i < 30; i += 1) {
      t += 16;
      ctrl.stepGlance(0.016, t);
    }
    expect(ctrl.getState().currentGlanceYawDeg).toBeGreaterThan(115);
    expect(ctrl.hasRecentVerifiedGlance('left', t)).toBe(true);

    // 3. Quick swipe right -> returns to 0° and finalizes verified glance event
    ctrl.setTargetYawDeg(0, t);
    for (let i = 0; i < 30; i += 1) {
      t += 16;
      ctrl.stepGlance(0.016, t);
    }
    expect(Math.abs(ctrl.getState().currentGlanceYawDeg)).toBeLessThan(2);
    expect(events.some((e) => e.direction === 'left' && e.verified)).toBe(true);
  });
});
