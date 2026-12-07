import {
  PHASE1_VEHICLE_SPECS,
  type TurnSignalState,
  type Vec3,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';
import * as THREE from 'three';
import { RENDER_LAYER_MAIN, RENDER_LAYER_MIRROR } from './spec.js';

export type MirrorSlotId = 'rearview' | 'leftWing' | 'rightWing';

export interface MirrorMountRig {
  readonly id: MirrorSlotId;
  readonly screenMesh: THREE.Mesh;
  readonly screenMaterial: THREE.MeshBasicMaterial;
  /** Local-space mount position for the mirror's PerspectiveCamera inside the vehicle group. */
  readonly cameraLocalPosition: Vec3;
  /** Local-space look-at target for the mirror's PerspectiveCamera (facing rearward / outward). */
  readonly cameraLocalLookAt: Vec3;
  readonly fovDeg: number;
}

export interface VehicleVisualState {
  /** Front-left and front-right Ackermann steering angles in radians (+right, -left). */
  readonly frontWheelSteerRad: readonly [number, number];
  /** Cumulative wheel spin angle in radians. */
  readonly wheelSpinRad: number;
  /** Center steering angle in radians for rotating the cockpit steering wheel. */
  readonly steerAngleRad: number;
  readonly brakeActive: boolean;
  readonly reverseActive: boolean;
  readonly handbrakeEngaged: boolean;
  readonly signal: TurnSignalState;
  readonly elapsedSec: number;
}

export interface VehicleRigHandle {
  readonly root: THREE.Group;
  readonly exteriorGroup: THREE.Group;
  readonly cockpitGroup: THREE.Group;
  readonly spec: VehicleSpec;
  readonly steeringWheelPivot: THREE.Group;
  readonly mirrors: Readonly<Record<MirrorSlotId, MirrorMountRig>>;
  /** Sets cockpit interior visibility (e.g., show interior in cockpit view, hide clutter in exterior). */
  setInteriorMode(inCockpit: boolean): void;
  updateVisuals(state: VehicleVisualState): void;
  dispose(): void;
}

interface ArchetypePalette {
  readonly bodyHex: number;
  readonly accentHex: number;
  readonly wheelRadiusM: number;
  readonly wheelWidthM: number;
  readonly cabinFrontZFrac: number;
  readonly cabinRearZFrac: number;
  readonly hoodHeightFrac: number;
  readonly isCabOver: boolean;
}

const ARCHETYPE_PALETTES: Readonly<Record<VehicleArchetypeId, ArchetypePalette>> = {
  hatchback_1a: {
    bodyHex: 0x3b82f6, // Clean stylized HK school sky-blue
    accentHex: 0x1e293b,
    wheelRadiusM: 0.31,
    wheelWidthM: 0.19,
    cabinFrontZFrac: -0.24,
    cabinRearZFrac: 0.36,
    hoodHeightFrac: 0.56,
    isCabOver: false,
  },
  sedan_1a: {
    bodyHex: 0xe2e8f0, // Classic silver-white 1A training sedan
    accentHex: 0x334155,
    wheelRadiusM: 0.32,
    wheelWidthM: 0.21,
    cabinFrontZFrac: -0.2,
    cabinRearZFrac: 0.25,
    hoodHeightFrac: 0.56,
    isCabOver: false,
  },
  sedan_1: {
    bodyHex: 0x14b8a6, // Distinct teal manual Class 1 sedan
    accentHex: 0x1e293b,
    wheelRadiusM: 0.32,
    wheelWidthM: 0.21,
    cabinFrontZFrac: -0.2,
    cabinRearZFrac: 0.25,
    hoodHeightFrac: 0.56,
    isCabOver: false,
  },
  suv_1a: {
    bodyHex: 0xd97706, // Warm amber-bronze SUV
    accentHex: 0x1f2937,
    wheelRadiusM: 0.37,
    wheelWidthM: 0.23,
    cabinFrontZFrac: -0.2,
    cabinRearZFrac: 0.38,
    hoodHeightFrac: 0.58,
    isCabOver: false,
  },
  van_2: {
    bodyHex: 0xf1f5f9, // Iconic HK ivory-white manual LGV cab-over van
    accentHex: 0x334155,
    wheelRadiusM: 0.34,
    wheelWidthM: 0.21,
    cabinFrontZFrac: -0.46,
    cabinRearZFrac: 0.47,
    hoodHeightFrac: 0.5,
    isCabOver: true,
  },
  van_2a: {
    bodyHex: 0xcbd5e1, // Light silver-grey automatic 2A LGV cab-over van
    accentHex: 0x334155,
    wheelRadiusM: 0.34,
    wheelWidthM: 0.21,
    cabinFrontZFrac: -0.46,
    cabinRearZFrac: 0.47,
    hoodHeightFrac: 0.5,
    isCabOver: true,
  },
};

const STEERING_WHEEL_RATIO = 14.0; // ~500 deg steering wheel rotation at full lock

/**
 * Flips plane UVs horizontally so WebGLRenderTarget camera output behaves like a real mirror.
 */
function createMirroredPlaneGeometry(width: number, height: number): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(width, height);
  const uv = geom.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i += 1) {
      uv.setX(i, 1 - uv.getX(i));
    }
    uv.needsUpdate = true;
  }
  return geom;
}

