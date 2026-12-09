import {
  PHASE1_VEHICLE_SPECS,
  type GearPosition,
  type TurnSignalState,
  type Vec3,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';
import * as THREE from 'three';
import {
  createCenterConsoleTexture,
  createContactShadowTexture,
  createHkLearnerPlateTexture,
  createHkLicensePlateTexture,
  createLeatherGrainBumpTexture,
  createSafeCanvas,
} from './proceduralTextures.js';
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
  /** Optional live dash gauge telemetry (backward-compatible with existing tests). */
  readonly speedKph?: number;
  readonly engineRpm?: number;
  readonly gear?: GearPosition;
}

export interface VehicleRigHandle {
  readonly root: THREE.Group;
  readonly exteriorGroup: THREE.Group;
  readonly cockpitGroup: THREE.Group;
  readonly spec: VehicleSpec;
  readonly steeringWheelPivot: THREE.Group;
  readonly mirrors: Readonly<Record<MirrorSlotId, MirrorMountRig>>;
  /** Toggles cockpit interior vs exterior glazing cleanly without hiding own flanks from mirrors. */
  setInteriorMode(inCockpit: boolean): void;
  updateVisuals(state: VehicleVisualState): void;
  dispose(): void;
}

type BodyStyle = 'hatchback' | 'sedan' | 'suv' | 'van';

interface ArchetypeStyle {
  readonly style: BodyStyle;
  readonly bodyHex: number;
  readonly accentHex: number;
  readonly stripeHex?: number;
  readonly plateText: string;
  readonly wheelRadiusM: number;
  readonly wheelWidthM: number;
  readonly groundClearanceM: number;
  readonly beltlineY: number;
  readonly cowlZ: number;
  readonly headerZ: number;
  readonly roofRearZ: number;
  readonly trunkRearZ: number;
  readonly roofWidthRatio: number;
  readonly isCabOver: boolean;
}

const ARCHETYPE_STYLES: Readonly<Record<VehicleArchetypeId, ArchetypeStyle>> = {
  hatchback_1a: {
    style: 'hatchback',
    bodyHex: 0x1d4ed8, // Deep metallic cobalt HK training hatchback
    accentHex: 0x1e2530,
    plateText: 'HK 2026',
    wheelRadiusM: 0.31,
    wheelWidthM: 0.2,
    groundClearanceM: 0.17,
    beltlineY: 0.9,
    cowlZ: -1.04,
    headerZ: -0.64,
    roofRearZ: 1.28,
    trunkRearZ: 1.88,
    roofWidthRatio: 0.83,
    isCabOver: false,
  },
  sedan_1a: {
    style: 'sedan',
    bodyHex: 0xe6ecf2, // Pearl metallic silver-white 1A training sedan
    accentHex: 0x222a36,
    plateText: 'TD 1188',
    wheelRadiusM: 0.32,
    wheelWidthM: 0.21,
    groundClearanceM: 0.16,
    beltlineY: 0.87,
    cowlZ: -1.02,
    headerZ: -0.6,
    roofRearZ: 0.92,
    trunkRearZ: 1.52,
    roofWidthRatio: 0.82,
    isCabOver: false,
  },
  sedan_1: {
    style: 'sedan',
    bodyHex: 0x0f766e, // Metallic emerald-teal manual Class 1 sedan
    accentHex: 0x1e2530,
    plateText: 'MT 1628',
    wheelRadiusM: 0.32,
    wheelWidthM: 0.21,
    groundClearanceM: 0.16,
    beltlineY: 0.87,
    cowlZ: -1.02,
    headerZ: -0.6,
    roofRearZ: 0.92,
    trunkRearZ: 1.52,
    roofWidthRatio: 0.82,
    isCabOver: false,
  },
  suv_1a: {
    style: 'suv',
    bodyHex: 0xb45309, // Rich metallic bronze-amber SUV
    accentHex: 0x1f252e,
    plateText: 'SV 8320',
    wheelRadiusM: 0.37,
    wheelWidthM: 0.24,
    groundClearanceM: 0.23,
    beltlineY: 1.06,
    cowlZ: -1.08,
    headerZ: -0.68,
    roofRearZ: 1.58,
    trunkRearZ: 2.12,
    roofWidthRatio: 0.85,
    isCabOver: false,
  },
  van_2: {
    style: 'van',
    bodyHex: 0xf4f6f9, // Iconic HK ivory-white manual LGV cab-over van
    accentHex: 0x222a36,
    stripeHex: 0x15803d, // Classic HK driving school green side livery stripe
    plateText: 'WK 7012',
    wheelRadiusM: 0.34,
    wheelWidthM: 0.22,
    groundClearanceM: 0.24,
    beltlineY: 1.19,
    cowlZ: -2.06,
    headerZ: -1.8,
    roofRearZ: 2.08,
    trunkRearZ: 2.28,
    roofWidthRatio: 0.91,
    isCabOver: true,
  },
  van_2a: {
    style: 'van',
    bodyHex: 0xdbe3ec, // Metallic silver automatic 2A LGV cab-over van
    accentHex: 0x222a36,
    stripeHex: 0x1d4ed8, // Subtle blue livery accent
    plateText: 'LG 2088',
    wheelRadiusM: 0.34,
    wheelWidthM: 0.22,
    groundClearanceM: 0.24,
    beltlineY: 1.19,
    cowlZ: -2.06,
    headerZ: -1.8,
    roofRearZ: 2.08,
    trunkRearZ: 2.28,
    roofWidthRatio: 0.91,
    isCabOver: true,
  },
};

const STEERING_WHEEL_RATIO = 14.0;

interface LoftStation {
  readonly z: number;
  readonly yBot: number;
  readonly yMid: number;
  readonly yTop: number;
  readonly hwBot: number;
  readonly hwMid: number;
  readonly hwTop: number;
}

function createLoftedHullGeometry(stations: readonly LoftStation[]): THREE.BufferGeometry {
  const ringOf = (s: LoftStation): readonly [number, number, number][] => [
    [-s.hwBot, s.yBot, s.z],
    [-s.hwMid, s.yMid, s.z],
    [-s.hwTop, s.yTop, s.z],
    [s.hwTop, s.yTop, s.z],
    [s.hwMid, s.yMid, s.z],
    [s.hwBot, s.yBot, s.z],
  ];

  const positions: number[] = [];
  const pushTri = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  const rings = stations.map(ringOf);
  const segCount = 6;

  for (let i = 0; i < rings.length - 1; i += 1) {
    const r0 = rings[i]!;
    const r1 = rings[i + 1]!;
    for (let j = 0; j < segCount; j += 1) {
      const next = (j + 1) % segCount;
      pushTri(r0[j]!, r1[j]!, r1[next]!);
      pushTri(r0[j]!, r1[next]!, r0[next]!);
    }
  }

  const first = rings[0]!;
  for (let j = 1; j < segCount - 1; j += 1) {
    pushTri(first[0]!, first[j]!, first[j + 1]!);
  }

  const last = rings[rings.length - 1]!;
  for (let j = 1; j < segCount - 1; j += 1) {
    pushTri(last[0]!, last[j + 1]!, last[j]!);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.85, hh * 0.85);
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/**
 * Creates a rounded-rectangle mirror screen geometry with horizontally flipped UVs
 * normalized to [0..1] so WebGLRenderTarget camera output maps cleanly inside rounded bezels.
 */
function createMirroredRoundedPlaneGeometry(
  width: number,
  height: number,
  radius: number,
): THREE.ShapeGeometry {
  const shape = createRoundedRectShape(width, height, radius);
  const geom = new THREE.ShapeGeometry(shape, 6);
  const pos = geom.attributes.position;
  const uv = geom.attributes.uv;
  if (pos && uv) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const u = 1 - (px / width + 0.5); // Mirrored horizontally!
      const v = py / height + 0.5;
      uv.setXY(i, u, v);
    }
    uv.needsUpdate = true;
  }
  return geom;
}

/**
 * Builds a smooth beveled rounded-rectangle housing (for mirrors, sun visors, airbag pad).
 */
function createRoundedHousingGeometry(
  width: number,
  height: number,
  depth: number,
  cornerRadius: number,
  bevel = 0.008,
): THREE.ExtrudeGeometry {
  const shape = createRoundedRectShape(width, height, cornerRadius);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.004, depth - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geom.translate(0, 0, -(depth - bevel * 2) * 0.5);
  return geom;
}

/**
 * Builds a smooth sculpted arched automotive instrument binnacle hood (no blocky boxes!).
 */
function createArchedBinnacleHoodGeometry(
  width: number,
  height: number,
  depth: number,
): THREE.ExtrudeGeometry {
  const hw = width * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(-hw, height * 0.45);
  s.quadraticCurveTo(-hw, height, -hw * 0.55, height);
  s.lineTo(hw * 0.55, height);
  s.quadraticCurveTo(hw, height, hw, height * 0.45);
  s.lineTo(hw, 0);
  // Hollow inner arch opening so recessed gauges sit deep under the brow!
  const wall = 0.022;
  s.lineTo(hw - wall, 0);
  s.lineTo(hw - wall, height * 0.45);
  s.quadraticCurveTo(hw - wall, height - wall, hw * 0.52, height - wall);
  s.lineTo(-hw * 0.52, height - wall);
  s.quadraticCurveTo(-hw + wall, height - wall, -hw + wall, height * 0.45);
  s.lineTo(-hw + wall, 0);
  s.closePath();

  const geom = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.006,
    bevelThickness: 0.006,
  });
  geom.translate(0, 0, -depth * 0.5);
  return geom;
}

/**
 * Builds a sweeping contoured automotive dashboard pad extruded across cabin width.
 */
