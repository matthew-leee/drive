import {
  PHASE1_VEHICLE_SPECS,
  type CompactTelemetrySnapshot,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import * as THREE from 'three';

export interface BootSceneHandle {
  updateTelemetry(snapshot: CompactTelemetrySnapshot): void;
  setVehicleSpec(specId: VehicleArchetypeId): void;
  dispose(): void;
}

export function createBootScene(
  container: HTMLElement,
  initialVehicleId: VehicleArchetypeId,
  onFrameStats?: (fps: number, frameMs: number) => void,
): BootSceneHandle {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0f172a);
  scene.fog = new THREE.Fog(0x0f172a, 40, 140);

  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);
  const camera = new THREE.PerspectiveCamera(58, width / height, 0.1, 200);
  camera.position.set(5.5, 4.2, 7.5);
  camera.lookAt(0, 0.7, 0);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  // Hard DPR cap per ARCHITECTURE.md §3 (1.5 on mid-range mobile, 2.0 max on desktop; GPU tiering added in DRV-005).
  const maxDpr = 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.setSize(width, height);
  container.appendChild(renderer.domElement);

  const ambient = new THREE.AmbientLight(0xe2e8f0, 0.75);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfffbeb, 1.35);
  sun.position.set(16, 28, 12);
  scene.add(sun);

  const groundGeom = new THREE.PlaneGeometry(160, 160);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.92,
    metalness: 0.05,
  });
  const ground = new THREE.Mesh(groundGeom, groundMat);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const grid = new THREE.GridHelper(120, 60, 0xfacc15, 0x334155);
  grid.position.y = 0.01;
  scene.add(grid);

  const vehicleGroup = new THREE.Group();
  scene.add(vehicleGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.45,
    metalness: 0.25,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.35,
    metalness: 0.15,
  });
  const markerMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.4,
  });

  const buildVehicleShell = (specId: VehicleArchetypeId) => {
    while (vehicleGroup.children.length > 0) {
      const child = vehicleGroup.children[0];
      if (child) {
        vehicleGroup.remove(child);
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
        }
      }
    }
    const spec = PHASE1_VEHICLE_SPECS[specId];
    const bodyGeom = new THREE.BoxGeometry(spec.widthM, spec.heightM * 0.65, spec.lengthM);
    const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
    bodyMesh.position.y = -spec.heightM * 0.15;
    vehicleGroup.add(bodyMesh);

    const cabinGeom = new THREE.BoxGeometry(
      spec.widthM * 0.86,
      spec.heightM * 0.38,
      spec.lengthM * 0.54,
    );
    const cabinMesh = new THREE.Mesh(cabinGeom, roofMat);
    cabinMesh.position.set(0, spec.heightM * 0.32, spec.requiresLgvRearBox ? -0.35 : 0.15);
    vehicleGroup.add(cabinMesh);

    // RHD driver eye marker: driverEyeOffsetLocal.y is ground-referenced; convert to body-center Y.
    const rhdMarkerGeom = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const rhdMarker = new THREE.Mesh(rhdMarkerGeom, markerMat);
    rhdMarker.position.set(
      spec.driverEyeOffsetLocal.x,
      spec.driverEyeOffsetLocal.y - spec.heightM * 0.5,
      spec.driverEyeOffsetLocal.z,
    );
    vehicleGroup.add(rhdMarker);
  };

  buildVehicleShell(initialVehicleId);

  let rafId = 0;
  let lastRenderMs = performance.now();
  let fpsAccumMs = 0;
  let fpsFrames = 0;

  const animate = (nowMs: number) => {
    rafId = requestAnimationFrame(animate);
    const dtMs = Math.max(nowMs - lastRenderMs, 0.001);
    lastRenderMs = nowMs;

    renderer.render(scene, camera);

    fpsAccumMs += dtMs;
    fpsFrames += 1;
    if (fpsAccumMs >= 250) {
      const avgFrameMs = fpsAccumMs / fpsFrames;
      const fps = 1000 / avgFrameMs;
      onFrameStats?.(fps, avgFrameMs);
      fpsAccumMs = 0;
      fpsFrames = 0;
    }
  };
  rafId = requestAnimationFrame(animate);

  const handleResize = () => {
    const nextW = Math.max(container.clientWidth, 1);
    const nextH = Math.max(container.clientHeight, 1);
    camera.aspect = nextW / nextH;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(nextW, nextH);
  };
  window.addEventListener('resize', handleResize);

  return {
    updateTelemetry(snapshot: CompactTelemetrySnapshot) {
      vehicleGroup.position.set(
        snapshot.pose.position.x,
        snapshot.pose.position.y,
        snapshot.pose.position.z,
      );
      vehicleGroup.quaternion.set(
        snapshot.pose.rotation.x,
        snapshot.pose.rotation.y,
        snapshot.pose.rotation.z,
        snapshot.pose.rotation.w,
      );
    },
    setVehicleSpec(specId: VehicleArchetypeId) {
      buildVehicleShell(specId);
    },
    dispose() {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      groundGeom.dispose();
      groundMat.dispose();
      grid.dispose();
      bodyMat.dispose();
      roofMat.dispose();
      markerMat.dispose();
      while (vehicleGroup.children.length > 0) {
        const child = vehicleGroup.children[0];
        if (child) {
          vehicleGroup.remove(child);
          if (child instanceof THREE.Mesh) {
            child.geometry.dispose();
          }
        }
      }
      renderer.forceContextLoss();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