function enableMirrorVisibleRecursive(root: THREE.Object3D): void {
  root.traverse((obj) => {
    obj.layers.enable(RENDER_LAYER_MAIN);
    obj.layers.enable(RENDER_LAYER_MIRROR);
  });
}

function setCockpitOnlyRecursive(root: THREE.Object3D): void {
  root.traverse((obj) => {
    obj.layers.set(RENDER_LAYER_MAIN);
    obj.layers.disable(RENDER_LAYER_MIRROR);
  });
}

/**
 * Builds an original, trademark-free stylized 3D vehicle shell + RHD cockpit interior
 * matching exact PHASE1_VEHICLE_SPECS dimensions in ground-referenced local coordinates:
 * - Origin: (x=0 centerline, y=0 tire contact plane, z=0 geometric length midpoint)
 * - +X = Right (Hong Kong RHD driver side), +Y = Up, -Z = Forward.
 */
export function buildVehicleRig(specId: VehicleArchetypeId): VehicleRigHandle {
  const spec = PHASE1_VEHICLE_SPECS[specId];
  const palette = ARCHETYPE_PALETTES[specId];

  const root = new THREE.Group();
  root.name = `vehicle_rig_${specId}`;

  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = 'vehicle_exterior';
  root.add(exteriorGroup);

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'vehicle_cockpit_rhd';
  root.add(cockpitGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Materials
  const bodyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: palette.bodyHex, roughness: 0.42, metalness: 0.22 }),
  );
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: palette.accentHex, roughness: 0.72, metalness: 0.1 }),
  );
  const dashMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82, metalness: 0.08 }),
  );
  const wheelRimSteerMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.15 }),
  );
  const steerMarkerMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }),
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9, metalness: 0.04 }),
  );
  const rimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.6 }),
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef9c3,
      emissive: 0xfef08a,
      emissiveIntensity: 0.4,
      roughness: 0.2,
    }),
  );
  const brakeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xef4444,
      emissiveIntensity: 0.2,
      roughness: 0.3,
    }),
  );
  const reverseLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    }),
  );
  const leftSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x92400e,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    }),
  );
  const rightSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x92400e,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    }),
  );
  const learnerPlateMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
  );
  const learnerRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5 }),
  );

  // ============================================================================
  // 1. Exterior Stylized Body Shell (Exact lengthM, widthM, heightM)
  // ============================================================================
  const groundClearance = palette.isCabOver ? 0.24 : spec.id === 'suv_1a' ? 0.24 : 0.18;
  const beltlineY = groundClearance + (spec.heightM - groundClearance) * palette.hoodHeightFrac;
  const lowerBodyH = beltlineY - groundClearance;

  // Lower chassis body split around the cabin so cockpit dashboard & steering wheel are never occluded
  const upperH = spec.heightM - beltlineY;
  const cabinFrontZ = spec.lengthM * palette.cabinFrontZFrac;
  const cabinRearZ = spec.lengthM * palette.cabinRearZFrac;
  const cabinLen = cabinRearZ - cabinFrontZ;
  const cabinCenterZ = (cabinFrontZ + cabinRearZ) * 0.5;
  const cabinW = spec.widthM * (palette.isCabOver ? 0.95 : 0.86);

  const frontNoseLen = Math.max(0.16, cabinFrontZ - -spec.lengthM * 0.5);
  const frontNoseCenterZ = -spec.lengthM * 0.5 + frontNoseLen * 0.5;
  const frontNoseGeom = trackGeom(new THREE.BoxGeometry(spec.widthM, lowerBodyH, frontNoseLen));
  const frontNoseMesh = new THREE.Mesh(frontNoseGeom, bodyMat);
  frontNoseMesh.position.set(0, groundClearance + lowerBodyH * 0.5, frontNoseCenterZ);
  frontNoseMesh.castShadow = true;
  frontNoseMesh.receiveShadow = true;
  exteriorGroup.add(frontNoseMesh);

  const rearBodyLen = Math.max(0.16, spec.lengthM * 0.5 - cabinRearZ);
  const rearBodyCenterZ = cabinRearZ + rearBodyLen * 0.5;
  const rearBodyGeom = trackGeom(new THREE.BoxGeometry(spec.widthM, lowerBodyH, rearBodyLen));
  const rearBodyMesh = new THREE.Mesh(rearBodyGeom, bodyMat);
  rearBodyMesh.position.set(0, groundClearance + lowerBodyH * 0.5, rearBodyCenterZ);
  rearBodyMesh.castShadow = true;
  rearBodyMesh.receiveShadow = true;
  exteriorGroup.add(rearBodyMesh);

  // Hollow cabin floorpan + thin left/right lower door panels (preserves exact exterior widthM/lengthM)
  const floorpanH = 0.14;
  const floorpanGeom = trackGeom(new THREE.BoxGeometry(spec.widthM, floorpanH, cabinLen));
  const floorpanMesh = new THREE.Mesh(floorpanGeom, bodyMat);
  floorpanMesh.position.set(0, groundClearance + floorpanH * 0.5, cabinCenterZ);
  floorpanMesh.receiveShadow = true;
  exteriorGroup.add(floorpanMesh);

  const doorPanelThickness = 0.09;
  const doorPanelH = Math.max(0.12, lowerBodyH - floorpanH);
  const doorPanelGeom = trackGeom(
    new THREE.BoxGeometry(doorPanelThickness, doorPanelH, cabinLen),
  );
  const leftDoorMesh = new THREE.Mesh(doorPanelGeom, bodyMat);
  leftDoorMesh.position.set(
    -spec.widthM * 0.5 + doorPanelThickness * 0.5,
    groundClearance + floorpanH + doorPanelH * 0.5,
    cabinCenterZ,
  );
  leftDoorMesh.castShadow = true;
  const rightDoorMesh = new THREE.Mesh(doorPanelGeom, bodyMat);
  rightDoorMesh.position.set(
    spec.widthM * 0.5 - doorPanelThickness * 0.5,
    groundClearance + floorpanH + doorPanelH * 0.5,
    cabinCenterZ,
  );
  rightDoorMesh.castShadow = true;
  exteriorGroup.add(leftDoorMesh, rightDoorMesh);

  // Front & rear dark bumpers (flush with exact lengthM)
  const bumperH = 0.24;
  const bumperGeom = trackGeom(new THREE.BoxGeometry(spec.widthM * 0.99, bumperH, 0.16));
  const frontBumper = new THREE.Mesh(bumperGeom, trimMat);
  frontBumper.position.set(0, groundClearance + bumperH * 0.5, -spec.lengthM * 0.5 + 0.08);
  const rearBumper = new THREE.Mesh(bumperGeom, trimMat);
  rearBumper.position.set(0, groundClearance + bumperH * 0.5, spec.lengthM * 0.5 - 0.08);
  exteriorGroup.add(frontBumper, rearBumper);

  // Roof slab (thin top panel so interior stays hollow and open for cockpit camera!)
  const roofThickness = 0.07;
  const roofGeom = trackGeom(new THREE.BoxGeometry(cabinW, roofThickness, cabinLen));
  const roofMesh = new THREE.Mesh(roofGeom, bodyMat);
  roofMesh.position.set(0, spec.heightM - roofThickness * 0.5, cabinCenterZ);
  roofMesh.castShadow = true;
  exteriorGroup.add(roofMesh);

  // Rear solid cargo box for LGV cab-over van (van_2 / van_2a) or C-pillars/trunk back for cars
  if (palette.isCabOver) {
    // Van side cargo walls behind front doors (keep front door window area open!)
    const cargoFrontZ = -spec.lengthM * 0.12;
    const cargoLen = cabinRearZ - cargoFrontZ;
    const cargoCenterZ = (cargoFrontZ + cabinRearZ) * 0.5;
    const sideWallGeom = trackGeom(new THREE.BoxGeometry(0.08, upperH, cargoLen));
    const leftCargoWall = new THREE.Mesh(sideWallGeom, bodyMat);
    leftCargoWall.position.set(-cabinW * 0.5 + 0.04, beltlineY + upperH * 0.5, cargoCenterZ);
    const rightCargoWall = new THREE.Mesh(sideWallGeom, bodyMat);
    rightCargoWall.position.set(cabinW * 0.5 - 0.04, beltlineY + upperH * 0.5, cargoCenterZ);

    // Rear door frame with central rear window opening for rearview mirror sightline
    const rearPostGeom = trackGeom(new THREE.BoxGeometry(0.24, upperH, 0.08));
    const rearPostL = new THREE.Mesh(rearPostGeom, bodyMat);
    rearPostL.position.set(-cabinW * 0.5 + 0.12, beltlineY + upperH * 0.5, cabinRearZ - 0.04);
    const rearPostR = new THREE.Mesh(rearPostGeom, bodyMat);
    rearPostR.position.set(cabinW * 0.5 - 0.12, beltlineY + upperH * 0.5, cabinRearZ - 0.04);
    exteriorGroup.add(leftCargoWall, rightCargoWall, rearPostL, rearPostR);
  } else {
    // Slim rear C-pillars (keeping rear glass open for rearview sightline)
    const cPillarGeom = trackGeom(new THREE.BoxGeometry(0.11, upperH, 0.16));
    const cPillarL = new THREE.Mesh(cPillarGeom, bodyMat);
    cPillarL.position.set(-cabinW * 0.5 + 0.06, beltlineY + upperH * 0.5, cabinRearZ - 0.08);
    const cPillarR = new THREE.Mesh(cPillarGeom, bodyMat);
    cPillarR.position.set(cabinW * 0.5 - 0.06, beltlineY + upperH * 0.5, cabinRearZ - 0.08);
    exteriorGroup.add(cPillarL, cPillarR);
  }

  // Subtle exterior tinted rear/side glass panel (non-occluding)
  const rearGlassGeom = trackGeom(new THREE.PlaneGeometry(cabinW * 0.78, upperH * 0.72));
  const rearGlass = new THREE.Mesh(rearGlassGeom, glassMat);
  rearGlass.position.set(0, beltlineY + upperH * 0.52, cabinRearZ);
  exteriorGroup.add(rearGlass);

  // Headlights, brake lights, reverse lights & turn indicators
  const lampGeom = trackGeom(new THREE.BoxGeometry(0.26, 0.13, 0.05));
  const smallLampGeom = trackGeom(new THREE.BoxGeometry(0.14, 0.12, 0.05));
  const lampY = groundClearance + lowerBodyH * 0.62;
  const frontZ = -spec.lengthM * 0.5 - 0.01;
  const rearZ = spec.lengthM * 0.5 + 0.01;

  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(lampGeom, headlightMat);
    hl.position.set(side * (spec.widthM * 0.36), lampY, frontZ);
    exteriorGroup.add(hl);

    const bl = new THREE.Mesh(lampGeom, brakeLightMat);
    bl.position.set(side * (spec.widthM * 0.36), lampY, rearZ);
    exteriorGroup.add(bl);

    const rl = new THREE.Mesh(smallLampGeom, reverseLightMat);
    rl.position.set(side * (spec.widthM * 0.2), lampY, rearZ);
    exteriorGroup.add(rl);

    const sigMat = side < 0 ? leftSignalMat : rightSignalMat;
    const sigF = new THREE.Mesh(smallLampGeom, sigMat);
    sigF.position.set(side * (spec.widthM * 0.45), lampY - 0.02, frontZ);
    const sigR = new THREE.Mesh(smallLampGeom, sigMat);
    sigR.position.set(side * (spec.widthM * 0.45), lampY - 0.02, rearZ);
    exteriorGroup.add(sigF, sigR);
  }

  // Stylized HK Learner Plate ("學") badge on front & rear
  const plateGeom = trackGeom(new THREE.BoxGeometry(0.26, 0.24, 0.025));
  const plateRedGeom = trackGeom(new THREE.BoxGeometry(0.14, 0.14, 0.03));
  for (const zPos of [frontZ - 0.01, rearZ + 0.01]) {
    const plate = new THREE.Mesh(plateGeom, learnerPlateMat);
    plate.position.set(0, groundClearance + 0.24, zPos);
    const badge = new THREE.Mesh(plateRedGeom, learnerRedMat);
    badge.position.set(0, groundClearance + 0.24, zPos);
    exteriorGroup.add(plate, badge);
  }

  // ============================================================================
  // 2. Four Articulated Wheels [FL, FR, RL, RR] at Exact Wheelbase & Track Width
  // ============================================================================
  const zFrontAxle = -spec.lengthM * 0.5 + spec.frontOverhangM;
  const zRearAxle = zFrontAxle + spec.wheelbaseM;
  const halfTrack = spec.trackWidthM * 0.5;
  const wheelY = palette.wheelRadiusM;

  const tireGeom = trackGeom(
    new THREE.CylinderGeometry(palette.wheelRadiusM, palette.wheelRadiusM, palette.wheelWidthM, 14),
  );
  tireGeom.rotateZ(Math.PI / 2);
  const rimGeom = trackGeom(
    new THREE.CylinderGeometry(
      palette.wheelRadiusM * 0.58,
      palette.wheelRadiusM * 0.58,
      palette.wheelWidthM + 0.015,
      8,
    ),
  );
  rimGeom.rotateZ(Math.PI / 2);
  const spokeGeom = trackGeom(
    new THREE.BoxGeometry(palette.wheelWidthM + 0.02, palette.wheelRadiusM * 0.9, 0.05),
  );

  const frontSteerPivots: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  const wheelSpinMeshes: THREE.Group[] = [];

  const wheelDefs: readonly { x: number; z: number; isFront: boolean; frontIdx?: 0 | 1 }[] = [
    { x: -halfTrack, z: zFrontAxle, isFront: true, frontIdx: 0 },
    { x: halfTrack, z: zFrontAxle, isFront: true, frontIdx: 1 },
    { x: -halfTrack, z: zRearAxle, isFront: false },
    { x: halfTrack, z: zRearAxle, isFront: false },
  ];

  for (const wd of wheelDefs) {
    const spinGroup = new THREE.Group();
    const tireMesh = new THREE.Mesh(tireGeom, tireMat);
    const rimMesh = new THREE.Mesh(rimGeom, rimMat);
    const spokeMesh = new THREE.Mesh(spokeGeom, trimMat);
    spinGroup.add(tireMesh, rimMesh, spokeMesh);
    wheelSpinMeshes.push(spinGroup);

    if (wd.isFront && wd.frontIdx !== undefined) {
      const pivot = frontSteerPivots[wd.frontIdx];
      pivot.position.set(wd.x, wheelY, wd.z);
      pivot.add(spinGroup);
      exteriorGroup.add(pivot);
    } else {
      spinGroup.position.set(wd.x, wheelY, wd.z);
      exteriorGroup.add(spinGroup);
    }
  }

  // Mark exterior shell & wheels visible in mirrors
  enableMirrorVisibleRecursive(exteriorGroup);

  // ============================================================================
  // 3. RHD Stylized Cockpit Interior + Physical 3-Mirror Assemblies (DRV-005)
  // ============================================================================
  const eye = spec.driverEyeOffsetLocal;
  // Dashboard positioned comfortably below driver eye line (guarantees >= 75% unobstructed windshield!)
  const dashTopY = eye.y - (palette.isCabOver ? 0.34 : 0.28);
  const dashZ = eye.z - (palette.isCabOver ? 0.56 : 0.62);
  const dashW = cabinW * 0.92;

  const dashGeom = trackGeom(new THREE.BoxGeometry(dashW, 0.26, 0.44));
  const dashMesh = new THREE.Mesh(dashGeom, dashMat);
  dashMesh.position.set(0, dashTopY - 0.13, dashZ);
  cockpitGroup.add(dashMesh);

  // RHD (+X) instrument cluster binnacle directly ahead of driver
  const binnacleGeom = trackGeom(new THREE.BoxGeometry(0.38, 0.1, 0.24));
  const binnacleMesh = new THREE.Mesh(binnacleGeom, trimMat);
  binnacleMesh.position.set(eye.x, dashTopY + 0.03, dashZ + 0.06);
  cockpitGroup.add(binnacleMesh);

  // Interior dashboard turn signal indicator LEDs
  const ledGeom = trackGeom(new THREE.BoxGeometry(0.035, 0.02, 0.015));
  const dashLeftLed = new THREE.Mesh(ledGeom, leftSignalMat);
  dashLeftLed.position.set(eye.x - 0.1, dashTopY + 0.04, dashZ + 0.185);
  const dashRightLed = new THREE.Mesh(ledGeom, rightSignalMat);
  dashRightLed.position.set(eye.x + 0.1, dashTopY + 0.04, dashZ + 0.185);
  cockpitGroup.add(dashLeftLed, dashRightLed);

  // Slim A-pillars (left & right edges of windshield, minimal occlusion on RHD right side)
  const aPillarH = spec.heightM - dashTopY - 0.04;
  const aPillarGeom = trackGeom(new THREE.BoxGeometry(0.046, aPillarH, 0.052));
  const aPillarTilt = palette.isCabOver ? -0.14 : -0.44;
  const aPillarZ = dashZ - 0.12;
  const aPillarL = new THREE.Mesh(aPillarGeom, trimMat);
  aPillarL.position.set(-cabinW * 0.48, dashTopY + aPillarH * 0.48, aPillarZ);
  aPillarL.rotation.x = aPillarTilt;
  const aPillarR = new THREE.Mesh(aPillarGeom, trimMat);
  aPillarR.position.set(cabinW * 0.48, dashTopY + aPillarH * 0.48, aPillarZ);
  aPillarR.rotation.x = aPillarTilt;
  cockpitGroup.add(aPillarL, aPillarR);

  // Center console + handbrake lever (pivots on handbrake state)
  const consoleGeom = trackGeom(new THREE.BoxGeometry(0.24, 0.28, 0.72));
  const consoleMesh = new THREE.Mesh(consoleGeom, dashMat);
  consoleMesh.position.set(0, dashTopY - 0.34, eye.z - 0.1);
  cockpitGroup.add(consoleMesh);

  const handbrakePivot = new THREE.Group();
  handbrakePivot.position.set(0.06, dashTopY - 0.22, eye.z + 0.04);
  const hbBarGeom = trackGeom(new THREE.CylinderGeometry(0.018, 0.02, 0.26, 6));
  const hbBar = new THREE.Mesh(hbBarGeom, trimMat);
  hbBar.position.set(0, 0.13, -0.04);
  hbBar.rotation.x = -0.35;
  handbrakePivot.add(hbBar);
  cockpitGroup.add(handbrakePivot);

  // Rotating RHD Steering Wheel (+X driver side)
  const steeringWheelMount = new THREE.Group();
  steeringWheelMount.position.set(eye.x, dashTopY - 0.02, dashZ + 0.25);
  steeringWheelMount.rotation.x = palette.isCabOver ? -0.52 : -0.3;
  cockpitGroup.add(steeringWheelMount);

  const steeringWheelPivot = new THREE.Group();
  steeringWheelPivot.name = 'rhd_steering_wheel_pivot';
  steeringWheelMount.add(steeringWheelPivot);

  const steerRimGeom = trackGeom(new THREE.TorusGeometry(0.165, 0.019, 8, 20));
  const steerRim = new THREE.Mesh(steerRimGeom, wheelRimSteerMat);
  const steerHubGeom = trackGeom(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 10));
  steerHubGeom.rotateX(Math.PI / 2);
  const steerHub = new THREE.Mesh(steerHubGeom, trimMat);
  const steerSpokeHGeom = trackGeom(new THREE.BoxGeometry(0.3, 0.026, 0.02));
  const steerSpokeH = new THREE.Mesh(steerSpokeHGeom, trimMat);
  const steerSpokeVGeom = trackGeom(new THREE.BoxGeometry(0.028, 0.15, 0.02));
  const steerSpokeV = new THREE.Mesh(steerSpokeVGeom, trimMat);
  steerSpokeV.position.set(0, -0.08, 0);
  // Top-center yellow reference band so driver can read wheel angle immediately
  const steerTopBandGeom = trackGeom(new THREE.BoxGeometry(0.026, 0.044, 0.044));
  const steerTopBand = new THREE.Mesh(steerTopBandGeom, steerMarkerMat);
  steerTopBand.position.set(0, 0.165, 0);
  steeringWheelPivot.add(steerRim, steerHub, steerSpokeH, steerSpokeV, steerTopBand);

  // ============================================================================
  // 4. Physical 3-Mirror Assemblies (Rearview + Left Wing + Right Wing)
  // ============================================================================
  const buildMirrorAssembly = (config: {
    id: MirrorSlotId;
    housingPos: Vec3;
    housingSize: Vec3;
    housingYawRad: number;
    housingPitchRad?: number;
    cameraLocalPosition: Vec3;
    cameraLocalLookAt: Vec3;
    fovDeg: number;
  }): MirrorMountRig => {
    const group = new THREE.Group();
    group.name = `mirror_${config.id}`;
    group.position.set(config.housingPos.x, config.housingPos.y, config.housingPos.z);
    group.rotation.set(config.housingPitchRad ?? 0, config.housingYawRad, 0, 'YXZ');

    const housingGeom = trackGeom(
      new THREE.BoxGeometry(config.housingSize.x, config.housingSize.y, config.housingSize.z),
    );
    const housingMesh = new THREE.Mesh(housingGeom, trimMat);
    group.add(housingMesh);

    const screenGeom = trackGeom(
      createMirroredPlaneGeometry(config.housingSize.x * 0.9, config.housingSize.y * 0.84),
    );
    const screenMat = trackMat(
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    const screenMesh = new THREE.Mesh(screenGeom, screenMat);
    screenMesh.name = `mirror_screen_${config.id}`;
    // Screen faces +Z (toward driver eye in cockpit)
    screenMesh.position.set(0, 0, config.housingSize.z * 0.5 + 0.004);
    group.add(screenMesh);

    cockpitGroup.add(group);

    return {
      id: config.id,
      screenMesh,
      screenMaterial: screenMat,
      cameraLocalPosition: config.cameraLocalPosition,
      cameraLocalLookAt: config.cameraLocalLookAt,
      fovDeg: config.fovDeg,
    };
  };

  const mirrorY = dashTopY + (palette.isCabOver ? 0.16 : 0.13);
  const wingZ = dashZ - 0.06;
  const wingOffsetX = spec.widthM * 0.5 + 0.13;

  const rearviewMirror = buildMirrorAssembly({
    id: 'rearview',
    housingPos: { x: 0.02, y: eye.y + 0.19, z: dashZ - 0.06 },
    housingSize: { x: 0.28, y: 0.085, z: 0.03 },
    housingYawRad: 0.36, // +Y rotation aims +Z mirror screen normal cleanly toward RHD (+X) driver eye
    housingPitchRad: 0.08,
    // Camera mounted at rear-window height looking directly rearward (+Z) past the rear bumper
    cameraLocalPosition: { x: 0, y: Math.min(spec.heightM - 0.18, eye.y + 0.18), z: cabinRearZ + 0.08 },
    cameraLocalLookAt: { x: 0, y: Math.max(0.5, eye.y - 0.05), z: cabinRearZ + 18.0 },
    fovDeg: 48,
  });

  const leftWingMirror = buildMirrorAssembly({
    id: 'leftWing',
    housingPos: { x: -wingOffsetX, y: mirrorY, z: wingZ },
    housingSize: { x: 0.22, y: 0.13, z: 0.05 },
    housingYawRad: 0.34, // Angled inward across cabin toward RHD driver eye
    cameraLocalPosition: { x: -wingOffsetX - 0.04, y: mirrorY, z: wingZ + 0.08 },
    cameraLocalLookAt: { x: -wingOffsetX - 1.4, y: Math.max(0.25, mirrorY - 0.35), z: wingZ + 14.0 },
    fovDeg: 52,
  });

  const rightWingMirror = buildMirrorAssembly({
    id: 'rightWing',
    housingPos: { x: wingOffsetX, y: mirrorY, z: wingZ },
    housingSize: { x: 0.22, y: 0.13, z: 0.05 },
    housingYawRad: -0.26, // Angled toward RHD driver eye
    cameraLocalPosition: { x: wingOffsetX + 0.04, y: mirrorY, z: wingZ + 0.08 },
    cameraLocalLookAt: { x: wingOffsetX + 1.4, y: Math.max(0.25, mirrorY - 0.35), z: wingZ + 14.0 },
    fovDeg: 52,
  });

  // Cockpit interior & mirror housings stay off RENDER_LAYER_MIRROR
  setCockpitOnlyRecursive(cockpitGroup);

  const mirrors: Readonly<Record<MirrorSlotId, MirrorMountRig>> = {
    rearview: rearviewMirror,
    leftWing: leftWingMirror,
    rightWing: rightWingMirror,
  };

  return {
    root,
    exteriorGroup,
    cockpitGroup,
    spec,
    steeringWheelPivot,
    mirrors,
    setInteriorMode(inCockpit: boolean) {
      cockpitGroup.visible = inCockpit;
    },
    updateVisuals(state: VehicleVisualState) {
      // Front wheel Ackermann steer angles (+right steer rotates wheel CW around +Y = -angle)
      frontSteerPivots[0].rotation.y = -state.frontWheelSteerRad[0];
      frontSteerPivots[1].rotation.y = -state.frontWheelSteerRad[1];

      // Wheel rolling spin around local X (moving forward along -Z rolls top forward -> -X rotation)
      for (const w of wheelSpinMeshes) {
        w.rotation.x = -state.wheelSpinRad;
      }

      // Cockpit RHD steering wheel rotation (+right steer rotates CW when viewed from driver = -Z rotation)
      steeringWheelPivot.rotation.z = -state.steerAngleRad * STEERING_WHEEL_RATIO;

      // Handbrake lever visual pitch
      handbrakePivot.rotation.x = state.handbrakeEngaged ? 0.42 : 0.0;

      // Brake & reverse lights
      brakeLightMat.emissiveIntensity = state.brakeActive ? 1.8 : 0.22;
      reverseLightMat.emissiveIntensity = state.reverseActive ? 1.5 : 0.0;

      // 1.6 Hz HK turn-signal blinker cadence
      const blinkOn = Math.floor(state.elapsedSec * 3.2) % 2 === 0;
      const leftOn = blinkOn && (state.signal === 'left' || state.signal === 'hazard');
      const rightOn = blinkOn && (state.signal === 'right' || state.signal === 'hazard');
      leftSignalMat.emissiveIntensity = leftOn ? 2.0 : 0.0;
      rightSignalMat.emissiveIntensity = rightOn ? 2.0 : 0.0;
    },
    dispose() {
      for (const g of geometries) {
        g.dispose();
      }
      for (const m of materials) {
        m.dispose();
      }
    },
  };
}