function createContouredDashGeometry(
  width: number,
  height: number,
  depth: number,
): THREE.ExtrudeGeometry {
  // Side cross-section in (z, y) plane -> then rotate around Y so it spans across X
  const hd = depth * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hd, 0);
  s.lineTo(-hd, height * 0.72);
  s.quadraticCurveTo(-hd * 0.2, height * 1.04, hd * 0.68, height * 0.96);
  s.quadraticCurveTo(hd, height * 0.9, hd, height * 0.52);
  s.lineTo(hd * 0.78, 0);
  s.closePath();

  const geom = new THREE.ExtrudeGeometry(s, {
    depth: width,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  // Extrude runs along +Z; center and rotate so shape X -> local Z, shape Y -> local Y, extrude -> local X
  geom.translate(0, 0, -width * 0.5);
  geom.rotateY(-Math.PI / 2);
  return geom;
}

function createSpanningBeam(
  start: THREE.Vector3,
  end: THREE.Vector3,
  widthX: number,
  depthZ: number,
  material: THREE.Material,
  trackGeom: <T extends THREE.BufferGeometry>(g: T) => T,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(dir.length(), 0.01);
  const geom = trackGeom(new THREE.BoxGeometry(widthX, len, depthZ));
  const mesh = new THREE.Mesh(geom, material);
  mesh.position.addVectors(start, end).multiplyScalar(0.5);
  const up = new THREE.Vector3(0, 1, 0);
  mesh.quaternion.setFromUnitVectors(up, dir.normalize());
  return mesh;
}

function createQuadGeometry(
  bl: THREE.Vector3,
  br: THREE.Vector3,
  tr: THREE.Vector3,
  tl: THREE.Vector3,
): THREE.BufferGeometry {
  const positions = new Float32Array([
    bl.x, bl.y, bl.z,
    br.x, br.y, br.z,
    tr.x, tr.y, tr.z,
    bl.x, bl.y, bl.z,
    tr.x, tr.y, tr.z,
    tl.x, tl.y, tl.z,
  ]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.computeVertexNormals();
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

interface DashClusterController {
  readonly texture: THREE.CanvasTexture | null;
  update(params: {
    speedKph: number;
    engineRpm: number;
    redlineRpm: number;
    gear: GearPosition;
    handbrakeEngaged: boolean;
    leftBlink: boolean;
    rightBlink: boolean;
  }): void;
  dispose(): void;
}

/**
 * High-resolution 512x256 realistic dual-dial automotive instrument cluster
 * (analog Speedometer + analog Tachometer with glowing needles + center TFT + telltales).
 */
function createDashClusterController(): DashClusterController {
  const created = createSafeCanvas(512, 256);
  if (!created) {
    return {
      texture: null,
      update() {},
      dispose() {},
    };
  }

  const { canvas, ctx } = created;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  let lastKey = '';

  const drawDial = (opts: {
    cx: number;
    cy: number;
    r: number;
    maxVal: number;
    majorStep: number;
    value: number;
    unit: string;
    redlineFrom?: number;
    labelDivisor?: number;
  }) => {
    const startAng = Math.PI * 0.78;
    const endAng = Math.PI * 2.22;
    const sweep = endAng - startAng;

    // Metallic outer chrome ring + recessed dial well
    const ringGrad = ctx.createLinearGradient(opts.cx - opts.r, opts.cy - opts.r, opts.cx + opts.r, opts.cy + opts.r);
    ringGrad.addColorStop(0, '#94a3b8');
    ringGrad.addColorStop(0.5, '#334155');
    ringGrad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = '#070a10';
    ctx.beginPath();
    ctx.arc(opts.cx, opts.cy, opts.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ringGrad;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Subtle inner backlit ring
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(opts.cx, opts.cy, opts.r - 6, startAng, endAng);
    ctx.stroke();

    // Graduated major & minor tick marks
    const minorStep = opts.majorStep * 0.5;
    for (let v = 0; v <= opts.maxVal + 1e-4; v += minorStep) {
      const frac = v / opts.maxVal;
      const ang = startAng + frac * sweep;
      const isMajor = Math.abs(v % opts.majorStep) < 1e-3;
      const isRed = opts.redlineFrom !== undefined && v >= opts.redlineFrom;
      const rOut = opts.r - 8;
      const rIn = rOut - (isMajor ? 13 : 7);

      ctx.strokeStyle = isRed ? '#ef4444' : isMajor ? '#f1f5f9' : '#64748b';
      ctx.lineWidth = isMajor ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(opts.cx + Math.cos(ang) * rIn, opts.cy + Math.sin(ang) * rIn);
      ctx.lineTo(opts.cx + Math.cos(ang) * rOut, opts.cy + Math.sin(ang) * rOut);
      ctx.stroke();

      if (isMajor) {
        const rTxt = opts.r - 30;
        const label = String(Math.round(v / (opts.labelDivisor ?? 1)));
        ctx.fillStyle = isRed ? '#f87171' : '#e2e8f0';
        ctx.font = '700 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, opts.cx + Math.cos(ang) * rTxt, opts.cy + Math.sin(ang) * rTxt);
      }
    }

    // Unit caption
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(opts.unit, opts.cx, opts.cy + 34);

    // Glowing red automotive pointer needle
    const clampedFrac = Math.min(1, Math.max(0, opts.value / opts.maxVal));
    const needleAng = startAng + clampedFrac * sweep;
    ctx.save();
    ctx.translate(opts.cx, opts.cy);
    ctx.rotate(needleAng);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(-14, -2.5);
    ctx.lineTo(opts.r - 14, -1);
    ctx.lineTo(opts.r - 14, 1);
    ctx.lineTo(-14, 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Brushed center needle cap
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(opts.cx, opts.cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  const redraw = (params: {
    speedKph: number;
    engineRpm: number;
    redlineRpm: number;
    gear: GearPosition;
    handbrakeEngaged: boolean;
    leftBlink: boolean;
    rightBlink: boolean;
  }) => {
    const speedBucket = Math.round(Math.max(0, params.speedKph) * 2);
    const rpmBucket = Math.round(params.engineRpm / 100);
    const key = `${speedBucket}|${rpmBucket}|${params.gear}|${params.handbrakeEngaged ? 1 : 0}|${params.leftBlink ? 1 : 0}|${params.rightBlink ? 1 : 0}`;
    if (key === lastKey) {
      return;
    }
    lastKey = key;

    // Deep glossy instrument cluster backplate
    ctx.fillStyle = '#06090f';
    ctx.fillRect(0, 0, 512, 256);

    // Left Analog Speedometer (0-140 km/h) & Right Analog Tachometer (0-7000 RPM)
    drawDial({
      cx: 112,
      cy: 136,
      r: 86,
      maxVal: 140,
      majorStep: 20,
      value: params.speedKph,
      unit: 'km/h',
    });
    drawDial({
      cx: 400,
      cy: 136,
      r: 86,
      maxVal: 7000,
      majorStep: 1000,
      labelDivisor: 1000,
      redlineFrom: Math.min(6000, params.redlineRpm),
      value: params.engineRpm,
      unit: 'x1000 RPM',
    });

    // Center Multi-Function TFT LCD panel
    ctx.fillStyle = '#0c1320';
    ctx.beginPath();
    ctx.roundRect(208, 62, 96, 136, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Digital speed + gear inside center TFT
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 32px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.round(Math.max(0, params.speedKph))), 256, 102);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 11px sans-serif';
    ctx.fillText('km/h', 256, 124);

    // Gear pill inside center TFT
    ctx.fillStyle = params.gear === 'R' ? '#f59e0b' : '#0284c7';
    ctx.beginPath();
    ctx.roundRect(232, 138, 48, 36, 6);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 24px sans-serif';
    ctx.fillText(params.gear, 256, 158);

    // Odometer / trip line
    ctx.fillStyle = '#64748b';
    ctx.font = '600 10px monospace';
    ctx.fillText('PART B · 0042km', 256, 187);

    // Top telltale row: Left blinker, Red (P) Handbrake lamp, Right blinker
    ctx.fillStyle = params.leftBlink ? '#22c55e' : '#182230';
    ctx.font = '900 24px sans-serif';
    ctx.fillText('◀', 210, 34);

    ctx.fillStyle = params.rightBlink ? '#22c55e' : '#182230';
    ctx.fillText('▶', 302, 34);

    if (params.handbrakeEngaged) {
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.roundRect(232, 20, 48, 26, 5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 16px sans-serif';
      ctx.fillText('(P)', 256, 34);
    } else {
      ctx.fillStyle = '#182230';
      ctx.font = '700 15px sans-serif';
      ctx.fillText('(P)', 256, 34);
    }

    // Bottom subtle fuel & engine temp bar indicators
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(216, 214, 34, 4);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(262, 214, 34, 4);

    texture.needsUpdate = true;
  };

  redraw({
    speedKph: 0,
    engineRpm: 750,
    redlineRpm: 6200,
    gear: 'D',
    handbrakeEngaged: true,
    leftBlink: false,
    rightBlink: false,
  });

  return {
    texture,
    update: redraw,
    dispose() {
      texture.dispose();
    },
  };
}

/**
 * Builds an automotive-grade PBR clearcoat exterior + sculpted enclosed RHD cockpit interior
 * matching exact PHASE1_VEHICLE_SPECS dimensions in ground-referenced local coordinates:
 * - Origin: (x=0 centerline, y=0 tire contact plane, z=0 geometric length midpoint)
 * - +X = Right (Hong Kong RHD driver side), +Y = Up, -Z = Forward.
 */
export function buildVehicleRig(specId: VehicleArchetypeId): VehicleRigHandle {
  const spec = PHASE1_VEHICLE_SPECS[specId];
  const style = ARCHETYPE_STYLES[specId];

  const root = new THREE.Group();
  root.name = `vehicle_rig_${specId}`;

  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = 'vehicle_exterior';
  root.add(exteriorGroup);

  const exteriorFrontGlazingGroup = new THREE.Group();
  exteriorFrontGlazingGroup.name = 'vehicle_exterior_front_glazing';
  exteriorGroup.add(exteriorFrontGlazingGroup);

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'vehicle_cockpit_rhd';
  root.add(cockpitGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture | null>(t: T): T => {
    if (t) {
      textures.push(t);
    }
    return t;
  };

  // ============================================================================
  // Shared PBR Materials (Clearcoat Exterior Paint + Leather-Grain Interior)
  // ============================================================================
  const leatherBumpTex = trackTex(createLeatherGrainBumpTexture(8, 8));
  const centerConsoleTex = trackTex(createCenterConsoleTexture());

  const bodyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: style.bodyHex,
      roughness: 0.24,
      metalness: 0.32,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.15,
    }),
  );
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: style.accentHex,
      roughness: 0.62,
      metalness: 0.18,
    }),
  );
  const darkCladdingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x181d25,
      roughness: 0.82,
      metalness: 0.08,
    }),
  );
  const grilleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0e131b,
      roughness: 0.55,
      metalness: 0.3,
    }),
  );
  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.16,
      metalness: 0.92,
      envMapIntensity: 1.3,
    }),
  );
  const brushedAluminumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xaab6c4,
      roughness: 0.34,
      metalness: 0.72,
      envMapIntensity: 1.0,
    }),
  );
  const exteriorGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x122236,
      roughness: 0.06,
      metalness: 0.25,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.5,
      side: THREE.DoubleSide,
    }),
  );
  const rearGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x152840,
      roughness: 0.07,
      metalness: 0.25,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 1.4,
      side: THREE.DoubleSide,
    }),
  );
  const vanRoofRibMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.45, metalness: 0.2 }),
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x151920, roughness: 0.9, metalness: 0.04 }),
  );
  const alloyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dfe6,
      roughness: 0.22,
      metalness: 0.86,
      envMapIntensity: 1.25,
    }),
  );
  const brakeDiscMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4, metalness: 0.8 }),
  );
  const brakeCaliperMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.38, metalness: 0.35 }),
  );
  const headlightMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xfefce8,
      emissive: 0xfef08a,
      emissiveIntensity: 0.6,
      roughness: 0.08,
      clearcoat: 1.0,
    }),
  );
  const brakeLightMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x991b1b,
      emissive: 0xef4444,
      emissiveIntensity: 0.3,
      roughness: 0.16,
      clearcoat: 0.85,
    }),
  );
  const reverseLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    }),
  );
  const leftSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x92400e,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.0,
      roughness: 0.22,
    }),
  );
  const rightSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x92400e,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.0,
      roughness: 0.22,
    }),
  );

  // Tactile leather-grain cockpit interior materials
  const dashLeatherMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a313d,
      roughness: 0.72,
      metalness: 0.06,
      bumpMap: leatherBumpTex,
      bumpScale: 0.004,
      envMapIntensity: 0.55,
    }),
  );
  const doorLeatherMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x323b49,
      roughness: 0.74,
      metalness: 0.05,
      bumpMap: leatherBumpTex,
      bumpScale: 0.003,
      envMapIntensity: 0.5,
    }),
  );
  const interiorFloorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e242e, roughness: 0.92, metalness: 0.02 }),
  );
  const interiorHeadlinerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xadb6c2,
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );
  const interiorSeatMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x384354,
      roughness: 0.84,
      metalness: 0.04,
      bumpMap: leatherBumpTex,
      bumpScale: 0.003,
    }),
  );
  const steerLeatherMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e242e,
      roughness: 0.52,
      metalness: 0.08,
      bumpMap: leatherBumpTex,
      bumpScale: 0.005,
      envMapIntensity: 0.75,
    }),
  );
  const mirrorBezelMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1b212b,
      roughness: 0.28,
      metalness: 0.18,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.9,
    }),
  );
  const wiperBlackMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x11151c, roughness: 0.62, metalness: 0.25 }),
  );
  const steerMarkerMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 }),
  );

  const halfW = spec.widthM * 0.5;
  const halfL = spec.lengthM * 0.5;
  const gc = style.groundClearanceM;
  const beltY = style.beltlineY;
  const roofY = spec.heightM;
  const roofHW = halfW * style.roofWidthRatio;
  const cowlZ = style.cowlZ;
  const headerZ = style.headerZ;
  const roofRearZ = style.roofRearZ;
  const trunkRearZ = style.trunkRearZ;

  // ============================================================================
  // 1. 1-Draw-Call Radial AO Contact Shadow Quad (Works on ALL GPU tiers!)
  // ============================================================================
  const shadowTex = trackTex(createContactShadowTexture());
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: shadowTex ? 0xffffff : 0x0b0f19,
      map: shadowTex,
      transparent: true,
      opacity: shadowTex ? 0.94 : 0.4,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  const shadowGeom = trackGeom(
    new THREE.PlaneGeometry(spec.widthM + 0.64, spec.lengthM + 0.74),
  );
  shadowGeom.rotateX(-Math.PI / 2);
  const contactShadowMesh = new THREE.Mesh(shadowGeom, shadowMat);
  contactShadowMesh.name = 'vehicle_ao_contact_shadow';
  contactShadowMesh.position.set(0, 0.017, 0);
  contactShadowMesh.renderOrder = 1;
  exteriorGroup.add(contactShadowMesh);

  // ============================================================================
  // 2. Sculpted Tapered Clearcoat Exterior Body Shell
  // ============================================================================
  const noseStartZ = -halfL;
  const noseBumperY = gc + (beltY - gc) * (style.isCabOver ? 0.58 : 0.48);
  const noseHoodFrontY = gc + (beltY - gc) * (style.isCabOver ? 0.86 : 0.74);
  const noseStations: LoftStation[] = style.isCabOver
    ? [
        { z: noseStartZ, yBot: gc + 0.04, yMid: noseBumperY, yTop: noseHoodFrontY * 0.94, hwBot: halfW * 0.91, hwMid: halfW * 0.96, hwTop: halfW * 0.92 },
        { z: noseStartZ + 0.16, yBot: gc, yMid: noseBumperY + 0.06, yTop: beltY - 0.05, hwBot: halfW * 0.96, hwMid: halfW, hwTop: halfW * 0.96 },
        { z: cowlZ + 0.04, yBot: gc, yMid: beltY - 0.08, yTop: beltY, hwBot: halfW * 0.96, hwMid: halfW, hwTop: halfW * 0.95 },
      ]
    : [
        { z: noseStartZ, yBot: gc + 0.05, yMid: noseBumperY, yTop: noseHoodFrontY * 0.88, hwBot: halfW * 0.84, hwMid: halfW * 0.91, hwTop: halfW * 0.82 },
        { z: noseStartZ + 0.24, yBot: gc, yMid: noseHoodFrontY * 0.96, yTop: noseHoodFrontY + 0.03, hwBot: halfW * 0.94, hwMid: halfW * 0.99, hwTop: halfW * 0.9 },
        { z: cowlZ + 0.04, yBot: gc, yMid: beltY - 0.07, yTop: beltY, hwBot: halfW * 0.96, hwMid: halfW, hwTop: halfW * 0.94 },
      ];
  const frontNoseMesh = new THREE.Mesh(trackGeom(createLoftedHullGeometry(noseStations)), bodyMat);
  frontNoseMesh.castShadow = true;
  frontNoseMesh.receiveShadow = true;
  exteriorGroup.add(frontNoseMesh);

  const rearEndZ = halfL;
  const rearTopY = style.style === 'sedan' ? beltY + 0.04 : beltY + 0.06;
  const rearStations: LoftStation[] =
    style.style === 'van'
      ? [
          { z: trunkRearZ - 0.14, yBot: gc, yMid: beltY, yTop: beltY + 0.04, hwBot: halfW * 0.96, hwMid: halfW, hwTop: halfW * 0.95 },
          { z: rearEndZ - 0.12, yBot: gc, yMid: beltY - 0.02, yTop: beltY + 0.02, hwBot: halfW * 0.95, hwMid: halfW * 0.98, hwTop: halfW * 0.94 },
          { z: rearEndZ, yBot: gc + 0.05, yMid: beltY - 0.06, yTop: beltY - 0.04, hwBot: halfW * 0.9, hwMid: halfW * 0.94, hwTop: halfW * 0.9 },
        ]
      : [
          { z: trunkRearZ - 0.25, yBot: gc, yMid: beltY - 0.06, yTop: rearTopY, hwBot: halfW * 0.96, hwMid: halfW, hwTop: halfW * 0.93 },
          { z: rearEndZ - 0.22, yBot: gc, yMid: beltY - 0.05, yTop: rearTopY - 0.04, hwBot: halfW * 0.94, hwMid: halfW * 0.98, hwTop: halfW * 0.89 },
          { z: rearEndZ, yBot: gc + 0.06, yMid: beltY - 0.12, yTop: rearTopY - 0.11, hwBot: halfW * 0.85, hwMid: halfW * 0.91, hwTop: halfW * 0.83 },
        ];
  const rearDeckMesh = new THREE.Mesh(trackGeom(createLoftedHullGeometry(rearStations)), bodyMat);
  rearDeckMesh.castShadow = true;
  rearDeckMesh.receiveShadow = true;
  exteriorGroup.add(rearDeckMesh);

  // Left & right exterior body flanks
  const flankStartZ = cowlZ;
  const flankEndZ = trunkRearZ;
  const flankLen = Math.max(0.4, flankEndZ - flankStartZ);
  const flankCenterZ = (flankStartZ + flankEndZ) * 0.5;
  const flankH = beltY - gc;
  const flankThickness = 0.095;

  const sideLowerGeom = trackGeom(new THREE.BoxGeometry(flankThickness, flankH * 0.62, flankLen));
  const sideUpperGeom = trackGeom(new THREE.BoxGeometry(flankThickness * 0.92, flankH * 0.42, flankLen));
  const rockerGeom = trackGeom(new THREE.BoxGeometry(0.06, 0.11, flankLen + 0.3));
  const extHandleGeom = trackGeom(new THREE.BoxGeometry(0.025, 0.03, 0.14));

  for (const side of [-1, 1]) {
    const outerX = side * (halfW - flankThickness * 0.5);
    const lowerFlank = new THREE.Mesh(sideLowerGeom, bodyMat);
    lowerFlank.position.set(outerX, gc + flankH * 0.31, flankCenterZ);
    lowerFlank.castShadow = true;
    lowerFlank.receiveShadow = true;

    const upperFlank = new THREE.Mesh(sideUpperGeom, bodyMat);
    upperFlank.position.set(side * (halfW - flankThickness * 0.6), gc + flankH * 0.8, flankCenterZ);
    upperFlank.rotation.z = side * 0.08;
    upperFlank.castShadow = true;

    const rocker = new THREE.Mesh(rockerGeom, darkCladdingMat);
    rocker.position.set(side * (halfW - 0.03), gc + 0.055, flankCenterZ);

    // Chrome exterior door handle
    const extHandle = new THREE.Mesh(extHandleGeom, chromeMat);
    extHandle.position.set(side * (halfW + 0.002), beltY - 0.11, style.isCabOver ? -0.95 : -0.05);

    exteriorGroup.add(lowerFlank, upperFlank, rocker, extHandle);

    if (style.stripeHex !== undefined) {
      const stripeMat = trackMat(
        new THREE.MeshStandardMaterial({ color: style.stripeHex, roughness: 0.4, metalness: 0.12 }),
      );
      const stripeGeom = trackGeom(new THREE.BoxGeometry(0.015, 0.16, spec.lengthM * 0.72));
      const stripe = new THREE.Mesh(stripeGeom, stripeMat);
      stripe.position.set(side * (halfW + 0.004), gc + flankH * 0.38, 0.2);
      exteriorGroup.add(stripe);
    }
  }

  const underbodyGeom = trackGeom(
    new THREE.BoxGeometry(spec.widthM * 0.92, 0.08, spec.lengthM * 0.88),
  );
  const underbodyMesh = new THREE.Mesh(underbodyGeom, darkCladdingMat);
  underbodyMesh.position.set(0, gc + 0.04, 0);
  exteriorGroup.add(underbodyMesh);

  // Bumpers, grille & chrome accent
  const frontBumperGeom = trackGeom(new THREE.BoxGeometry(spec.widthM * 0.94, 0.22, 0.18));
  const frontBumper = new THREE.Mesh(frontBumperGeom, darkCladdingMat);
  frontBumper.position.set(0, gc + 0.11, -halfL + 0.09);

  const grilleW = spec.widthM * (style.isCabOver ? 0.56 : 0.48);
  const grilleH = style.isCabOver ? 0.24 : 0.19;
  const grilleGeom = trackGeom(new THREE.BoxGeometry(grilleW, grilleH, 0.06));
  const frontGrille = new THREE.Mesh(grilleGeom, grilleMat);
  frontGrille.position.set(0, gc + 0.36, -halfL + 0.04);

  const grilleBarGeom = trackGeom(new THREE.BoxGeometry(grilleW * 0.94, 0.025, 0.07));
  const grilleBar = new THREE.Mesh(grilleBarGeom, chromeMat);
  grilleBar.position.set(0, gc + 0.39, -halfL + 0.042);

  const rearBumperGeom = trackGeom(new THREE.BoxGeometry(spec.widthM * 0.94, 0.23, 0.18));
  const rearBumper = new THREE.Mesh(rearBumperGeom, darkCladdingMat);
  rearBumper.position.set(0, gc + 0.115, halfL - 0.09);

  exteriorGroup.add(frontBumper, frontGrille, grilleBar, rearBumper);

  // Sculpted exterior roof crown
  const roofStations: LoftStation[] = [
    { z: headerZ, yBot: roofY - 0.09, yMid: roofY - 0.05, yTop: roofY - 0.02, hwBot: roofHW, hwMid: roofHW * 0.97, hwTop: roofHW * 0.86 },
    { z: headerZ + 0.35, yBot: roofY - 0.08, yMid: roofY - 0.03, yTop: roofY, hwBot: roofHW * 1.01, hwMid: roofHW * 0.98, hwTop: roofHW * 0.88 },
    { z: roofRearZ - 0.22, yBot: roofY - 0.08, yMid: roofY - 0.03, yTop: roofY, hwBot: roofHW, hwMid: roofHW * 0.97, hwTop: roofHW * 0.87 },
    { z: roofRearZ + 0.08, yBot: roofY - 0.1, yMid: roofY - 0.05, yTop: roofY - 0.02, hwBot: roofHW * 0.97, hwMid: roofHW * 0.93, hwTop: roofHW * 0.82 },
  ];
  const roofCrownMesh = new THREE.Mesh(trackGeom(createLoftedHullGeometry(roofStations)), bodyMat);
  roofCrownMesh.castShadow = true;
  roofCrownMesh.receiveShadow = true;
  exteriorGroup.add(roofCrownMesh);

  if (style.style === 'suv') {
    const railGeom = trackGeom(new THREE.BoxGeometry(0.05, 0.055, roofRearZ - headerZ - 0.25));
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeom, brushedAluminumMat);
      rail.position.set(side * (roofHW * 0.82), roofY + 0.02, (headerZ + roofRearZ) * 0.5);
      exteriorGroup.add(rail);
    }
  } else if (style.style === 'van') {
    const ribGeom = trackGeom(new THREE.BoxGeometry(0.055, 0.016, roofRearZ - headerZ - 0.36));
    for (const rx of [-0.44, -0.15, 0.15, 0.44]) {
      const rib = new THREE.Mesh(ribGeom, vanRoofRibMat);
      rib.position.set(rx, roofY + 0.004, (headerZ + roofRearZ) * 0.5);
      exteriorGroup.add(rib);
    }
  } else {
    const sunroofGeom = trackGeom(
      new THREE.PlaneGeometry(roofHW * 1.15, (roofRearZ - headerZ) * 0.42),
    );
    sunroofGeom.rotateX(-Math.PI / 2);
    const sunroof = new THREE.Mesh(sunroofGeom, exteriorGlassMat);
    sunroof.position.set(0, roofY + 0.004, headerZ + (roofRearZ - headerZ) * 0.38);
    exteriorGroup.add(sunroof);
  }

  if (style.style === 'hatchback' || style.style === 'suv') {
    const spoilerGeom = trackGeom(new THREE.BoxGeometry(roofHW * 1.88, 0.055, 0.16));
    const spoiler = new THREE.Mesh(spoilerGeom, trimMat);
    spoiler.position.set(0, roofY - 0.04, roofRearZ + 0.08);
    exteriorGroup.add(spoiler);
  }

  // Exterior pillars & recessed reflective glass
  const beltHW = halfW * 0.95;
  const roofBottomY = roofY - 0.08;
  const bPillarZ = style.isCabOver ? -0.68 : 0.28;

  for (const side of [-1, 1]) {
    const aBot = new THREE.Vector3(side * beltHW, beltY - 0.02, cowlZ + 0.04);
    const aTop = new THREE.Vector3(side * roofHW, roofBottomY, headerZ + 0.02);
    exteriorFrontGlazingGroup.add(createSpanningBeam(aBot, aTop, 0.052, 0.058, bodyMat, trackGeom));

    const bBot = new THREE.Vector3(side * beltHW, beltY - 0.02, bPillarZ);
    const bTop = new THREE.Vector3(side * roofHW, roofBottomY, bPillarZ + 0.04);
    exteriorGroup.add(createSpanningBeam(bBot, bTop, 0.055, 0.085, trimMat, trackGeom));

    const cBot = new THREE.Vector3(side * beltHW, beltY - 0.02, trunkRearZ - 0.04);
    const cTop = new THREE.Vector3(side * roofHW, roofBottomY, roofRearZ + 0.02);
    exteriorGroup.add(createSpanningBeam(cBot, cTop, 0.075, 0.14, bodyMat, trackGeom));
  }

  if (style.isCabOver) {
    const midWindowEndZ = 0.72;
    const upperH = roofBottomY - beltY;
    for (const side of [-1, 1]) {
      const gBL = new THREE.Vector3(side * (beltHW - 0.02), beltY + 0.02, bPillarZ + 0.04);
      const gBR = new THREE.Vector3(side * (beltHW - 0.02), beltY + 0.02, midWindowEndZ);
      const gTR = new THREE.Vector3(side * (roofHW - 0.02), roofBottomY - 0.02, midWindowEndZ);
      const gTL = new THREE.Vector3(side * (roofHW - 0.02), roofBottomY - 0.02, bPillarZ + 0.04);
      const midGlass = new THREE.Mesh(
        trackGeom(side > 0 ? createQuadGeometry(gBL, gBR, gTR, gTL) : createQuadGeometry(gBR, gBL, gTL, gTR)),
        exteriorGlassMat,
      );
      exteriorFrontGlazingGroup.add(midGlass);

      const cargoLen = trunkRearZ - midWindowEndZ;
      const cargoGeom = trackGeom(new THREE.BoxGeometry(0.08, upperH + 0.04, cargoLen));
      const cargoWall = new THREE.Mesh(cargoGeom, bodyMat);
      cargoWall.position.set(
        side * ((beltHW + roofHW) * 0.5 - 0.03),
        beltY + upperH * 0.5,
        midWindowEndZ + cargoLen * 0.5,
      );
      cargoWall.rotation.z = side * 0.09;
      cargoWall.castShadow = true;
      exteriorGroup.add(cargoWall);
    }
  } else {
    for (const side of [-1, 1]) {
      const qBL = new THREE.Vector3(side * (beltHW - 0.025), beltY + 0.01, bPillarZ + 0.04);
      const qBR = new THREE.Vector3(side * (beltHW - 0.025), beltY + 0.01, trunkRearZ - 0.06);
      const qTR = new THREE.Vector3(side * (roofHW - 0.025), roofBottomY - 0.01, roofRearZ);
      const qTL = new THREE.Vector3(side * (roofHW - 0.025), roofBottomY - 0.01, bPillarZ + 0.04);
      const rearSideGlass = new THREE.Mesh(
        trackGeom(side > 0 ? createQuadGeometry(qBL, qBR, qTR, qTL) : createQuadGeometry(qBR, qBL, qTL, qTR)),
        exteriorGlassMat,
      );
      exteriorFrontGlazingGroup.add(rearSideGlass);
    }
  }

  // Rear window glass + rear wiper blade
  const rBL = new THREE.Vector3(-(beltHW - 0.06), beltY + 0.03, trunkRearZ - 0.02);
  const rBR = new THREE.Vector3(beltHW - 0.06, beltY + 0.03, trunkRearZ - 0.02);
  const rTR = new THREE.Vector3(roofHW - 0.06, roofBottomY - 0.01, roofRearZ + 0.02);
  const rTL = new THREE.Vector3(-(roofHW - 0.06), roofBottomY - 0.01, roofRearZ + 0.02);
  const rearGlassMesh = new THREE.Mesh(
    trackGeom(createQuadGeometry(rBL, rBR, rTR, rTL)),
    rearGlassMat,
  );
  exteriorGroup.add(rearGlassMesh);

  const wBL = new THREE.Vector3(-(beltHW - 0.03), beltY, cowlZ + 0.04);
  const wBR = new THREE.Vector3(beltHW - 0.03, beltY, cowlZ + 0.04);
  const wTR = new THREE.Vector3(roofHW - 0.03, roofBottomY, headerZ + 0.02);
  const wTL = new THREE.Vector3(-(roofHW - 0.03), roofBottomY, headerZ + 0.02);
  const frontWindshieldExt = new THREE.Mesh(
    trackGeom(createQuadGeometry(wBR, wBL, wTL, wTR)),
    exteriorGlassMat,
  );
  exteriorFrontGlazingGroup.add(frontWindshieldExt);

  for (const side of [-1, 1]) {
    const fBL = new THREE.Vector3(side * (beltHW - 0.025), beltY + 0.01, cowlZ + 0.08);
    const fBR = new THREE.Vector3(side * (beltHW - 0.025), beltY + 0.01, bPillarZ - 0.03);
    const fTR = new THREE.Vector3(side * (roofHW - 0.025), roofBottomY - 0.01, bPillarZ + 0.01);
    const fTL = new THREE.Vector3(side * (roofHW - 0.025), roofBottomY - 0.01, headerZ + 0.04);
    const frontSideGlass = new THREE.Mesh(
      trackGeom(side > 0 ? createQuadGeometry(fBL, fBR, fTR, fTL) : createQuadGeometry(fBR, fBL, fTL, fTR)),
      exteriorGlassMat,
    );
    exteriorFrontGlazingGroup.add(frontSideGlass);
  }

  // ============================================================================
  // 3. Lamps, Authentic HK Number Plates & Iconic "學" Learner Plates
  // ============================================================================
  const hlGeom = trackGeom(new THREE.BoxGeometry(0.32, 0.14, 0.08));
  const tlGeom = trackGeom(new THREE.BoxGeometry(0.36, 0.14, 0.07));
  const revGeom = trackGeom(new THREE.BoxGeometry(0.15, 0.11, 0.075));
  const sigGeom = trackGeom(new THREE.BoxGeometry(0.14, 0.11, 0.08));
  const frontLampY = gc + (beltY - gc) * (style.isCabOver ? 0.56 : 0.64);
  const rearLampY = gc + (beltY - gc) * 0.68;
  const frontZ = -halfL - 0.005;
  const rearZ = halfL + 0.005;

  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(side * (spec.widthM * 0.34), frontLampY, frontZ + 0.03);
    exteriorGroup.add(hl);

    const bl = new THREE.Mesh(tlGeom, brakeLightMat);
    bl.position.set(side * (spec.widthM * 0.33), rearLampY, rearZ - 0.03);
    exteriorGroup.add(bl);

    const rl = new THREE.Mesh(revGeom, reverseLightMat);
    rl.position.set(side * (spec.widthM * 0.17), rearLampY - 0.01, rearZ - 0.025);
    exteriorGroup.add(rl);

    const sigMat = side < 0 ? leftSignalMat : rightSignalMat;
    const sigF = new THREE.Mesh(sigGeom, sigMat);
    sigF.position.set(side * (spec.widthM * 0.43), frontLampY - 0.02, frontZ + 0.05);
    const sigR = new THREE.Mesh(sigGeom, sigMat);
    sigR.position.set(side * (spec.widthM * 0.43), rearLampY - 0.02, rearZ - 0.04);
    exteriorGroup.add(sigF, sigR);
  }

  const chmslGeom = trackGeom(new THREE.BoxGeometry(0.34, 0.035, 0.04));
  const chmsl = new THREE.Mesh(chmslGeom, brakeLightMat);
  chmsl.position.set(0, roofBottomY - 0.03, roofRearZ + 0.035);
  exteriorGroup.add(chmsl);

  const frontPlateTex = trackTex(createHkLicensePlateTexture(style.plateText, 'front_white'));
  const rearPlateTex = trackTex(createHkLicensePlateTexture(style.plateText, 'rear_yellow'));
  const learnerTex = trackTex(createHkLearnerPlateTexture());

  const frontPlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: frontPlateTex,
      roughness: 0.3,
      metalness: 0.12,
    }),
  );
  const rearPlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: rearPlateTex ? 0xffffff : 0xfacc15,
      map: rearPlateTex,
      roughness: 0.3,
      metalness: 0.12,
    }),
  );
  const learnerPlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: learnerTex,
      roughness: 0.38,
      metalness: 0.06,
    }),
  );

  const regPlateGeom = trackGeom(new THREE.PlaneGeometry(0.52, 0.115));
  const frontRegPlate = new THREE.Mesh(regPlateGeom, frontPlateMat);
  frontRegPlate.position.set(0, gc + 0.17, frontZ - 0.008);
  frontRegPlate.rotation.y = Math.PI;
  exteriorGroup.add(frontRegPlate);

  const rearRegPlate = new THREE.Mesh(regPlateGeom, rearPlateMat);
  rearRegPlate.position.set(0, gc + 0.34, rearZ + 0.008);
  exteriorGroup.add(rearRegPlate);

  const learnerPlateGeom = trackGeom(new THREE.BoxGeometry(0.22, 0.22, 0.016));
  const frontLearner = new THREE.Mesh(learnerPlateGeom, learnerPlateMat);
  frontLearner.position.set(spec.widthM * 0.24, gc + 0.29, frontZ - 0.012);
  const rearLearner = new THREE.Mesh(learnerPlateGeom, learnerPlateMat);
  rearLearner.position.set(-spec.widthM * 0.24, gc + 0.42, rearZ + 0.012);
  exteriorGroup.add(frontLearner, rearLearner);

  // Aerodynamic rounded exterior mirror caps (hidden in cockpit mode)
  const extMirrorCapGeom = trackGeom(createRoundedHousingGeometry(0.19, 0.11, 0.08, 0.032, 0.01));
  const extMirrorStalkGeom = trackGeom(new THREE.BoxGeometry(0.1, 0.036, 0.045));
  const extMirrorY = beltY + 0.13;
  const extMirrorZ = cowlZ + 0.2;
  for (const side of [-1, 1]) {
    const cap = new THREE.Mesh(extMirrorCapGeom, bodyMat);
    cap.position.set(side * (halfW + 0.09), extMirrorY, extMirrorZ);
    const stalk = new THREE.Mesh(extMirrorStalkGeom, darkCladdingMat);
    stalk.position.set(side * (halfW + 0.02), extMirrorY - 0.03, extMirrorZ);
    exteriorFrontGlazingGroup.add(cap, stalk);
  }

  // ============================================================================
  // 4. Wheel Arches & Sculpted Wheels with Brake Discs + Calipers
  // ============================================================================
  const zFrontAxle = -halfL + spec.frontOverhangM;
  const zRearAxle = zFrontAxle + spec.wheelbaseM;
  const halfTrack = spec.trackWidthM * 0.5;
  const wheelY = style.wheelRadiusM;

  const wheelWellGeom = trackGeom(
    new THREE.CylinderGeometry(
      style.wheelRadiusM + 0.055,
      style.wheelRadiusM + 0.055,
      style.wheelWidthM + 0.02,
      16,
      1,
      false,
      0,
      Math.PI,
    ),
  );
  wheelWellGeom.rotateZ(Math.PI / 2);
  wheelWellGeom.rotateX(-Math.PI / 2);

  const archTrimGeom = trackGeom(
    new THREE.TorusGeometry(style.wheelRadiusM + 0.055, 0.03, 6, 16, Math.PI),
  );
  archTrimGeom.rotateY(Math.PI / 2);

  const tireGeom = trackGeom(
    new THREE.CylinderGeometry(style.wheelRadiusM, style.wheelRadiusM, style.wheelWidthM, 24),
  );
  tireGeom.rotateZ(Math.PI / 2);

  const rimOuterGeom = trackGeom(
    new THREE.CylinderGeometry(
      style.wheelRadiusM * 0.66,
      style.wheelRadiusM * 0.66,
      style.wheelWidthM + 0.012,
      18,
    ),
  );
  rimOuterGeom.rotateZ(Math.PI / 2);

  const brakeDiscGeom = trackGeom(
    new THREE.CylinderGeometry(
      style.wheelRadiusM * 0.48,
      style.wheelRadiusM * 0.48,
      style.wheelWidthM + 0.018,
      14,
    ),
  );
  brakeDiscGeom.rotateZ(Math.PI / 2);

  const hubCapGeom = trackGeom(
    new THREE.CylinderGeometry(
      style.wheelRadiusM * 0.2,
      style.wheelRadiusM * 0.2,
      style.wheelWidthM + 0.03,
      12,
    ),
  );
  hubCapGeom.rotateZ(Math.PI / 2);

  const spokeGeom = trackGeom(
    new THREE.BoxGeometry(style.wheelWidthM + 0.024, style.wheelRadiusM * 1.24, 0.034),
  );
  const caliperGeom = trackGeom(new THREE.BoxGeometry(0.06, 0.11, 0.075));

  const frontSteerPivots: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  const wheelSpinMeshes: THREE.Group[] = [];

  const wheelDefs: readonly { x: number; z: number; isFront: boolean; frontIdx?: 0 | 1 }[] = [
    { x: -halfTrack, z: zFrontAxle, isFront: true, frontIdx: 0 },
    { x: halfTrack, z: zFrontAxle, isFront: true, frontIdx: 1 },
    { x: -halfTrack, z: zRearAxle, isFront: false },
    { x: halfTrack, z: zRearAxle, isFront: false },
  ];

  for (const wd of wheelDefs) {
    const side = Math.sign(wd.x);

    const well = new THREE.Mesh(wheelWellGeom, darkCladdingMat);
    well.position.set(wd.x + side * 0.025, wheelY + 0.005, wd.z);
    exteriorGroup.add(well);

    const arch = new THREE.Mesh(archTrimGeom, darkCladdingMat);
    arch.position.set(side * (halfW - 0.01), wheelY, wd.z);
    exteriorGroup.add(arch);

    const spinGroup = new THREE.Group();
    const tireMesh = new THREE.Mesh(tireGeom, tireMat);
    tireMesh.castShadow = true;
    const rimOuter = new THREE.Mesh(rimOuterGeom, darkCladdingMat);
    const brakeDisc = new THREE.Mesh(brakeDiscGeom, brakeDiscMat);
    const hubCap = new THREE.Mesh(hubCapGeom, alloyMat);
    spinGroup.add(tireMesh, rimOuter, brakeDisc, hubCap);

    // 5-spoke machined alloy star pattern
    for (let s = 0; s < 5; s += 1) {
      const spoke = new THREE.Mesh(spokeGeom, alloyMat);
      spoke.rotation.x = (s * Math.PI) / 5;
      spinGroup.add(spoke);
    }
    wheelSpinMeshes.push(spinGroup);

    const caliper = new THREE.Mesh(caliperGeom, brakeCaliperMat);
    caliper.position.set(side * 0.04, 0.02, -0.09);

    if (wd.isFront && wd.frontIdx !== undefined) {
      const pivot = frontSteerPivots[wd.frontIdx];
      pivot.position.set(wd.x, wheelY, wd.z);
      pivot.add(spinGroup, caliper);
      exteriorGroup.add(pivot);
    } else {
      spinGroup.position.set(wd.x, wheelY, wd.z);
      caliper.position.set(wd.x + side * 0.04, wheelY + 0.02, wd.z - 0.09);
      exteriorGroup.add(spinGroup, caliper);
    }
  }

  enableMirrorVisibleRecursive(exteriorGroup);

  // ============================================================================
  // 5. Realistic Sculpted RHD Automotive Cockpit Interior (Zero Blocky Boxes!)
  // ============================================================================
  const eye = spec.driverEyeOffsetLocal;
  // Matches CockpitCameraController natural seat pullback (+0.12m) for realistic steering-wheel framing!
  const camRefZ = eye.z + 0.12;
  const cabinInnerHW = halfW - 0.08;
  const roofInnerHW = roofHW - 0.04;
  const headlinerY = roofY - 0.092;
  const dashTopY = Math.min(beltY + 0.01, eye.y - (style.isCabOver ? 0.34 : 0.25));
  const dashFrontZ = cowlZ + 0.04;
  const dashRearZ = camRefZ - (style.isCabOver ? 0.56 : 0.62);
  const dashDepth = Math.max(0.32, dashRearZ - dashFrontZ);
  const dashCenterZ = (dashFrontZ + dashRearZ) * 0.5;
  const cabinFloorY = style.isCabOver ? 0.78 : gc + 0.22;

  // 5a. Opaque Sealed Interior Floorpan + Firewall + Front/Rear Wheelhouse Covers
  const floorLen = trunkRearZ - dashFrontZ;
  const floorGeom = trackGeom(new THREE.BoxGeometry(cabinInnerHW * 2.02, 0.08, floorLen));
  const floorMesh = new THREE.Mesh(floorGeom, interiorFloorMat);
  floorMesh.position.set(0, cabinFloorY, dashFrontZ + floorLen * 0.5);
  cockpitGroup.add(floorMesh);

  const firewallH = dashTopY - cabinFloorY + 0.06;
  const firewallGeom = trackGeom(new THREE.BoxGeometry(cabinInnerHW * 2.04, firewallH, 0.14));
  const firewallMesh = new THREE.Mesh(firewallGeom, interiorFloorMat);
  firewallMesh.position.set(0, cabinFloorY + firewallH * 0.5, dashFrontZ + 0.08);
  cockpitGroup.add(firewallMesh);

  const kickPanelGeom = trackGeom(new THREE.BoxGeometry(0.28, 0.46, 0.65));
  const rearArchCoverGeom = trackGeom(new THREE.BoxGeometry(0.32, 0.46, 0.82));
  for (const side of [-1, 1]) {
    const kick = new THREE.Mesh(kickPanelGeom, interiorFloorMat);
    kick.position.set(side * (cabinInnerHW - 0.12), cabinFloorY + 0.23, dashFrontZ + 0.28);
    cockpitGroup.add(kick);

    const rearArch = new THREE.Mesh(rearArchCoverGeom, doorLeatherMat);
    rearArch.position.set(side * (cabinInnerHW - 0.14), cabinFloorY + 0.23, zRearAxle);
    cockpitGroup.add(rearArch);
  }

  // 5b. Sweeping Contoured Leather-Grain Dashboard + Brushed Aluminum Trim + Center Infotainment/HVAC
  const contouredDashGeom = trackGeom(
    createContouredDashGeometry(cabinInnerHW * 1.98, 0.24, dashDepth),
  );
  const contouredDash = new THREE.Mesh(contouredDashGeom, dashLeatherMat);
  contouredDash.position.set(0, dashTopY - 0.22, dashCenterZ);
  cockpitGroup.add(contouredDash);

  // Lower knee-bolster dashboard panel
  const dashLowerH = Math.max(0.16, dashTopY - 0.22 - cabinFloorY);
  const dashLowerGeom = trackGeom(
    new THREE.BoxGeometry(cabinInnerHW * 1.96, dashLowerH, dashDepth * 0.72),
  );
  const dashLower = new THREE.Mesh(dashLowerGeom, interiorFloorMat);
  dashLower.position.set(0, cabinFloorY + dashLowerH * 0.5, dashFrontZ + dashDepth * 0.34);
  cockpitGroup.add(dashLower);

  // Brushed aluminum horizontal accent inlay sweeping across dashboard
  const dashTrimGeom = trackGeom(new THREE.BoxGeometry(cabinInnerHW * 1.9, 0.016, 0.018));
  const dashTrim = new THREE.Mesh(dashTrimGeom, brushedAluminumMat);
  dashTrim.position.set(0, dashTopY - 0.115, dashRearZ + 0.005);
  cockpitGroup.add(dashTrim);

  // Driver-side & passenger-side circular chrome-ringed outer AC vents
  const ventOuterGeom = trackGeom(new THREE.TorusGeometry(0.036, 0.006, 8, 18));
  const ventCoreGeom = trackGeom(new THREE.CircleGeometry(0.033, 14));
  for (const side of [-1, 1]) {
    const vx = side * (cabinInnerHW - 0.11);
    const vy = dashTopY - 0.075;
    const vz = dashRearZ + 0.006;
    const vRing = new THREE.Mesh(ventOuterGeom, brushedAluminumMat);
    vRing.position.set(vx, vy, vz);
    const vCore = new THREE.Mesh(ventCoreGeom, grilleMat);
    vCore.position.set(vx, vy, vz - 0.002);
    cockpitGroup.add(vRing, vCore);
  }

  // Detailed angled center console stack (twin AC vents + HK infotainment map screen + HVAC dials)
  const centerBezelGeom = trackGeom(createRoundedHousingGeometry(0.34, 0.25, 0.055, 0.018, 0.006));
  const centerBezel = new THREE.Mesh(centerBezelGeom, mirrorBezelMat);
  centerBezel.position.set(-0.02, dashTopY - 0.1, dashRearZ + 0.012);
  centerBezel.rotation.x = -0.18;
  centerBezel.rotation.y = 0.08; // Subtly angled toward RHD driver!

  const centerPanelMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: centerConsoleTex ? 0xffffff : 0x0f172a,
      map: centerConsoleTex,
    }),
  );
  const centerPanel = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(0.31, 0.225)), centerPanelMat);
  centerPanel.position.set(0, 0, 0.029);
  centerBezel.add(centerPanel);
  cockpitGroup.add(centerBezel);

  // 5c. Sculpted Twin Windshield Wipers resting visibly along the lower windshield glass!
  const wiperArmGeom = trackGeom(new THREE.BoxGeometry(0.48, 0.013, 0.018));
  const wiperPivotGeom = trackGeom(new THREE.CylinderGeometry(0.014, 0.018, 0.032, 8));
  for (const [wx, rotY, rotZ] of [
    [0.24, 0.08, 0.04],
    [-0.26, 0.06, 0.035],
  ] as const) {
    const wiperPivot = new THREE.Mesh(wiperPivotGeom, wiperBlackMat);
    wiperPivot.position.set(wx + 0.22, dashTopY + 0.032, dashFrontZ - 0.02);
    const wiperBlade = new THREE.Mesh(wiperArmGeom, wiperBlackMat);
    wiperBlade.position.set(wx, dashTopY + 0.046, dashFrontZ - 0.025);
    wiperBlade.rotation.set(0, rotY, rotZ);
    cockpitGroup.add(wiperPivot, wiperBlade);
  }

  // 5d. Sculpted Arched Instrument Binnacle & Recessed Dual-Dial Automotive Gauge Cluster
  // Positioned cleanly behind the upper steering wheel rim so both analog dials + center TFT + (P) lamp are legible!
  const binnacleLift = style.isCabOver ? 0.055 : 0.022;
  const binnacleW = 0.36;
  const binnacleH = 0.145;
  const binnacleD = 0.14;
  const binnacleHoodGeom = trackGeom(createArchedBinnacleHoodGeometry(binnacleW, binnacleH, binnacleD));
  const binnacleHood = new THREE.Mesh(binnacleHoodGeom, dashLeatherMat);
  binnacleHood.position.set(eye.x, dashTopY - 0.032 + binnacleLift, dashRearZ - 0.01);
  cockpitGroup.add(binnacleHood);

  const dashCluster = createDashClusterController();
  const gaugeFaceMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: dashCluster.texture ? 0xffffff : 0x06090f,
      map: dashCluster.texture,
    }),
  );
  const gaugeFace = new THREE.Mesh(trackGeom(new THREE.PlaneGeometry(0.31, 0.125)), gaugeFaceMat);
  gaugeFace.position.set(eye.x, dashTopY + 0.034 + binnacleLift, dashRearZ - 0.012);
  gaugeFace.rotation.x = -0.08;
  cockpitGroup.add(gaugeFace);

  // 5e. Prominent Sculpted 3-Spoke Leather RHD Steering Wheel + Column Stalks
  // Framed right in lower-center foreground so the dual-dial gauges sit cleanly inside the upper rim!
  const steeringWheelMount = new THREE.Group();
  steeringWheelMount.position.set(
    eye.x,
    eye.y - (style.isCabOver ? 0.28 : 0.23),
    camRefZ - (style.isCabOver ? 0.42 : 0.43),
  );
  steeringWheelMount.rotation.x = style.isCabOver ? -0.34 : -0.18;
  cockpitGroup.add(steeringWheelMount);

  // Tapered steering column shroud + turn-signal (right, RHD!) & wiper (left) stalks
  const colGeom = trackGeom(new THREE.CylinderGeometry(0.052, 0.068, 0.24, 14));
  colGeom.rotateX(Math.PI / 2);
  const colMesh = new THREE.Mesh(colGeom, dashLeatherMat);
  colMesh.position.set(0, -0.01, -0.12);
  steeringWheelMount.add(colMesh);

  const stalkGeom = trackGeom(new THREE.CylinderGeometry(0.007, 0.009, 0.14, 8));
  stalkGeom.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    const stalk = new THREE.Mesh(stalkGeom, wiperBlackMat);
    stalk.position.set(side * 0.1, 0.015, -0.055);
    stalk.rotation.z = side * 0.16;
    steeringWheelMount.add(stalk);
  }

  const steeringWheelPivot = new THREE.Group();
  steeringWheelPivot.name = 'rhd_steering_wheel_pivot';
  steeringWheelMount.add(steeringWheelPivot);

  // Thick ergonomic leather rim + subtle silver inner bezel
  const wheelR = 0.168;
  const steerRimGeom = trackGeom(new THREE.TorusGeometry(wheelR, 0.018, 14, 36));
  const steerRim = new THREE.Mesh(steerRimGeom, steerLeatherMat);

  // Ergonomic 10-and-2 thumb bolsters on rim
  const bolsterGeom = trackGeom(new THREE.TorusGeometry(wheelR, 0.021, 10, 8, 0.36));
  const bolsterR = new THREE.Mesh(bolsterGeom, steerLeatherMat);
  bolsterR.rotation.z = 0.22;
  const bolsterL = new THREE.Mesh(bolsterGeom, steerLeatherMat);
  bolsterL.rotation.z = Math.PI - 0.58;

  // Sculpted rounded-trapezoid airbag center pad + metallic chrome ring emblem
  const airbagGeom = trackGeom(createRoundedHousingGeometry(0.115, 0.095, 0.044, 0.035, 0.01));
  const airbagPad = new THREE.Mesh(airbagGeom, dashLeatherMat);
  airbagPad.position.set(0, -0.012, 0.005);

  const emblemRingGeom = trackGeom(new THREE.TorusGeometry(0.021, 0.0035, 8, 20));
  const emblemRing = new THREE.Mesh(emblemRingGeom, chromeMat);
  emblemRing.position.set(0, -0.01, 0.028);

  // 3 sculpted brushed-aluminum & dark-trim spokes (leaving the ENTIRE top half open for the gauges!)
  const spokeSideGeom = trackGeom(new THREE.BoxGeometry(0.12, 0.028, 0.016));
  const spokeL = new THREE.Mesh(spokeSideGeom, brushedAluminumMat);
  spokeL.position.set(-0.095, -0.022, -0.003);
  spokeL.rotation.z = 0.14;
  const spokeR = new THREE.Mesh(spokeSideGeom, brushedAluminumMat);
  spokeR.position.set(0.095, -0.022, -0.003);
  spokeR.rotation.z = -0.14;

  const spokeBotGeom = trackGeom(new THREE.BoxGeometry(0.046, 0.12, 0.016));
  const spokeBot = new THREE.Mesh(spokeBotGeom, brushedAluminumMat);
  spokeBot.position.set(0, -0.098, -0.003);

  // Subtle crimson 12-o'clock top-center sport alignment ring (thin & refined, not a yellow brick!)
  const topBandGeom = trackGeom(new THREE.TorusGeometry(wheelR, 0.0195, 10, 6, 0.09));
  const topBand = new THREE.Mesh(topBandGeom, steerMarkerMat);
  topBand.rotation.z = Math.PI / 2 - 0.045;

  steeringWheelPivot.add(
    steerRim,
    bolsterL,
    bolsterR,
    airbagPad,
    emblemRing,
    spokeL,
    spokeR,
    spokeBot,
    topBand,
  );

  // 5f. Welded Slim Contoured A-Pillars, Headliner, Rounded Sun Visors & B/C-Pillars
  for (const side of [-1, 1]) {
    const aBase = new THREE.Vector3(side * (cabinInnerHW - 0.005), dashTopY - 0.02, dashFrontZ + 0.02);
    const aTop = new THREE.Vector3(side * roofInnerHW, headlinerY + 0.01, headerZ);
    cockpitGroup.add(createSpanningBeam(aBase, aTop, 0.04, 0.048, interiorHeadlinerMat, trackGeom));

    const railEnd = new THREE.Vector3(side * roofInnerHW, headlinerY + 0.01, roofRearZ);
    cockpitGroup.add(createSpanningBeam(aTop, railEnd, 0.06, 0.06, interiorHeadlinerMat, trackGeom));

    const bBase = new THREE.Vector3(side * (cabinInnerHW - 0.005), beltY - 0.02, bPillarZ);
    const bTop = new THREE.Vector3(side * roofInnerHW, headlinerY + 0.01, bPillarZ + 0.04);
    cockpitGroup.add(createSpanningBeam(bBase, bTop, 0.058, 0.09, doorLeatherMat, trackGeom));

    const cBase = new THREE.Vector3(side * (cabinInnerHW - 0.005), beltY - 0.02, trunkRearZ - 0.06);
    const cTop = new THREE.Vector3(side * roofInnerHW, headlinerY + 0.01, roofRearZ);
    cockpitGroup.add(createSpanningBeam(cBase, cTop, 0.07, 0.115, doorLeatherMat, trackGeom));
  }

  const headlinerLen = roofRearZ - headerZ + 0.14;
  const headlinerGeom = trackGeom(new THREE.BoxGeometry(roofInnerHW * 2.06, 0.045, headlinerLen));
  const headlinerMesh = new THREE.Mesh(headlinerGeom, interiorHeadlinerMat);
  headlinerMesh.position.set(0, headlinerY + 0.022, headerZ + headlinerLen * 0.5 - 0.04);
  cockpitGroup.add(headlinerMesh);

  const headerBarGeom = trackGeom(new THREE.BoxGeometry(roofInnerHW * 2.08, 0.062, 0.13));
  const headerBar = new THREE.Mesh(headerBarGeom, interiorHeadlinerMat);
  headerBar.position.set(0, headlinerY - 0.004, headerZ + 0.02);
  cockpitGroup.add(headerBar);

  // Rounded upholstered sun visors
  const visorGeom = trackGeom(createRoundedHousingGeometry(roofInnerHW * 0.68, 0.022, 0.13, 0.008, 0.004));
  for (const side of [-1, 1]) {
    const visor = new THREE.Mesh(visorGeom, interiorHeadlinerMat);
    visor.position.set(side * (roofInnerHW * 0.48), headlinerY - 0.032, headerZ + 0.075);
    visor.rotation.x = 0.24;
    cockpitGroup.add(visor);
  }

  // 5g. Sculpted Leather Door Cards, Window Sills, Armrests & Chrome Handles
  const doorCardLen = trunkRearZ - dashFrontZ;
  const doorCardH = Math.max(0.24, beltY + 0.03 - cabinFloorY);
  const doorCardGeom = trackGeom(new THREE.BoxGeometry(0.105, doorCardH, doorCardLen));
  const windowSillGeom = trackGeom(new THREE.BoxGeometry(0.125, 0.042, doorCardLen));
  const armrestGeom = trackGeom(createRoundedHousingGeometry(0.075, 0.058, 0.52, 0.018, 0.006));
  const doorHandleGeom = trackGeom(new THREE.BoxGeometry(0.024, 0.026, 0.12));

  for (const side of [-1, 1]) {
    const doorCard = new THREE.Mesh(doorCardGeom, doorLeatherMat);
    doorCard.position.set(
      side * (cabinInnerHW - 0.02),
      cabinFloorY + doorCardH * 0.5,
      dashFrontZ + doorCardLen * 0.5,
    );

    const windowSill = new THREE.Mesh(windowSillGeom, dashLeatherMat);
    windowSill.position.set(
      side * (cabinInnerHW - 0.015),
      beltY + 0.02,
      dashFrontZ + doorCardLen * 0.5,
    );

    const armrest = new THREE.Mesh(armrestGeom, dashLeatherMat);
    armrest.position.set(side * (cabinInnerHW - 0.078), beltY - 0.19, eye.z - 0.08);

    const handle = new THREE.Mesh(doorHandleGeom, chromeMat);
    handle.position.set(side * (cabinInnerHW - 0.078), beltY - 0.075, eye.z - 0.24);

    cockpitGroup.add(doorCard, windowSill, armrest, handle);
  }

  // 5h. Sculpted Bolstered Passenger Seat (Left -X) + Rear Cabin Bulkhead + Center Console & Handbrake
  const passX = -eye.x;
  const seatBaseY = cabinFloorY + 0.2;
  const seatCushionGeom = trackGeom(createRoundedHousingGeometry(0.46, 0.12, 0.48, 0.03, 0.012));
  const seatCushion = new THREE.Mesh(seatCushionGeom, interiorSeatMat);
  seatCushion.position.set(passX, seatBaseY, eye.z - 0.02);

  const seatBackH = Math.max(0.4, beltY - seatBaseY + 0.04);
  const seatBackGeom = trackGeom(createRoundedHousingGeometry(0.44, seatBackH, 0.11, 0.035, 0.012));
  const seatBack = new THREE.Mesh(seatBackGeom, interiorSeatMat);
  seatBack.position.set(passX, seatBaseY + seatBackH * 0.5, eye.z + 0.22);
  seatBack.rotation.x = -0.18;

  const headrestGeom = trackGeom(createRoundedHousingGeometry(0.22, 0.14, 0.085, 0.035, 0.01));
  const headrest = new THREE.Mesh(headrestGeom, dashLeatherMat);
  headrest.position.set(passX, seatBaseY + seatBackH + 0.095, eye.z + 0.26);
  cockpitGroup.add(seatCushion, seatBack, headrest);

  const rearWallH = Math.max(0.3, beltY - cabinFloorY + 0.05);
  const rearWallGeom = trackGeom(new THREE.BoxGeometry(cabinInnerHW * 2.0, rearWallH, 0.14));
  const rearWall = new THREE.Mesh(rearWallGeom, doorLeatherMat);
  rearWall.position.set(0, cabinFloorY + rearWallH * 0.5, trunkRearZ - 0.08);
  cockpitGroup.add(rearWall);

  const consoleH = Math.max(0.22, dashTopY - 0.22 - cabinFloorY);
  const consoleGeom = trackGeom(new THREE.BoxGeometry(0.24, consoleH, 0.78));
  const consoleMesh = new THREE.Mesh(consoleGeom, dashLeatherMat);
  consoleMesh.position.set(0, cabinFloorY + consoleH * 0.5, eye.z - 0.08);
  cockpitGroup.add(consoleMesh);

  const handbrakePivot = new THREE.Group();
  handbrakePivot.position.set(0.06, cabinFloorY + consoleH - 0.02, eye.z + 0.04);
  const hbBarGeom = trackGeom(new THREE.CylinderGeometry(0.016, 0.019, 0.25, 10));
  const hbBar = new THREE.Mesh(hbBarGeom, steerLeatherMat);
  hbBar.position.set(0, 0.12, -0.04);
  hbBar.rotation.x = -0.35;
  const hbButtonGeom = trackGeom(new THREE.CylinderGeometry(0.012, 0.012, 0.025, 8));
  const hbButton = new THREE.Mesh(hbButtonGeom, chromeMat);
  hbButton.position.set(0, 0.245, -0.085);
  hbButton.rotation.x = -0.35;
  handbrakePivot.add(hbBar, hbButton);
  cockpitGroup.add(handbrakePivot);

  // ============================================================================
  // 6. Rounded Aerodynamic 3-Mirror Assemblies + Authentic HK Downward Aim
  // ============================================================================
  const buildMirrorAssembly = (config: {
    id: MirrorSlotId;
    housingPos: Vec3;
    housingSize: Vec3;
    cornerRadius: number;
    housingYawRad: number;
    housingPitchRad?: number;
    stalkAnchor?: THREE.Vector3;
    cameraLocalPosition: Vec3;
    cameraLocalLookAt: Vec3;
    fovDeg: number;
  }): MirrorMountRig => {
    const group = new THREE.Group();
    group.name = `mirror_${config.id}`;
    group.position.set(config.housingPos.x, config.housingPos.y, config.housingPos.z);
    group.rotation.set(config.housingPitchRad ?? 0, config.housingYawRad, 0, 'YXZ');

    const housingGeom = trackGeom(
      createRoundedHousingGeometry(
        config.housingSize.x,
        config.housingSize.y,
        config.housingSize.z,
        config.cornerRadius,
        0.008,
      ),
    );
    const housingMesh = new THREE.Mesh(housingGeom, mirrorBezelMat);
    group.add(housingMesh);

    const screenW = config.housingSize.x * 0.9;
    const screenH = config.housingSize.y * 0.84;
    const screenGeom = trackGeom(
      createMirroredRoundedPlaneGeometry(screenW, screenH, config.cornerRadius * 0.72),
    );
    const screenMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const screenMesh = new THREE.Mesh(screenGeom, screenMat);
    screenMesh.name = `mirror_screen_${config.id}`;
    screenMesh.position.set(0, 0, config.housingSize.z * 0.5 + 0.003);
    group.add(screenMesh);

    cockpitGroup.add(group);

    if (config.stalkAnchor) {
      const mountPoint = new THREE.Vector3(
        config.housingPos.x,
        config.housingPos.y +
          (config.id === 'rearview' ? config.housingSize.y * 0.44 : -config.housingSize.y * 0.44),
        config.housingPos.z - (config.id === 'rearview' ? 0.0 : 0.025),
      );
      cockpitGroup.add(
        createSpanningBeam(mountPoint, config.stalkAnchor, 0.022, 0.026, mirrorBezelMat, trackGeom),
      );
    }

    return {
      id: config.id,
      screenMesh,
      screenMaterial: screenMat,
      cameraLocalPosition: config.cameraLocalPosition,
      cameraLocalLookAt: config.cameraLocalLookAt,
      fovDeg: config.fovDeg,
    };
  };

  // Rounded rearview mirror cleanly stalk-mounted to windshield header
  const rearviewHousingPos: Vec3 = {
    x: style.isCabOver ? 0.12 : 0.08,
    y: Math.min(headlinerY - 0.068, eye.y + 0.2),
    z: headerZ - 0.04,
  };
  const rearCamY = Math.min(roofY - 0.18, eye.y + 0.14);
  const rearviewMirror = buildMirrorAssembly({
    id: 'rearview',
    housingPos: rearviewHousingPos,
    housingSize: { x: 0.25, y: 0.074, z: 0.026 },
    cornerRadius: 0.018,
    housingYawRad: 0.24,
    housingPitchRad: 0.05,
    stalkAnchor: new THREE.Vector3(rearviewHousingPos.x, headlinerY + 0.01, headerZ + 0.01),
    cameraLocalPosition: { x: 0, y: rearCamY, z: trunkRearZ + 0.08 },
    cameraLocalLookAt: { x: 0, y: rearCamY - 1.55, z: trunkRearZ + 14.0 },
    fovDeg: 44,
  });

  // Rounded aerodynamic wing mirrors with authentic HK downward-outward bay aim (~11° down, ~17.5° out)
  const wingMirrorY = beltY + (style.isCabOver ? 0.2 : 0.155);
  const wingMirrorZ = cowlZ + (style.isCabOver ? 0.12 : 0.14);
  const wingOffsetX = halfW + 0.05;
  const camOffsetX = halfW + 0.16;

  const leftWingMirror = buildMirrorAssembly({
    id: 'leftWing',
    housingPos: { x: -wingOffsetX, y: wingMirrorY, z: wingMirrorZ },
    housingSize: { x: 0.21, y: 0.125, z: 0.04 },
    cornerRadius: 0.028,
    housingYawRad: 0.36,
    housingPitchRad: 0.03,
    stalkAnchor: new THREE.Vector3(-cabinInnerHW, beltY + 0.03, wingMirrorZ + 0.03),
    cameraLocalPosition: { x: -camOffsetX, y: wingMirrorY, z: wingMirrorZ + 0.05 },
    cameraLocalLookAt: {
      x: -camOffsetX - 2.52,
      y: Math.max(-0.5, wingMirrorY - 1.56),
      z: wingMirrorZ + 8.05,
    },
    fovDeg: 32,
  });

  const rightWingMirror = buildMirrorAssembly({
    id: 'rightWing',
    housingPos: { x: wingOffsetX, y: wingMirrorY, z: wingMirrorZ },
    housingSize: { x: 0.21, y: 0.125, z: 0.04 },
    cornerRadius: 0.028,
    housingYawRad: -0.32,
    housingPitchRad: 0.03,
    stalkAnchor: new THREE.Vector3(cabinInnerHW, beltY + 0.03, wingMirrorZ + 0.03),
    cameraLocalPosition: { x: camOffsetX, y: wingMirrorY, z: wingMirrorZ + 0.05 },
    cameraLocalLookAt: {
      x: camOffsetX + 2.52,
      y: Math.max(-0.5, wingMirrorY - 1.56),
      z: wingMirrorZ + 8.05,
    },
    fovDeg: 32,
  });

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
      exteriorFrontGlazingGroup.visible = !inCockpit;
    },
    updateVisuals(state: VehicleVisualState) {
      frontSteerPivots[0].rotation.y = -state.frontWheelSteerRad[0];
      frontSteerPivots[1].rotation.y = -state.frontWheelSteerRad[1];

      for (const w of wheelSpinMeshes) {
        w.rotation.x = -state.wheelSpinRad;
      }

      steeringWheelPivot.rotation.z = -state.steerAngleRad * STEERING_WHEEL_RATIO;
      handbrakePivot.rotation.x = state.handbrakeEngaged ? 0.42 : 0.0;

      brakeLightMat.emissiveIntensity = state.brakeActive ? 2.2 : 0.3;
      reverseLightMat.emissiveIntensity = state.reverseActive ? 1.8 : 0.0;

      const blinkOn = Math.floor(state.elapsedSec * 3.2) % 2 === 0;
      const leftOn = blinkOn && (state.signal === 'left' || state.signal === 'hazard');
      const rightOn = blinkOn && (state.signal === 'right' || state.signal === 'hazard');
      leftSignalMat.emissiveIntensity = leftOn ? 2.2 : 0.0;
      rightSignalMat.emissiveIntensity = rightOn ? 2.2 : 0.0;

      dashCluster.update({
        speedKph: state.speedKph ?? 0,
        engineRpm: state.engineRpm ?? spec.idleRpm,
        redlineRpm: spec.redlineRpm,
        gear: state.gear ?? (state.reverseActive ? 'R' : spec.transmission === 'auto' ? 'D' : 'N'),
        handbrakeEngaged: state.handbrakeEngaged,
        leftBlink: leftOn,
        rightBlink: rightOn,
      });
    },
    dispose() {
      dashCluster.dispose();
      for (const g of geometries) {
        g.dispose();
      }
      for (const m of materials) {
        m.dispose();
      }
      for (const t of textures) {
        t.dispose();
      }
    },
  };
}
