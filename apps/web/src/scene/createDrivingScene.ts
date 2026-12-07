import {
  PHASE1_VEHICLE_SPECS,
  type CameraMode,
  type CompactTelemetrySnapshot,
  type ExamMode,
  type GearPosition,
  type GlanceDirection,
  type GlanceObservationEvent,
  type TurnSignalState,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import {
  CockpitCameraController,
  MirrorRenderRig,
  PART_B_YARD_SPEC,
  RENDER_LAYER_DECOR,
  RENDER_LAYER_MAIN,
  RENDER_LAYER_MIRROR,
  buildPartBYardScene,
  buildVehicleRig,
  detectGpuTier,
  type MirrorSchedulerStatus,
  type VehicleRigHandle,
} from '@hk-drive/world-hk';
import * as THREE from 'three';
import { areGuidedOverlaysAllowed } from '../hud/hudLayoutStore.js';
import { createGuidedOverlayRig, type GuidedOverlayRigHandle } from './guidedOverlays.js';

export interface SceneFrameMetrics {
  readonly fps: number;
  readonly avgFrameMs: number;
  readonly mirrorStatus: MirrorSchedulerStatus;
  readonly cameraMode: CameraMode;
  readonly glanceYawDeg: number;
  readonly guidedOverlaysActive: boolean;
}

export interface DrivingSceneTelemetryUpdate {
  readonly snapshot: CompactTelemetrySnapshot;
  readonly gear: GearPosition;
  readonly frontWheelSteerRad: readonly [number, number];
  readonly wheelSpinRad: number;
  readonly brakeActive: boolean;
  readonly signal: TurnSignalState;
}

export interface DrivingSceneHandle {
  updateTelemetry(update: DrivingSceneTelemetryUpdate): void;
  setVehicleSpec(specId: VehicleArchetypeId): void;
  setExamMode(mode: ExamMode): CameraMode;
  requestCameraMode(mode: CameraMode): CameraMode;
  setGlance(direction: GlanceDirection): void;
  getVerifiedGlances(): readonly GlanceObservationEvent[];
  setGuidedOverlaysEnabled(enabled: boolean): boolean;
  isGuidedOverlaysEnabled(): boolean;
  dispose(): void;
}

/**
 * Full M0 Part B 3D Driving Scene combining:
 * - Procedural stylized HK Part B Yard (DRV-003)
 * - Stylized RHD vehicle shells & cockpit interiors (DRV-003 / DRV-005)
 * - Budgeted 3-mirror WebGLRenderTarget rig with strict layer culling & thermal throttle (DRV-005)
 * - Smooth 120° blind-spot glance camera & Mock Exam camera lock (DRV-005)
 */
export function createDrivingScene(
  container: HTMLElement,
  initialVehicleId: VehicleArchetypeId,
  options?: {
    readonly initialExamMode?: ExamMode;
    readonly onFrameMetrics?: (metrics: SceneFrameMetrics) => void;
    readonly onGlanceEvent?: (event: GlanceObservationEvent) => void;
  },
): DrivingSceneHandle {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x93c5fd); // Crisp HK daytime sky
  scene.fog = new THREE.Fog(0xbfd9f2, 55, 195);

  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);
  const camera = new THREE.PerspectiveCamera(60, width / height, 0.08, 260);
  camera.layers.enable(RENDER_LAYER_MAIN);
  camera.layers.enable(RENDER_LAYER_MIRROR);
  camera.layers.enable(RENDER_LAYER_DECOR);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });

  // Detect GPU tier using renderer info when available
  const gl = renderer.getContext();
  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererString = debugExt
    ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) ?? '')
    : '';
  const gpuTier = detectGpuTier({ rendererString });

  const yardHandle = buildPartBYardScene(PART_B_YARD_SPEC);
  scene.add(yardHandle.root);

  let vehicleRig: VehicleRigHandle = buildVehicleRig(initialVehicleId);
  scene.add(vehicleRig.root);

  let guidedOverlayRig: GuidedOverlayRigHandle = createGuidedOverlayRig(
    PHASE1_VEHICLE_SPECS[initialVehicleId],
  );
  scene.add(guidedOverlayRig.group);

  const mirrorRig = new MirrorRenderRig(gpuTier, vehicleRig);

  // Enforce hard DPR cap per ARCHITECTURE.md §3
  let appliedMaxDpr = mirrorRig.profile.maxDpr;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, appliedMaxDpr));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = mirrorRig.profile.enableShadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Bright HK daytime lighting (baked-feel hemisphere + single directional cascade on high tier)
  const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.95);
  hemiLight.layers.enable(RENDER_LAYER_MIRROR);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.35);
  sunLight.position.set(28, 46, 22);
  sunLight.layers.enable(RENDER_LAYER_MIRROR);
  if (mirrorRig.profile.enableShadows) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 140;
    sunLight.shadow.camera.left = -58;
    sunLight.shadow.camera.right = 58;
    sunLight.shadow.camera.top = 58;
    sunLight.shadow.camera.bottom = -58;
  }
  scene.add(sunLight);

  const cameraController = new CockpitCameraController({
    examMode: options?.initialExamMode ?? 'guided',
    cameraMode: 'cockpit',
    ...(options?.onGlanceEvent ? { onGlanceEvent: options.onGlanceEvent } : {}),
  });

  // Track latest visual state
  let latestUpdate: DrivingSceneTelemetryUpdate | null = null;
  let guidedOverlaysActive = false;
  let rafId = 0;
  const bootMs = performance.now();
  let lastFrameMs = bootMs;
  let statsAccumMs = 0;
  let statsFrames = 0;

  const syncInteriorVisibility = () => {
    vehicleRig.setInteriorMode(cameraController.getState().cameraMode === 'cockpit');
  };
  syncInteriorVisibility();

  const animate = (nowMs: number) => {
    rafId = requestAnimationFrame(animate);
    const dtMs = Math.max(nowMs - lastFrameMs, 0.5);
    const dtSec = Math.min(dtMs / 1000, 0.1);
    lastFrameMs = nowMs;

    if (latestUpdate) {
      const { snapshot, gear, frontWheelSteerRad, wheelSpinRad, brakeActive, signal } =
        latestUpdate;
      vehicleRig.root.position.set(
        snapshot.pose.position.x,
        snapshot.pose.position.y,
        snapshot.pose.position.z,
      );
      vehicleRig.root.quaternion.set(
        snapshot.pose.rotation.x,
        snapshot.pose.rotation.y,
        snapshot.pose.rotation.z,
        snapshot.pose.rotation.w,
      );
      vehicleRig.updateVisuals({
        frontWheelSteerRad,
        wheelSpinRad,
        steerAngleRad: snapshot.steerAngleRad,
        brakeActive,
        reverseActive: gear === 'R',
        handbrakeEngaged: snapshot.handbrakeEngaged,
        signal,
        elapsedSec: (nowMs - bootMs) / 1000,
      });
      if (guidedOverlaysActive) {
        guidedOverlayRig.syncToVehicle(
          vehicleRig.root.position,
          vehicleRig.root.quaternion,
        );
        guidedOverlayRig.updateTrajectory(snapshot.steerAngleRad, gear === 'R');
      }
    }

    cameraController.stepGlance(dtSec, nowMs);
    const camState = cameraController.getState();
    const inCockpit = camState.cameraMode === 'cockpit';

    // Update budgeted 3-mirror RenderTargets (strict mirror culling layer + adaptive cadence)
    mirrorRig.update(renderer, scene, nowMs, dtMs, inCockpit);

    // Apply dynamic DPR step-down if thermal throttle triggered
    const recDpr = mirrorRig.scheduler.getRecommendedMaxDpr();
    if (recDpr !== appliedMaxDpr) {
      appliedMaxDpr = recDpr;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, appliedMaxDpr));
    }

    cameraController.applyToCamera(camera, vehicleRig.root, vehicleRig.spec);
    renderer.render(scene, camera);

    statsAccumMs += dtMs;
    statsFrames += 1;
    if (statsAccumMs >= 250) {
      const avgFrameMs = statsAccumMs / statsFrames;
      const fps = 1000 / avgFrameMs;
      options?.onFrameMetrics?.({
        fps,
        avgFrameMs,
        mirrorStatus: mirrorRig.scheduler.getStatus(),
        cameraMode: camState.cameraMode,
        glanceYawDeg: camState.currentGlanceYawDeg,
        guidedOverlaysActive,
      });
      statsAccumMs = 0;
      statsFrames = 0;
    }
  };
  rafId = requestAnimationFrame(animate);

  const handleResize = () => {
    const nextW = Math.max(container.clientWidth, 1);
    const nextH = Math.max(container.clientHeight, 1);
    camera.aspect = nextW / nextH;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, appliedMaxDpr));
    renderer.setSize(nextW, nextH);
  };
  window.addEventListener('resize', handleResize);

  return {
    updateTelemetry(update: DrivingSceneTelemetryUpdate) {
      latestUpdate = update;
    },
    setVehicleSpec(specId: VehicleArchetypeId) {
      const prevPos = vehicleRig.root.position.clone();
      const prevQuat = vehicleRig.root.quaternion.clone();
      scene.remove(vehicleRig.root);
      vehicleRig.dispose();
      vehicleRig = buildVehicleRig(specId);
      vehicleRig.root.position.copy(prevPos);
      vehicleRig.root.quaternion.copy(prevQuat);
      scene.add(vehicleRig.root);
      mirrorRig.rebindVehicle(vehicleRig);
      guidedOverlayRig.setVehicleSpec(vehicleRig.spec);
      syncInteriorVisibility();
    },
    setExamMode(mode: ExamMode): CameraMode {
      const nextMode = cameraController.setExamMode(mode);
      if (!areGuidedOverlaysAllowed(mode)) {
        guidedOverlaysActive = false;
        guidedOverlayRig.setEnabled(false);
      }
      syncInteriorVisibility();
      return nextMode;
    },
    requestCameraMode(mode: CameraMode): CameraMode {
      const nextMode = cameraController.requestCameraMode(mode);
      syncInteriorVisibility();
      return nextMode;
    },
    setGlance(direction: GlanceDirection) {
      cameraController.setGlance(direction, performance.now());
    },
    getVerifiedGlances() {
      return cameraController.getVerifiedGlances();
    },
    setGuidedOverlaysEnabled(enabled: boolean): boolean {
      const examMode = cameraController.getState().examMode;
      if (enabled && !areGuidedOverlaysAllowed(examMode)) {
        guidedOverlaysActive = false;
        guidedOverlayRig.setEnabled(false);
        return false;
      }
      guidedOverlaysActive = enabled;
      guidedOverlayRig.setEnabled(enabled);
      return guidedOverlaysActive;
    },
    isGuidedOverlaysEnabled(): boolean {
      return guidedOverlaysActive;
    },
    dispose() {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      mirrorRig.dispose();
      guidedOverlayRig.dispose();
      vehicleRig.dispose();
      yardHandle.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
