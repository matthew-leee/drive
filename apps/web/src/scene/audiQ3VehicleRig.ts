import {
  PHASE1_VEHICLE_SPECS,
  type GearPosition,
  type VehicleArchetypeId,
  type VehicleSpec,
} from '@hk-drive/contracts';
import {
  RENDER_LAYER_MAIN,
  RENDER_LAYER_MIRROR,
  createContactShadowTexture,
  createHkLearnerPlateTexture,
  createHkLicensePlateTexture,
  createSafeCanvas,
  type MirrorMountRig,
  type MirrorSlotId,
  type VehicleRigHandle,
  type VehicleVisualState,
} from '@hk-drive/world-hk';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 2021 Audi Q3 (40 TFSI quattro, native Hong Kong Right-Hand Drive) GLB Vehicle Rig.
 *
 * Normalized base dimensions (at scaleFactor = 1.0):
 * - Length: 4.484m (Z in [-2.242, +2.242], headlights facing canonical -Z)
 * - Width:  1.842m body / 1.985m mirror-to-mirror
 * - Height: 1.628m (tire contact at Y = 0)
 * - Native RHD: steering wheel on +X (x = +0.361), no negative-X mirroring needed
 *   so every badge, Audi Virtual Cockpit gauge, and center MMI label reads naturally.
 */
const Q3_BASE_LENGTH_M = 4.484;
const STEERING_WHEEL_RATIO = 14.0;
const SW_PIVOT_CENTER = new THREE.Vector3(0.361, 0.988, -0.436);
// Steering column tilt angle in YZ plane measured from Sitich_SW top/bottom (~22 deg)
const SW_TILT_RAD = 0.384;

interface Q3PaintPreset {
  readonly paintHex: number;
  readonly plateText: string;
}

const Q3_ARCHETYPE_PRESETS: Readonly<Record<VehicleArchetypeId, Q3PaintPreset>> = {
  hatchback_1a: { paintHex: 0x0a2e78, plateText: 'HK 2026' }, // Audi Navarra Blue Metallic
  sedan_1a: { paintHex: 0xdce4ee, plateText: 'TD 1188' }, // Audi Glacier White Metallic
  sedan_1: { paintHex: 0x0f5c5c, plateText: 'MT 1628' }, // Deep Teal Metallic
  suv_1a: { paintHex: 0x8f4318, plateText: 'SV 8320' }, // Daytona Bronze Metallic
  van_2: { paintHex: 0xedf1f6, plateText: 'WK 7012' }, // Ibis White
  van_2a: { paintHex: 0xc8d2de, plateText: 'LG 2088' }, // Florett Silver Metallic
};

// Wheel axle centers in normalized 4.484m Q3 space (measured from Tyre8 bounds)
const WHEEL_CENTERS = {
  FL: new THREE.Vector3(-0.766, 0.365, -1.342),
  FR: new THREE.Vector3(0.766, 0.365, -1.342),
  RL: new THREE.Vector3(-0.766, 0.365, 1.341),
  RR: new THREE.Vector3(0.766, 0.365, 1.341),
} as const;

type WheelCorner = keyof typeof WHEEL_CENTERS;

let cachedQ3Promise: Promise<THREE.Group> | null = null;

function loadNormalizedAudiQ3Template(): Promise<THREE.Group> {
  if (cachedQ3Promise) {
    return cachedQ3Promise;
  }

  cachedQ3Promise = (async () => {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('/draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    const gltf = await gltfLoader.loadAsync('/assets/models/audi_q3.glb');
    dracoLoader.dispose();

    const templateRoot = new THREE.Group();
    templateRoot.name = 'AudiQ3NormalizedTemplate';
    const model = gltf.scene;
    templateRoot.add(model);

    // Native HK RHD: rotate 180 deg around Y so headlights face canonical -Z
    // and steering wheel sits naturally on +X without reversing text/badges.
    model.rotation.y = Math.PI;
    model.updateMatrixWorld(true);

    const rawBox = new THREE.Box3().setFromObject(model);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);
    const uniformScale = Q3_BASE_LENGTH_M / Math.max(rawSize.z, 1e-4);
    model.scale.setScalar(uniformScale);
    model.updateMatrixWorld(true);

    const normBox = new THREE.Box3().setFromObject(model);
    const center = new THREE.Vector3();
    normBox.getCenter(center);
    model.position.set(-center.x, -normBox.min.y, -center.z);
    templateRoot.updateMatrixWorld(true);

    return templateRoot;
  })().catch((err) => {
    cachedQ3Promise = null;
    throw err;
  });

  return cachedQ3Promise;
}

/**
 * Rounded automotive mirror glass plane with horizontally flipped UVs (u -> 1 - u)
 * matching real reflective mirrors.
 */
function createMirroredRoundedPlaneGeometry(
  width: number,
  height: number,
  radius: number,
  segments = 6,
): THREE.ShapeGeometry {
  const w = width * 0.5;
  const h = height * 0.5;
  const r = Math.min(radius, w * 0.48, h * 0.48);

  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r);
  shape.quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h);
  shape.quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r);
  shape.quadraticCurveTo(-w, -h, -w + r, -h);

  const geom = new THREE.ShapeGeometry(shape, segments);
  const posAttr = geom.attributes.position;
  if (posAttr) {
    const uvs = new Float32Array(posAttr.count * 2);
    for (let i = 0; i < posAttr.count; i += 1) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const u = (x + w) / Math.max(width, 1e-5);
      const v = (y + h) / Math.max(height, 1e-5);
      // Mirror reflection flips horizontally
      uvs[i * 2] = 1 - u;
      uvs[i * 2 + 1] = v;
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  return geom;
}

interface TriangleBucketBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  hasNormals: boolean;
  hasUvs: boolean;
}

function createBucket(): TriangleBucketBuilder {
  return { positions: [], normals: [], uvs: [], hasNormals: false, hasUvs: false };
}

function finalizeBucket(bucket: TriangleBucketBuilder): THREE.BufferGeometry | null {
  if (bucket.positions.length === 0) {
    return null;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
  if (bucket.hasNormals && bucket.normals.length === bucket.positions.length) {
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
  } else {
    geom.computeVertexNormals();
  }
  if (bucket.hasUvs && bucket.uvs.length === (bucket.positions.length / 3) * 2) {
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
  }
  return geom;
}

/**
 * Splits a mesh's triangles in normalized Q3 space into multiple named buckets.
 * Vertices in each emitted BufferGeometry are baked directly in normalized Q3 space
 * (optionally shifted by a per-bucket pivot origin).
 */
function splitMeshTrianglesInWorldSpace<K extends string>(
  mesh: THREE.Mesh,
  unitRootInverse: THREE.Matrix4,
  classifyCentroid: (cx: number, cy: number, cz: number) => K,
  bucketOrigins: Partial<Record<K, THREE.Vector3>>,
  bucketTransform?: Partial<Record<K, THREE.Matrix4>>,
): Map<K, THREE.BufferGeometry> {
  const geom = mesh.geometry;
  const posAttr = geom.attributes.position;
  if (!posAttr) {
    return new Map();
  }
  const normAttr = geom.attributes.normal;
  const uvAttr = geom.attributes.uv;
  const indexAttr = geom.index;

  // Transform matrix from mesh local space into unitQ3 space
  const toUnit = new THREE.Matrix4().multiplyMatrices(unitRootInverse, mesh.matrixWorld);
  const normalMat = new THREE.Matrix3().getNormalMatrix(toUnit);

  const buckets = new Map<K, TriangleBucketBuilder>();
  const getBucket = (key: K): TriangleBucketBuilder => {
    let b = buckets.get(key);
    if (!b) {
      b = createBucket();
      buckets.set(key, b);
    }
    return b;
  };

  const triCount = indexAttr ? Math.floor(indexAttr.count / 3) : Math.floor(posAttr.count / 3);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();
  const tmpNormals = new Map<K, THREE.Matrix3>();

  for (let t = 0; t < triCount; t += 1) {
    const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    v0.fromBufferAttribute(posAttr, i0).applyMatrix4(toUnit);
    v1.fromBufferAttribute(posAttr, i1).applyMatrix4(toUnit);
    v2.fromBufferAttribute(posAttr, i2).applyMatrix4(toUnit);

    const cx = (v0.x + v1.x + v2.x) / 3;
    const cy = (v0.y + v1.y + v2.y) / 3;
    const cz = (v0.z + v1.z + v2.z) / 3;

    const key = classifyCentroid(cx, cy, cz);
    const bucket = getBucket(key);

    const xform = bucketTransform?.[key];
    const origin = bucketOrigins[key];
    if (xform) {
      v0.applyMatrix4(xform);
      v1.applyMatrix4(xform);
      v2.applyMatrix4(xform);
    } else if (origin) {
      v0.sub(origin);
      v1.sub(origin);
      v2.sub(origin);
    }

    bucket.positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);

    if (normAttr) {
      bucket.hasNormals = true;
      n0.fromBufferAttribute(normAttr, i0).applyMatrix3(normalMat).normalize();
      n1.fromBufferAttribute(normAttr, i1).applyMatrix3(normalMat).normalize();
      n2.fromBufferAttribute(normAttr, i2).applyMatrix3(normalMat).normalize();
      if (xform) {
        let extraNorm = tmpNormals.get(key);
        if (!extraNorm) {
          extraNorm = new THREE.Matrix3().getNormalMatrix(xform);
          tmpNormals.set(key, extraNorm);
        }
        n0.applyMatrix3(extraNorm).normalize();
        n1.applyMatrix3(extraNorm).normalize();
        n2.applyMatrix3(extraNorm).normalize();
      }
      bucket.normals.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
    }

    if (uvAttr) {
      bucket.hasUvs = true;
      bucket.uvs.push(
        uvAttr.getX(i0),
        uvAttr.getY(i0),
        uvAttr.getX(i1),
        uvAttr.getY(i1),
        uvAttr.getX(i2),
        uvAttr.getY(i2),
      );
    }
  }

  const out = new Map<K, THREE.BufferGeometry>();
  for (const [key, b] of buckets) {
    const built = finalizeBucket(b);
    if (built) {
      out.set(key, built);
    }
  }
  return out;
}

/**
 * Procedural seamless tileable micro-grain bump textures for close-up automotive realism:
 * - Fine Nappa leather pebble grain (steering wheel, airbag pad, upper dash, seats)
 * - Horizontal brushed satin aluminum micro-streaks (AC vent & MMI bezel trim)
 * - Soft-touch automotive polymer stipple (dash & door housings)
 */
function createAutomotiveMicroGrainTextures(): {
  readonly leatherBump: THREE.CanvasTexture | null;
  readonly brushedMetalBump: THREE.CanvasTexture | null;
  readonly softTouchBump: THREE.CanvasTexture | null;
} {
  const makeRepeatingTex = (
    size: number,
    repeatX: number,
    repeatY: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ): THREE.CanvasTexture | null => {
    const created = createSafeCanvas(size, size);
    if (!created) return null;
    draw(created.ctx, size, size);
    const tex = new THREE.CanvasTexture(created.canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };

  // Deterministic fast PRNG for clean repeatable surface micro-grain
  const makeRng = (seedInit: number) => {
    let s = seedInit >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
  };

  const leatherBump = makeRepeatingTex(256, 20, 20, (ctx, w, h) => {
    const rand = makeRng(4201);
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, w, h);
    // Fine organic Nappa leather pebble cells
    for (let i = 0; i < 1800; i += 1) {
      const x = rand() * w;
      const y = rand() * h;
      const rx = 2.2 + rand() * 3.2;
      const ry = 1.8 + rand() * 2.8;
      const ang = rand() * Math.PI;
      const bright = Math.floor(138 + rand() * 58);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.fillStyle = `rgb(${bright},${bright},${bright})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42,42,42,0.55)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();
    }
  });

  const brushedMetalBump = makeRepeatingTex(256, 10, 10, (ctx, w, h) => {
    const rand = makeRng(7331);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 1) {
      const v = Math.floor(108 + rand() * 44);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < 420; i += 1) {
      const y = rand() * h;
      const x = rand() * w;
      const len = 30 + rand() * 140;
      const v = rand() > 0.5 ? 185 : 75;
      ctx.fillStyle = `rgba(${v},${v},${v},0.32)`;
      ctx.fillRect(x, y, len, 1);
    }
  });

  const softTouchBump = makeRepeatingTex(256, 28, 28, (ctx, w, h) => {
    const rand = makeRng(9109);
    const img = ctx.createImageData(w, h);
    const data = img.data;
    for (let i = 0; i < w * h; i += 1) {
      const v = Math.floor(104 + rand() * 48);
      data[i * 4] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  });

  return { leatherBump, brushedMetalBump, softTouchBump };
}

/**
 * Live 2K Audi Virtual Cockpit OLED Instrument Cluster Renderer (2048 x 624, 16x Anisotropy).
 * Designed with crisp bold typography & precision Audi vector dials so every digit, needle,
 * and indicator reads razor-sharp through the steering wheel opening at desktop and mobile res.
 */
interface VirtualCockpitHandle {
  readonly texture: THREE.CanvasTexture;
  update(
    speedKph: number,
    rpm: number,
    gear: GearPosition,
    handbrake: boolean,
    leftBlink: boolean,
    rightBlink: boolean,
  ): void;
  dispose(): void;
}

function createAudiVirtualCockpitCanvas(redlineRpm: number): VirtualCockpitHandle {
  const created = createSafeCanvas(2048, 624);
  const texture = new THREE.CanvasTexture(created?.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;

  let lastKey = '';

  const redraw = (
    speedKph: number,
    rpm: number,
    gear: GearPosition,
    handbrake: boolean,
    leftBlink: boolean,
    rightBlink: boolean,
  ) => {
    const roundedSpeed = Math.round(Math.max(0, speedKph));
    const roundedRpm = Math.round(rpm / 50) * 50;
    const key = `${roundedSpeed}|${roundedRpm}|${gear}|${handbrake ? 1 : 0}|${leftBlink ? 1 : 0}|${rightBlink ? 1 : 0}`;
    if (key === lastKey || !created) {
      return;
    }
    lastKey = key;

    const { canvas, ctx } = created;
    const W = canvas.width;
    const H = canvas.height;

    // Deep jet-black OLED Audi Virtual Cockpit background
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#04060a');
    bg.addColorStop(0.5, '#080c14');
    bg.addColorStop(1, '#030508');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle Audi horizon chrome hairline bars
    const lineGrad = ctx.createLinearGradient(80, 0, W - 80, 0);
    lineGrad.addColorStop(0, 'rgba(148,163,184,0.0)');
    lineGrad.addColorStop(0.18, 'rgba(186,210,238,0.32)');
    lineGrad.addColorStop(0.5, 'rgba(226,238,252,0.45)');
    lineGrad.addColorStop(0.82, 'rgba(186,210,238,0.32)');
    lineGrad.addColorStop(1, 'rgba(148,163,184,0.0)');
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(80, 38);
    ctx.lineTo(W - 80, 38);
    ctx.moveTo(80, H - 30);
    ctx.lineTo(W - 80, H - 30);
    ctx.stroke();

    // High-contrast Audi Virtual Cockpit circular precision dial
    const drawDial = (
      cx: number,
      cy: number,
      r: number,
      maxVal: number,
      val: number,
      majorStep: number,
      redStart: number | null,
      unitLabel: string,
      centerVal: string,
    ) => {
      const startA = Math.PI * 0.78;
      const endA = Math.PI * 2.22;
      const sweep = endA - startA;

      // Outer brushed-metal luminous bezel
      ctx.beginPath();
      ctx.arc(cx, cy, r + 9, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(203, 219, 238, 0.34)';
      ctx.lineWidth = 5;
      ctx.stroke();

      // Deep OLED radial dial face
      const faceGrad = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
      faceGrad.addColorStop(0, '#0f1726');
      faceGrad.addColorStop(0.8, '#060910');
      faceGrad.addColorStop(1, '#142034');
      ctx.fillStyle = faceGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      // Redline arc (tachometer)
      if (redStart !== null) {
        const redA = startA + (redStart / maxVal) * sweep;
        ctx.beginPath();
        ctx.arc(cx, cy, r - 18, redA, endA);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 14;
        ctx.stroke();
      }

      // Active value arc glow
      const frac = Math.min(Math.max(val / maxVal, 0), 1);
      if (frac > 0.005) {
        ctx.beginPath();
        ctx.arc(cx, cy, r - 18, startA, startA + frac * sweep);
        ctx.strokeStyle = redStart !== null && val >= redStart ? '#f43f5e' : '#38bdf8';
        ctx.lineWidth = 9;
        ctx.stroke();
      }

      // Crisp major & minor ticks + bold high-DPI numerals
      const totalSteps = Math.round(maxVal / majorStep);
      for (let i = 0; i <= totalSteps * 2; i += 1) {
        const t = i / (totalSteps * 2);
        const ang = startA + t * sweep;
        const isMajor = i % 2 === 0;
        const inner = isMajor ? r - 42 : r - 26;
        const outer = r - 8;
        const tickVal = t * maxVal;
        const isRed = redStart !== null && tickVal >= redStart;

        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
        ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
        ctx.strokeStyle = isRed ? '#f87171' : isMajor ? '#f8fafc' : 'rgba(148,163,184,0.62)';
        ctx.lineWidth = isMajor ? 5.5 : 2.8;
        ctx.stroke();

        if (isMajor) {
          const numR = r - 72;
          const label = Math.round(tickVal).toString();
          ctx.fillStyle = isRed ? '#fca5a5' : '#f1f5f9';
          ctx.font = '700 34px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, cx + Math.cos(ang) * numR, cy + Math.sin(ang) * numR);
        }
      }

      // Crisp glowing crimson Audi needle
      const needleA = startA + frac * sweep;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(needleA);
      ctx.shadowColor = 'rgba(239, 68, 68, 0.9)';
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.moveTo(-26, -5.5);
      ctx.lineTo(r - 24, -2);
      ctx.lineTo(r - 24, 2);
      ctx.lineTo(-26, 5.5);
      ctx.closePath();
      ctx.fillStyle = '#ff2a36';
      ctx.fill();
      ctx.restore();

      // Machined center cap
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Bold inner digital readout
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 44px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(centerVal, cx, cy + r * 0.44);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(unitLabel, cx, cy + r * 0.67);
    };

    // Position dials inside the Audi steering wheel visual opening (25.5% and 74.5%)
    const maxKrpm = Math.max(7, Math.ceil(redlineRpm / 1000) + 1);
    const rpmK = Math.min(rpm / 1000, maxKrpm);
    drawDial(
      W * 0.255,
      H * 0.54,
      212,
      maxKrpm,
      rpmK,
      1,
      Math.max(5.5, redlineRpm / 1000),
      '×1000 RPM',
      rpmK.toFixed(1),
    );

    drawDial(
      W * 0.745,
      H * 0.54,
      212,
      140,
      Math.min(roundedSpeed, 140),
      20,
      null,
      'km/h',
      `${roundedSpeed}`,
    );

    // Center Audi Virtual Cockpit Telemetry Block (bold & crisp even at 720p)
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 156px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${roundedSpeed}`, W * 0.5, H * 0.46);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 34px system-ui, -apple-system, sans-serif';
    ctx.fillText('km/h', W * 0.5, H * 0.63);

    // Crisp Gear Selector Bar (P R N D)
    const gears: readonly GearPosition[] = ['P', 'R', 'N', 'D'];
    const barY = H * 0.81;
    gears.forEach((g, idx) => {
      const gx = W * 0.5 - 156 + idx * 104;
      const active = g === gear;
      if (active) {
        ctx.fillStyle = g === 'R' ? '#ef4444' : '#f1f5f9';
        ctx.beginPath();
        ctx.roundRect(gx - 38, barY - 36, 76, 72, 14);
        ctx.fill();
      }
      ctx.fillStyle = active ? (g === 'R' ? '#ffffff' : '#060a12') : '#64748b';
      ctx.font = active ? '800 44px system-ui, sans-serif' : '700 38px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g, gx, barY + 2);
    });

    // Crisp turn signal arrows + (P) handbrake lamp
    const drawBlinkerArrow = (x: number, y: number, dir: -1 | 1, active: boolean) => {
      ctx.save();
      ctx.translate(x, y);
      if (active) {
        ctx.shadowColor = '#22c55e';
        ctx.shadowBlur = 22;
      }
      ctx.fillStyle = active ? '#22c55e' : 'rgba(51, 65, 85, 0.42)';
      ctx.beginPath();
      ctx.moveTo(dir * 34, 0);
      ctx.lineTo(0, -22);
      ctx.lineTo(0, -9);
      ctx.lineTo(-dir * 28, -9);
      ctx.lineTo(-dir * 28, 9);
      ctx.lineTo(0, 9);
      ctx.lineTo(0, 22);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    drawBlinkerArrow(W * 0.415, 108, -1, leftBlink);
    drawBlinkerArrow(W * 0.585, 108, 1, rightBlink);

    if (handbrake) {
      ctx.save();
      ctx.shadowColor = '#ef4444';
      ctx.shadowBlur = 20;
      ctx.fillStyle = '#ff3b3b';
      ctx.font = '800 50px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('(P)', W * 0.5, 110);
      ctx.restore();
    } else {
      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('READY', W * 0.5, 110);
    }

    texture.needsUpdate = true;
  };

  redraw(0, 750, 'D', true, false, false);

  return {
    texture,
    update: redraw,
    dispose() {
      texture.dispose();
    },
  };
}

/**
 * Live 2K 10.1" Audi MMI Touch / Hong Kong CarPlay & Reverse Parking Aid Screen (1600 x 960).
 * Completely replaces the blurry baked low-res A_Board texture on the center console screen!
 */
interface AudiMmiScreenHandle {
  readonly texture: THREE.CanvasTexture;
  update(
    gear: GearPosition,
    handbrake: boolean,
    steerAngleRad: number,
    speedKph: number,
  ): void;
  dispose(): void;
}

function createAudiMmiScreenCanvas(): AudiMmiScreenHandle {
  const created = createSafeCanvas(1600, 960);
  const texture = new THREE.CanvasTexture(created?.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;

  let lastKey = '';

  const redraw = (
    gear: GearPosition,
    handbrake: boolean,
    steerAngleRad: number,
    speedKph: number,
  ) => {
    const steerBucket = Math.round(steerAngleRad * 20);
    const speedBucket = Math.round(Math.max(0, speedKph));
    const key = `${gear}|${handbrake ? 1 : 0}|${gear === 'R' ? steerBucket : 0}|${speedBucket}`;
    if (key === lastKey || !created) return;
    lastKey = key;

    const { canvas, ctx } = created;
    const W = canvas.width;
    const H = canvas.height;

    // Deep glossy Audi MMI piano-black glass backdrop
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a0f18');
    bg.addColorStop(1, '#070a11');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle outer glass inset border
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    // --- Left Vertical Audi MMI / CarPlay Dock (190px wide) ---
    const dockW = 190;
    ctx.fillStyle = '#0e1524';
    ctx.fillRect(0, 0, dockW, H);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dockW, 0);
    ctx.lineTo(dockW, H);
    ctx.stroke();

    // Time + 5G status at top of dock
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 42px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('10:18', dockW * 0.5, 76);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText('5G  •  HK', dockW * 0.5, 126);

    // Sleek Audi MMI Dock Tiles (Nav, Park Aid, Audio, Vehicle)
    const dockTiles: readonly { label: string; accent: string; active: boolean; glyph: string }[] = [
      { label: '地圖', accent: '#38bdf8', active: gear !== 'R', glyph: '▲' },
      { label: '泊車', accent: '#f59e0b', active: gear === 'R', glyph: 'P' },
      { label: '媒體', accent: '#a78bfa', active: false, glyph: '♪' },
      { label: '車輛', accent: '#94a3b8', active: false, glyph: '◎' },
    ];
    dockTiles.forEach((tile, i) => {
      const ty = 210 + i * 165;
      ctx.fillStyle = tile.active ? 'rgba(56, 189, 248, 0.20)' : 'rgba(30, 41, 59, 0.55)';
      ctx.beginPath();
      ctx.roundRect(24, ty, dockW - 48, 132, 22);
      ctx.fill();
      if (tile.active) {
        ctx.strokeStyle = tile.accent;
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
      ctx.fillStyle = tile.active ? '#ffffff' : '#cbd5e1';
      ctx.font = '700 46px system-ui, sans-serif';
      ctx.fillText(tile.glyph, dockW * 0.5, ty + 52);
      ctx.fillStyle = tile.active ? tile.accent : '#94a3b8';
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.fillText(tile.label, dockW * 0.5, ty + 102);
    });

    // --- Main Content Area (x = 190..1600, y = 0..840) ---
    const mainX = dockW + 28;
    const mainW = W - mainX - 28;
    const mainY = 28;
    const mainH = H - 134;

    if (gear === 'R') {
      // === AUDI MMI REAR PARKING AID (when shifted into Reverse) ===
      ctx.fillStyle = '#0c1320';
      ctx.beginPath();
      ctx.roundRect(mainX, mainY, mainW, mainH, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Header banner
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.roundRect(mainX + 26, mainY + 24, 290, 56, 12);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('R  倒車輔助系統', mainX + 171, mainY + 54);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 26px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('請留意四周環境及盲點', mainX + mainW - 32, mainY + 54);

      // Dynamic curved trajectory guidance lines responding to steerAngleRad
      const camX = mainX + 36;
      const camY = mainY + 104;
      const camW = mainW * 0.64;
      const camH = mainH - 134;
      ctx.fillStyle = '#111a2b';
      ctx.beginPath();
      ctx.roundRect(camX, camY, camW, camH, 18);
      ctx.fill();

      // Road grid perspective lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 2;
      for (let g = 1; g <= 4; g += 1) {
        const gy = camY + (camH * g) / 5;
        ctx.beginPath();
        ctx.moveTo(camX + 20, gy);
        ctx.lineTo(camX + camW - 20, gy);
        ctx.stroke();
      }

      // Dynamic steering trajectory curves
      const curveShift = -steerAngleRad * 340;
      const drawGuideArc = (xOff: number, color: string, lw: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(camX + camW * 0.5 + xOff, camY + camH - 22);
        ctx.quadraticCurveTo(
          camX + camW * 0.5 + xOff * 0.72 + curveShift * 0.45,
          camY + camH * 0.52,
          camX + camW * 0.5 + xOff * 0.45 + curveShift,
          camY + 70,
        );
        ctx.stroke();
      };
      drawGuideArc(-230, '#f59e0b', 8);
      drawGuideArc(230, '#f59e0b', 8);

      // Static safety threshold bars (red = 0.5m, amber = 1.5m, green = 3.0m)
      const bars: readonly [number, string][] = [
        [0.84, '#ef4444'],
        [0.62, '#f59e0b'],
        [0.36, '#22c55e'],
      ];
      for (const [fracY, col] of bars) {
        const y = camY + camH * fracY;
        const hw = 110 + fracY * 125;
        ctx.strokeStyle = col;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(camX + camW * 0.5 - hw, y);
        ctx.lineTo(camX + camW * 0.5 + hw, y);
        ctx.stroke();
      }

      // Right side: Top-Down Audi Q3 Park Distance Control silhouette
      const pdcX = camX + camW + 26;
      const pdcW = mainW - camW - 96;
      ctx.fillStyle = '#0a101d';
      ctx.beginPath();
      ctx.roundRect(pdcX, camY, pdcW, camH, 18);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Car silhouette
      const carCx = pdcX + pdcW * 0.5;
      const carCy = camY + camH * 0.5;
      ctx.fillStyle = '#1e3a8a';
      ctx.beginPath();
      ctx.roundRect(carCx - 64, carCy - 128, 128, 256, 32);
      ctx.fill();
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 3;
      ctx.stroke();
      // Windshield & rear glass
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(carCx - 48, carCy - 72, 96, 54, 10);
      ctx.roundRect(carCx - 46, carCy + 42, 92, 46, 10);
      ctx.fill();

      // Sonar arcs (front & rear)
      const drawSonar = (cy: number, dir: -1 | 1) => {
        for (let r = 0; r < 3; r += 1) {
          ctx.beginPath();
          ctx.arc(
            carCx,
            cy,
            66 + r * 24,
            dir === -1 ? Math.PI * 1.18 : Math.PI * 0.18,
            dir === -1 ? Math.PI * 1.82 : Math.PI * 0.82,
          );
          ctx.strokeStyle = r === 0 ? '#22c55e' : 'rgba(56,189,248,0.45)';
          ctx.lineWidth = 8;
          ctx.stroke();
        }
      };
      drawSonar(carCy - 110, -1);
      drawSonar(carCy + 110, 1);
    } else {
      // === AUDI MMI NAVIGATION & CARPLAY SPLIT DASHBOARD ===
      const mapW = Math.floor(mainW * 0.62);
      const cardX = mainX + mapW + 24;
      const cardW = mainW - mapW - 24;

      // Left Card: Crisp Dark-Mode Hong Kong Part B Exam Yard Vector Nav Map
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(mainX, mainY, mapW, mainH, 24);
      ctx.clip();

      ctx.fillStyle = '#111927';
      ctx.fillRect(mainX, mainY, mapW, mainH);

      // Urban Hong Kong Kowloon block geometry
      ctx.fillStyle = '#182336';
      ctx.fillRect(mainX + 24, mainY + 24, 240, 170);
      ctx.fillRect(mainX + 310, mainY + 24, 260, 145);
      ctx.fillRect(mainX + 610, mainY + 24, 240, 180);
      ctx.fillRect(mainX + 24, mainY + 560, 290, 210);
      ctx.fillRect(mainX + 540, mainY + 550, 300, 220);

      // Main Part B Yard Asphalt Pad
      ctx.fillStyle = '#1f2d42';
      ctx.beginPath();
      ctx.roundRect(mainX + 70, mainY + 225, mapW - 140, 300, 18);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Road corridors
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.moveTo(mainX, mainY + 210);
      ctx.lineTo(mainX + mapW, mainY + 210);
      ctx.moveTo(mainX + 290, mainY);
      ctx.lineTo(mainX + 290, mainY + mainH);
      ctx.stroke();

      // Highlighted blue Part B route path
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(mainX + mapW * 0.5, mainY + 465);
      ctx.lineTo(mainX + mapW * 0.5, mainY + 325);
      ctx.lineTo(mainX + mapW * 0.68, mainY + 325);
      ctx.stroke();

      // Station tags on map
      const drawMapTag = (x: number, y: number, txt: string) => {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.beginPath();
        ctx.roundRect(x - 56, y - 22, 112, 44, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 22px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, x, y + 1);
      };
      drawMapTag(mainX + 185, mainY + 300, 'S位泊車');
      drawMapTag(mainX + 610, mainY + 300, 'L位泊車');
      drawMapTag(mainX + 410, mainY + 262, '窄路掉頭');

      // Live Audi Navigation Arrow Chevron
      const navX = mainX + mapW * 0.5;
      const navY = mainY + 425;
      ctx.save();
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 22;
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(navX, navY - 34);
      ctx.lineTo(navX + 26, navY + 26);
      ctx.lineTo(navX, navY + 12);
      ctx.lineTo(navX - 26, navY + 26);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Top-left map pill
      ctx.fillStyle = 'rgba(10, 15, 24, 0.90)';
      ctx.beginPath();
      ctx.roundRect(mainX + 24, mainY + 24, 380, 74, 16);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 30px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('香港乙部試場  Part B', mainX + 48, mainY + 62);

      ctx.restore();

      // Border around map card
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(mainX, mainY, mapW, mainH, 24);
      ctx.stroke();

      // Right Top Card: Audi Vehicle Status & Exam Mode
      const topCardH = Math.floor(mainH * 0.48);
      ctx.fillStyle = '#111a2c';
      ctx.beginPath();
      ctx.roundRect(cardX, mainY, cardW, topCardH, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 24px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('AUDI Q3  •  40 TFSI', cardX + 32, mainY + 52);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 44px system-ui, sans-serif';
      ctx.fillText('乙部實習模式', cardX + 32, mainY + 114);

      // Status Pill
      const pillCol = handbrake ? '#ef4444' : '#10b981';
      ctx.fillStyle = handbrake ? 'rgba(239,68,68,0.18)' : 'rgba(16,185,129,0.18)';
      ctx.beginPath();
      ctx.roundRect(cardX + 32, mainY + 162, cardW - 64, 72, 16);
      ctx.fill();
      ctx.strokeStyle = pillCol;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = handbrake ? '#fca5a5' : '#6ee7b7';
      ctx.font = '700 30px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        handbrake ? '(P) 手掣已拉緊' : `${gear} 檔  •  ${speedBucket} km/h`,
        cardX + cardW * 0.5,
        mainY + 199,
      );

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Audi Drive Select:  Comfort', cardX + 32, mainY + 292);
      ctx.fillStyle = '#64748b';
      ctx.fillText('右軚香港考試規格  •  RHD', cardX + 32, mainY + 336);

      // Right Bottom Card: Audio / CarPlay Media + Drive Info
      const botCardY = mainY + topCardH + 24;
      const botCardH = mainH - topCardH - 24;
      ctx.fillStyle = '#111a2c';
      ctx.beginPath();
      ctx.roundRect(cardX, botCardY, cardW, botCardH, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 24px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('APPLE CARPLAY  •  已連接', cardX + 32, botCardY + 54);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 36px system-ui, sans-serif';
      ctx.fillText('考牌語音提示', cardX + 32, botCardY + 116);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 26px system-ui, sans-serif';
      ctx.fillText('開車前記得鬆手掣並擰頭望盲點', cardX + 32, botCardY + 174);

      // Subtle audio equalizer / bar
      const eqY = botCardY + botCardH - 72;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.beginPath();
      ctx.roundRect(cardX + 32, eqY, cardW - 64, 14, 7);
      ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(cardX + 32, eqY, (cardW - 64) * 0.42, 14, 7);
      ctx.fill();
    }

    // --- Bottom Audi Dual-Zone Climate Touch Bar ---
    const climY = H - 86;
    ctx.fillStyle = '#0b111d';
    ctx.fillRect(dockW + 2, climY, W - dockW - 2, 86);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dockW, climY);
    ctx.lineTo(W, climY);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('22.0°C', dockW + 52, climY + 44);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('A/C   •   AUTO   •   SYNC   •   26.5°C', dockW + (W - dockW) * 0.5, climY + 44);

    ctx.fillStyle = '#f87171';
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('22.5°C', W - 52, climY + 44);

    texture.needsUpdate = true;
  };

  redraw('D', true, 0, 0);

  return {
    texture,
    update: redraw,
    dispose() {
      texture.dispose();
    },
  };
}

/**
 * Builds an authentic photorealistic 2021 Audi Q3 (native HK RHD) VehicleRigHandle
 * seamlessly compatible with MirrorRenderRig, CockpitCameraController, and createDrivingScene.
 */
export async function loadAudiQ3VehicleRig(
  specId: VehicleArchetypeId,
): Promise<VehicleRigHandle> {
  const baseSpec = PHASE1_VEHICLE_SPECS[specId];
  const preset = Q3_ARCHETYPE_PRESETS[specId];
  const template = await loadNormalizedAudiQ3Template();

  const scaleFactor = baseSpec.lengthM / Q3_BASE_LENGTH_M;

  // Tune driver eye position in scaled vehicle space so that after CockpitCameraController's
  // +0.12m seat pullback (leanZ), the driver's eye sits at exact RHD Audi Q3 seating pose:
  // x = +0.352 (centered on steering wheel & Virtual Cockpit), y = 1.225, z = +0.095
  // -> frames ENTIRE rearview mirror, ENTIRE right wing mirror, flat-bottom wheel, Virtual Cockpit & MMI!
  const tunedSpec: VehicleSpec = {
    ...baseSpec,
    driverEyeOffsetLocal: {
      x: 0.352 * scaleFactor,
      y: 1.225 * scaleFactor,
      z: 0.095 * scaleFactor - 0.12,
    },
  };

  const root = new THREE.Group();
  root.name = `VehicleRig_AudiQ3_${specId}`;

  // Unit group holds all 4.484m-normalized Audi Q3 components, scaled uniformly to spec.lengthM
  const unitGroup = new THREE.Group();
  unitGroup.name = 'AudiQ3UnitSpace';
  unitGroup.scale.setScalar(scaleFactor);
  root.add(unitGroup);

  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = 'AudiQ3Exterior';
  unitGroup.add(exteriorGroup);

  const cockpitGroup = new THREE.Group();
  cockpitGroup.name = 'AudiQ3Cockpit';
  unitGroup.add(cockpitGroup);

  const disposableGeoms: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTex: THREE.Texture[] = [];

  const microGrain = createAutomotiveMicroGrainTextures();
  if (microGrain.leatherBump) disposableTex.push(microGrain.leatherBump);
  if (microGrain.brushedMetalBump) disposableTex.push(microGrain.brushedMetalBump);
  if (microGrain.softTouchBump) disposableTex.push(microGrain.softTouchBump);

  // Deep-clone model hierarchy and clone materials so we can safely customize paint/glass/lights
  const clonedModel = template.clone(true);
  const materialCloneMap = new Map<THREE.Material, THREE.Material>();
  const getClonedMaterial = (orig: THREE.Material): THREE.Material => {
    const existing = materialCloneMap.get(orig);
    if (existing) return existing;

    const name = orig.name || '';
    let next: THREE.Material;

    // Upgrade Audi exterior body paint to Physical Clearcoat metallic lacquer!
    if (
      (name === 'AO_CarPaint' || name === 'AO_Carpaint_Door' || name === 'AO_CarPaint_Int') &&
      orig instanceof THREE.MeshStandardMaterial
    ) {
      const phys = new THREE.MeshPhysicalMaterial({
        name,
        color: new THREE.Color(preset.paintHex),
        map: orig.map,
        normalMap: orig.normalMap,
        aoMap: orig.aoMap,
        aoMapIntensity: orig.aoMapIntensity,
        roughnessMap: orig.roughnessMap,
        metalnessMap: orig.metalnessMap,
        roughness: 0.16,
        metalness: 0.62,
        clearcoat: 1.0,
        clearcoatRoughness: 0.055,
        envMapIntensity: 1.45,
      });
      next = phys;
    } else {
      next = orig.clone();
      if (next instanceof THREE.MeshStandardMaterial) {
        if (name === 'D_glass') {
          // Crystal-clear automotive glass (tuned dynamically between cockpit & exterior view)
          next.color.setHex(0x0b1622);
          next.transparent = true;
          next.opacity = 0.12;
          next.roughness = 0.04;
          next.metalness = 0.12;
          next.depthWrite = false;
          next.envMapIntensity = 1.1;
        } else if (name === 'Emiss') {
          // Rear LED taillight light-blade emissive material (driven by brakeActive)
          next.color.setHex(0xaa1118);
          next.emissive = new THREE.Color(0xff1414);
          next.emissiveIntensity = 0.55;
        } else if (name === 'A_Board') {
          // Crisp self-lit appearance for Audi center MMI Apple CarPlay screen
          next.roughness = 0.18;
          next.metalness = 0.05;
          next.envMapIntensity = 0.5;
          if (next.map) {
            next.emissiveMap = next.map;
            next.emissive = new THREE.Color(0xffffff);
            next.emissiveIntensity = 0.52;
          }
        } else if (
          name === 'AO_Leather_Dashboard' ||
          name === 'Soft_leather' ||
          name === 'AO_Leather_Seats' ||
          name === 'AO_Leather_Door'
        ) {
          // Fine tactile Nappa leather with micro-pebble grain bump map
          next.color.setHex(name === 'Soft_leather' ? 0x1b1e23 : 0x1e2126);
          next.metalness = 0.08;
          next.roughness = 0.62;
          next.envMapIntensity = 0.85;
          if (!next.normalMap && microGrain.leatherBump) {
            next.bumpMap = microGrain.leatherBump;
            next.bumpScale = 0.0022;
          }
        } else if (
          name === 'AO_Plastic_Dashboard' ||
          name === 'AO_Plastic_Door' ||
          name === 'AO_Plastic_Int' ||
          name === 'AO_Plastic_Seats'
        ) {
          // Soft-touch Audi interior polymers with fine elastomer stipple
          next.metalness = 0.08;
          next.roughness = 0.56;
          next.envMapIntensity = 0.78;
          if (!next.normalMap && microGrain.softTouchBump) {
            next.bumpMap = microGrain.softTouchBump;
            next.bumpScale = 0.0012;
          }
        } else if (name === 'q3Tyre_Nor1tire') {
          // Matte vulcanized tire rubber
          next.color.setHex(0x1e2024);
          next.metalness = 0.06;
          next.roughness = 0.84;
          next.envMapIntensity = 0.65;
        } else if (
          name === 'AO_Silver_Dashboard' ||
          name === 'AO_Silver_Door'
        ) {
          // Genuine Audi satin brushed aluminum trim with directional micro-grain
          next.color.setHex(0x98a2ae);
          next.metalness = 0.86;
          next.roughness = 0.28;
          next.envMapIntensity = 1.05;
          if (!next.normalMap && microGrain.brushedMetalBump) {
            next.bumpMap = microGrain.brushedMetalBump;
            next.bumpScale = 0.0014;
          }
        } else if (
          name === 'AO_METAL_rim' ||
          name === 'AO_CHrome_Rim' ||
          name === 'AO_Chrome_Ext'
        ) {
          // Crisp machined alloys & exterior chrome under HDRI
          next.envMapIntensity = 1.35;
        }
      }
    }

    materialCloneMap.set(orig, next);
    disposableMats.push(next);
    return next;
  };

  clonedModel.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(getClonedMaterial);
      } else if (obj.material) {
        obj.material = getClonedMaterial(obj.material);
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
      // Enable RENDER_LAYER_MIRROR on the Audi body so own rear flanks appear realistically in wing mirrors
      obj.layers.enable(RENDER_LAYER_MAIN);
      obj.layers.enable(RENDER_LAYER_MIRROR);
    }
  });

  exteriorGroup.add(clonedModel);
  unitGroup.updateMatrixWorld(true);
  const unitRootInverse = unitGroup.matrixWorld.clone().invert();

  // --- 1. Extract & rig 4 animated wheel pivots [FL, FR, RL, RR] ---
  const wheelSteerPivots: Record<WheelCorner, THREE.Group> = {
    FL: new THREE.Group(),
    FR: new THREE.Group(),
    RL: new THREE.Group(),
    RR: new THREE.Group(),
  };
  const wheelSpinPivots: Record<WheelCorner, THREE.Group> = {
    FL: new THREE.Group(),
    FR: new THREE.Group(),
    RL: new THREE.Group(),
    RR: new THREE.Group(),
  };

  for (const corner of ['FL', 'FR', 'RL', 'RR'] as const) {
    wheelSteerPivots[corner].name = `WheelSteer_${corner}`;
    wheelSteerPivots[corner].position.copy(WHEEL_CENTERS[corner]);
    wheelSpinPivots[corner].name = `WheelSpin_${corner}`;
    wheelSteerPivots[corner].add(wheelSpinPivots[corner]);
    exteriorGroup.add(wheelSteerPivots[corner]);
  }

  // --- 2. Rig real Audi Q3 Steering Wheel pivot around tilted steering column axis ---
  const steeringWheelMount = new THREE.Group();
  steeringWheelMount.name = 'SteeringWheelColumnMount';
  steeringWheelMount.position.copy(SW_PIVOT_CENTER);
  steeringWheelMount.rotation.x = -SW_TILT_RAD;
  cockpitGroup.add(steeringWheelMount);

  const steeringWheelPivot = new THREE.Group();
  steeringWheelPivot.name = 'SteeringWheelPivot';
  steeringWheelMount.add(steeringWheelPivot);

  unitGroup.updateMatrixWorld(true);
  const toSteeringPivotLocal = new THREE.Matrix4().multiplyMatrices(
    steeringWheelPivot.matrixWorld.clone().invert(),
    unitGroup.matrixWorld,
  );
  // Steering column unit axis in unitQ3 space (pointing from dash toward driver)
  const swAxisY = Math.sin(SW_TILT_RAD);
  const swAxisZ = Math.cos(SW_TILT_RAD);

  const isSteeringWheelCentroid = (cx: number, cy: number, cz: number): boolean => {
    const dx = cx - SW_PIVOT_CENTER.x;
    const dy = cy - SW_PIVOT_CENTER.y;
    const dz = cz - SW_PIVOT_CENTER.z;
    const axial = dy * swAxisY + dz * swAxisZ;
    if (axial < -0.088 || axial > 0.095) return false;
    const perpY = dy - axial * swAxisY;
    const perpZ = dz - axial * swAxisZ;
    const radialSq = dx * dx + perpY * perpY + perpZ * perpZ;
    return radialSq <= 0.196 * 0.196;
  };

  // Collect meshes to split (wheels + steering wheel parts + OEM mirror glass + OEM dash screens)
  const wheelMeshes: THREE.Mesh[] = [];
  const fullSwMeshes: THREE.Mesh[] = [];
  const partialSwMeshes: THREE.Mesh[] = [];
  const dashScreensRef: { mesh: THREE.Mesh | null } = { mesh: null };
  let rearviewSourceMesh: THREE.Mesh | null = null;
  let rightWingSourceMesh: THREE.Mesh | null = null;
  let leftWingSourceMesh: THREE.Mesh | null = null;
  let emissiveTailMat: THREE.MeshStandardMaterial | null = null;
  let reverseLensMat: THREE.MeshStandardMaterial | null = null;
  let glassMat: THREE.MeshStandardMaterial | null = null;

  clonedModel.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const n = obj.name;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;

    if (mat instanceof THREE.MeshStandardMaterial) {
      if (mat.name === 'Emiss') emissiveTailMat = mat;
      if (mat.name === 'D_glass') glassMat = mat;
    }

    if (n.includes('Tail_inner_White_cover_Q3') && mat instanceof THREE.MeshStandardMaterial) {
      const clonedRev = mat.clone();
      clonedRev.emissive = new THREE.Color(0xffffff);
      clonedRev.emissiveIntensity = 0;
      obj.material = clonedRev;
      disposableMats.push(clonedRev);
      reverseLensMat = clonedRev;
    }

    if (n.includes('Dash_Board260_Mesh_028_Nameboard')) {
      dashScreensRef.mesh = obj;
    } else if (n.includes('Interior2869_Mesh_202_INT_Chrome')) {
      rearviewSourceMesh = obj;
    } else if (n.includes('Exteroir331_Mesh_170_Chrome_Ext')) {
      rightWingSourceMesh = obj;
    } else if (n.includes('Exteroir332_Mesh_171_Chrome_Ext')) {
      leftWingSourceMesh = obj;
    }

    if (n.includes('Q3_Tyre')) {
      wheelMeshes.push(obj);
    } else if (n.includes('Sitich_SW') || n.includes('Staring_mid_part_Leather')) {
      fullSwMeshes.push(obj);
    } else if (
      n.includes('Staring_Soft_leatherQ3_Soft_leather_0') ||
      n.includes('Staring_Plastick_Q3_AO_Plastic_Dashboard_0') ||
      n.includes('Staring_Chrome_Q3_AO_Silver_Dashboard_0') ||
      n.includes('Dash_Board102_Mesh_022_Dasboard_Chrome_Noice_Q3') ||
      n.includes('Icon_Q3_ICONS_0')
    ) {
      partialSwMeshes.push(obj);
    }
  });

  // Split all 9 wheel meshes into FL/FR/RL/RR pivots
  for (const mesh of wheelMeshes) {
    const isCaliper = mesh.name.includes('Alloy_Break');
    const split = splitMeshTrianglesInWorldSpace<WheelCorner>(
      mesh,
      unitRootInverse,
      (cx, _cy, cz) => {
        if (cx < 0 && cz < 0) return 'FL';
        if (cx >= 0 && cz < 0) return 'FR';
        if (cx < 0 && cz >= 0) return 'RL';
        return 'RR';
      },
      WHEEL_CENTERS,
    );
    for (const [corner, geom] of split) {
      disposableGeoms.push(geom);
      const partMesh = new THREE.Mesh(geom, mesh.material);
      partMesh.name = `${mesh.name}_${corner}`;
      partMesh.castShadow = true;
      partMesh.receiveShadow = true;
      partMesh.layers.enable(RENDER_LAYER_MAIN);
      partMesh.layers.enable(RENDER_LAYER_MIRROR);
      if (isCaliper) {
        wheelSteerPivots[corner].add(partMesh);
      } else {
        wheelSpinPivots[corner].add(partMesh);
      }
    }
    mesh.visible = false;
  }

  // Move full steering-wheel-only meshes into steeringWheelPivot
  for (const mesh of fullSwMeshes) {
    const split = splitMeshTrianglesInWorldSpace<'sw'>(
      mesh,
      unitRootInverse,
      () => 'sw',
      {},
      { sw: toSteeringPivotLocal },
    );
    const swGeom = split.get('sw');
    if (swGeom) {
      disposableGeoms.push(swGeom);
      const swMesh = new THREE.Mesh(swGeom, mesh.material);
      swMesh.name = `${mesh.name}_SW`;
      swMesh.layers.set(RENDER_LAYER_MAIN);
      steeringWheelPivot.add(swMesh);
      mesh.visible = false;
    }
  }

  // Extract steering wheel rim/spokes/buttons out of merged dashboard meshes
  for (const mesh of partialSwMeshes) {
    const split = splitMeshTrianglesInWorldSpace<'sw' | 'static'>(
      mesh,
      unitRootInverse,
      (cx, cy, cz) => (isSteeringWheelCentroid(cx, cy, cz) ? 'sw' : 'static'),
      {},
      { sw: toSteeringPivotLocal },
    );
    const swGeom = split.get('sw');
    if (swGeom) {
      disposableGeoms.push(swGeom);
      const swMesh = new THREE.Mesh(swGeom, mesh.material);
      swMesh.name = `${mesh.name}_SW`;
      swMesh.layers.set(RENDER_LAYER_MAIN);
      steeringWheelPivot.add(swMesh);

      const staticGeom = split.get('static');
      if (staticGeom) {
        disposableGeoms.push(staticGeom);
        const staticMesh = new THREE.Mesh(staticGeom, mesh.material);
        staticMesh.name = `${mesh.name}_Static`;
        staticMesh.castShadow = mesh.castShadow;
        staticMesh.receiveShadow = mesh.receiveShadow;
        staticMesh.layers.enable(RENDER_LAYER_MAIN);
        staticMesh.layers.enable(RENDER_LAYER_MIRROR);
        exteriorGroup.add(staticMesh);
      }
      mesh.visible = false;
    }
  }

  /**
   * Projects planar UVs onto an extracted OEM mesh along its surface normal.
   * When `flipHorizontal` is true, mirrors horizontally (u -> 1 - u) for automotive mirrors.
   * When false, keeps standard left-to-right orientation for OLED instrument & MMI displays.
   */
  const projectPlanarUvs = (
    geom: THREE.BufferGeometry,
    faceNormal: THREE.Vector3,
    flipHorizontal: boolean,
  ) => {
    const pos = geom.attributes.position;
    if (!pos || pos.count === 0) return;

    const n = faceNormal.clone().normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    // Horizontal axis pointing from driver's LEFT to RIGHT on a +Z-facing surface
    const right = new THREE.Vector3().crossVectors(worldUp, n).normalize();
    const up = new THREE.Vector3().crossVectors(n, right).normalize();

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    const p = new THREE.Vector3();

    for (let i = 0; i < pos.count; i += 1) {
      p.fromBufferAttribute(pos, i);
      const u = p.dot(right);
      const v = p.dot(up);
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const spanU = Math.max(maxU - minU, 1e-4);
    const spanV = Math.max(maxV - minV, 1e-4);
    const uvs = new Float32Array(pos.count * 2);

    for (let i = 0; i < pos.count; i += 1) {
      p.fromBufferAttribute(pos, i);
      const uNorm = (p.dot(right) - minU) / spanU;
      const vNorm = (p.dot(up) - minV) / spanV;
      uvs[i * 2] = flipHorizontal ? 1 - uNorm : uNorm;
      uvs[i * 2 + 1] = vNorm;
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  };

  // --- 3. Live 2K OEM Audi Virtual Cockpit + 10.1" Audi MMI Touch Screens ---
  // Replaces BOTH screens on Dash_Board260 directly on their exact OEM geometry (zero baked low-res glare!)
  const virtualCockpit = createAudiVirtualCockpitCanvas(tunedSpec.redlineRpm);
  const mmiScreen = createAudiMmiScreenCanvas();

  const vcMat = new THREE.MeshBasicMaterial({
    map: virtualCockpit.texture,
    toneMapped: false,
  });
  const mmiMat = new THREE.MeshBasicMaterial({
    map: mmiScreen.texture,
    toneMapped: false,
  });
  disposableMats.push(vcMat, mmiMat);

  if (dashScreensRef.mesh) {
    const splitDash = splitMeshTrianglesInWorldSpace<'vc' | 'mmi'>(
      dashScreensRef.mesh,
      unitRootInverse,
      (cx) => (cx > 0.15 ? 'vc' : 'mmi'),
      {},
    );
    const vcGeomOem = splitDash.get('vc');
    const mmiGeomOem = splitDash.get('mmi');

    if (vcGeomOem) {
      const vcNormal = new THREE.Vector3(0.018, -0.013, 1.0).normalize();
      projectPlanarUvs(vcGeomOem, vcNormal, false);
      vcGeomOem.translate(vcNormal.x * 0.0015, vcNormal.y * 0.0015, vcNormal.z * 0.0015);
      disposableGeoms.push(vcGeomOem);
      const vcMesh = new THREE.Mesh(vcGeomOem, vcMat);
      vcMesh.name = 'AudiVirtualCockpitOEMScreen';
      vcMesh.layers.set(RENDER_LAYER_MAIN);
      cockpitGroup.add(vcMesh);
    }

    if (mmiGeomOem) {
      const mmiNormal = new THREE.Vector3(0.185, 0.505, 0.843).normalize();
      projectPlanarUvs(mmiGeomOem, mmiNormal, false);
      mmiGeomOem.translate(mmiNormal.x * 0.0015, mmiNormal.y * 0.0015, mmiNormal.z * 0.0015);
      disposableGeoms.push(mmiGeomOem);
      const mmiMesh = new THREE.Mesh(mmiGeomOem, mmiMat);
      mmiMesh.name = 'AudiMmiTouchOEMScreen';
      mmiMesh.layers.set(RENDER_LAYER_MAIN);
      cockpitGroup.add(mmiMesh);
    }

    dashScreensRef.mesh.visible = false;
  } else {
    const vcGeom = new THREE.PlaneGeometry(0.344, 0.104);
    disposableGeoms.push(vcGeom);
    const vcMesh = new THREE.Mesh(vcGeom, vcMat);
    vcMesh.name = 'AudiVirtualCockpitFallbackScreen';
    vcMesh.position.set(0.372, 1.039, -0.737);
    vcMesh.layers.set(RENDER_LAYER_MAIN);
    cockpitGroup.add(vcMesh);
  }

  // --- 4. Subtle Cabin Dome Fill Light (prevents crushed blacks on stitched leather & dash) ---
  const cabinFill = new THREE.PointLight(0xf3f7ff, 0.54, 2.4, 1.8);
  cabinFill.position.set(0.12, 1.38, -0.18);
  cabinFill.layers.set(RENDER_LAYER_MAIN);
  cockpitGroup.add(cabinFill);

  // --- 5. Live 3-Mirror RenderTarget bound DIRECTLY onto OEM Audi Q3 mirror glass geometry ---
  const projectMirroredPlanarUvs = (geom: THREE.BufferGeometry, faceNormal: THREE.Vector3) =>
    projectPlanarUvs(geom, faceNormal, true);

  const buildOemMirrorRig = (
    id: MirrorSlotId,
    sourceMesh: THREE.Mesh | null,
    isMirrorGlassTri: (cx: number, cy: number, cz: number) => boolean,
    faceNormal: THREE.Vector3,
    fallbackSpec: {
      width: number;
      height: number;
      radius: number;
      pos: readonly [number, number, number];
      rot: readonly [number, number, number];
    },
    camLocalUnit: readonly [number, number, number],
    lookLocalUnit: readonly [number, number, number],
    fovDeg: number,
  ): MirrorMountRig => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    disposableMats.push(mat);

    let screen: THREE.Mesh;

    if (sourceMesh) {
      const split = splitMeshTrianglesInWorldSpace<'glass' | 'rest'>(
        sourceMesh,
        unitRootInverse,
        (cx, cy, cz) => (isMirrorGlassTri(cx, cy, cz) ? 'glass' : 'rest'),
        {},
      );
      const glassGeom = split.get('glass');
      const restGeom = split.get('rest');

      if (glassGeom) {
        projectMirroredPlanarUvs(glassGeom, faceNormal);
        // Nudge 1.5mm along mirror normal toward driver to guarantee zero z-fighting with housing backing
        const nudge = faceNormal.clone().normalize().multiplyScalar(0.0015);
        glassGeom.translate(nudge.x, nudge.y, nudge.z);
        disposableGeoms.push(glassGeom);

        screen = new THREE.Mesh(glassGeom, mat);
        screen.name = `MirrorScreenOEM_${id}`;
        screen.layers.set(RENDER_LAYER_MAIN);
        cockpitGroup.add(screen);

        if (restGeom) {
          disposableGeoms.push(restGeom);
          const restMesh = new THREE.Mesh(restGeom, sourceMesh.material);
          restMesh.name = `${sourceMesh.name}_Rest`;
          restMesh.castShadow = sourceMesh.castShadow;
          restMesh.receiveShadow = sourceMesh.receiveShadow;
          restMesh.layers.enable(RENDER_LAYER_MAIN);
          restMesh.layers.enable(RENDER_LAYER_MIRROR);
          exteriorGroup.add(restMesh);
        }
        sourceMesh.visible = false;
      } else {
        const fbGeom = createMirroredRoundedPlaneGeometry(
          fallbackSpec.width,
          fallbackSpec.height,
          fallbackSpec.radius,
        );
        disposableGeoms.push(fbGeom);
        screen = new THREE.Mesh(fbGeom, mat);
        screen.name = `MirrorScreenFallback_${id}`;
        screen.position.set(fallbackSpec.pos[0], fallbackSpec.pos[1], fallbackSpec.pos[2]);
        screen.rotation.set(fallbackSpec.rot[0], fallbackSpec.rot[1], fallbackSpec.rot[2]);
        screen.layers.set(RENDER_LAYER_MAIN);
        cockpitGroup.add(screen);
      }
    } else {
      const fbGeom = createMirroredRoundedPlaneGeometry(
        fallbackSpec.width,
        fallbackSpec.height,
        fallbackSpec.radius,
      );
      disposableGeoms.push(fbGeom);
      screen = new THREE.Mesh(fbGeom, mat);
      screen.name = `MirrorScreenFallback_${id}`;
      screen.position.set(fallbackSpec.pos[0], fallbackSpec.pos[1], fallbackSpec.pos[2]);
      screen.rotation.set(fallbackSpec.rot[0], fallbackSpec.rot[1], fallbackSpec.rot[2]);
      screen.layers.set(RENDER_LAYER_MAIN);
      cockpitGroup.add(screen);
    }

    return {
      id,
      screenMesh: screen,
      screenMaterial: mat,
      cameraLocalPosition: {
        x: camLocalUnit[0] * scaleFactor,
        y: camLocalUnit[1] * scaleFactor,
        z: camLocalUnit[2] * scaleFactor,
      },
      cameraLocalLookAt: {
        x: lookLocalUnit[0] * scaleFactor,
        y: lookLocalUnit[1] * scaleFactor,
        z: lookLocalUnit[2] * scaleFactor,
      },
      fovDeg,
    };
  };

  // 100% OEM Audi Q3 Frameless Rearview Mirror Glass (exact 101 triangles from Interior2869)
  const rearviewMirror = buildOemMirrorRig(
    'rearview',
    rearviewSourceMesh,
    (cx, cy, cz) => Math.abs(cx) < 0.16 && cy > 1.32 && cy < 1.43 && cz > -0.44 && cz < -0.34,
    new THREE.Vector3(-0.003, -0.014, 1.0),
    { width: 0.256, height: 0.068, radius: 0.014, pos: [0.002, 1.378, -0.388], rot: [0, 0, 0] },
    [0, 1.36, 2.02],
    [0, 0.96, 12.0],
    56,
  );

  // 100% OEM Audi Q3 Right Wing Mirror Glass (exact 103 triangles from Exteroir331)
  const rightWingMirror = buildOemMirrorRig(
    'rightWing',
    rightWingSourceMesh,
    (cx, cy, cz) => cx > 0.80 && cy > 1.06 && cy < 1.21 && cz > -0.60 && cz < -0.45,
    new THREE.Vector3(-0.393, -0.011, 0.919),
    { width: 0.168, height: 0.118, radius: 0.022, pos: [0.896, 1.133, -0.506], rot: [0, -0.4, 0] },
    [0.96, 1.11, -0.44],
    [1.36, 0.34, 4.9],
    58,
  );

  // 100% OEM Audi Q3 Left Wing Mirror Glass (exact 100 triangles from Exteroir332)
  const leftWingMirror = buildOemMirrorRig(
    'leftWing',
    leftWingSourceMesh,
    (cx, cy, cz) => cx < -0.80 && cy > 1.06 && cy < 1.21 && cz > -0.60 && cz < -0.45,
    new THREE.Vector3(0.378, -0.012, 0.926),
    { width: 0.168, height: 0.118, radius: 0.022, pos: [-0.896, 1.133, -0.506], rot: [0, 0.39, 0] },
    [-0.96, 1.11, -0.44],
    [-1.36, 0.34, 4.9],
    62,
  );

  const mirrors: Readonly<Record<MirrorSlotId, MirrorMountRig>> = {
    rearview: rearviewMirror,
    leftWing: leftWingMirror,
    rightWing: rightWingMirror,
  };

  // --- 6. Authentic Hong Kong License Plates (White Front / Yellow Rear) + Red 學 Learner Plates ---
  const frontPlateTex = createHkLicensePlateTexture(preset.plateText, 'front_white');
  const rearPlateTex = createHkLicensePlateTexture(preset.plateText, 'rear_yellow');
  const learnerPlateTex = createHkLearnerPlateTexture();
  if (frontPlateTex) disposableTex.push(frontPlateTex);
  if (rearPlateTex) disposableTex.push(rearPlateTex);
  if (learnerPlateTex) disposableTex.push(learnerPlateTex);

  const plateGeom = new THREE.PlaneGeometry(0.526, 0.124);
  disposableGeoms.push(plateGeom);

  const frontPlateMat = new THREE.MeshStandardMaterial({
    map: frontPlateTex,
    roughness: 0.36,
    metalness: 0.08,
  });
  const rearPlateMat = new THREE.MeshStandardMaterial({
    map: rearPlateTex,
    roughness: 0.34,
    metalness: 0.08,
  });
  disposableMats.push(frontPlateMat, rearPlateMat);

  const frontPlateMesh = new THREE.Mesh(plateGeom, frontPlateMat);
  frontPlateMesh.name = 'HkFrontLicensePlate';
  frontPlateMesh.position.set(0, 0.522, -2.233);
  frontPlateMesh.rotation.y = Math.PI;
  frontPlateMesh.layers.enable(RENDER_LAYER_MAIN);
  frontPlateMesh.layers.enable(RENDER_LAYER_MIRROR);
  exteriorGroup.add(frontPlateMesh);

  const rearPlateMesh = new THREE.Mesh(plateGeom, rearPlateMat);
  rearPlateMesh.name = 'HkRearLicensePlate';
  rearPlateMesh.position.set(0, 0.962, 2.152);
  rearPlateMesh.rotation.x = -0.14;
  rearPlateMesh.layers.enable(RENDER_LAYER_MAIN);
  rearPlateMesh.layers.enable(RENDER_LAYER_MIRROR);
  exteriorGroup.add(rearPlateMesh);

  // Authentic HK 學 learner plates (red border, red 學 character on white square)
  const learnerGeom = new THREE.PlaneGeometry(0.145, 0.145);
  const learnerMat = new THREE.MeshStandardMaterial({
    map: learnerPlateTex,
    roughness: 0.35,
    metalness: 0.05,
  });
  disposableGeoms.push(learnerGeom);
  disposableMats.push(learnerMat);

  const rearLearnerPlate = new THREE.Mesh(learnerGeom, learnerMat);
  rearLearnerPlate.name = 'HkRearLearnerPlate';
  rearLearnerPlate.position.set(0.50, 0.785, 2.135);
  rearLearnerPlate.rotation.x = -0.1;
  rearLearnerPlate.layers.enable(RENDER_LAYER_MAIN);
  rearLearnerPlate.layers.enable(RENDER_LAYER_MIRROR);
  exteriorGroup.add(rearLearnerPlate);

  // --- 7. Soft Ground Contact AO Shadow Quad (1 draw call) ---
  const contactTex = createContactShadowTexture();
  if (contactTex) disposableTex.push(contactTex);
  const aoGeom = new THREE.PlaneGeometry(2.14, 4.78);
  aoGeom.rotateX(-Math.PI / 2);
  const aoMat = new THREE.MeshBasicMaterial({
    map: contactTex,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  disposableGeoms.push(aoGeom);
  disposableMats.push(aoMat);
  const aoQuad = new THREE.Mesh(aoGeom, aoMat);
  aoQuad.name = 'AudiQ3ContactAO';
  aoQuad.position.set(0, 0.012, 0);
  aoQuad.layers.enable(RENDER_LAYER_MAIN);
  aoQuad.layers.enable(RENDER_LAYER_MIRROR);
  exteriorGroup.add(aoQuad);

  // Dynamic visual state handles
  let interiorMode = true;

  const setInteriorMode = (inCockpit: boolean) => {
    interiorMode = inCockpit;
    cockpitGroup.visible = inCockpit;
    if (glassMat) {
      // Ultra-clear glass from inside the cockpit; subtle glossy tint from outside chase view
      glassMat.opacity = inCockpit ? 0.10 : 0.32;
      glassMat.needsUpdate = true;
    }
  };
  setInteriorMode(true);

  const updateVisuals = (state: VehicleVisualState) => {
    // 1. Ackermann front wheel steering (canonical: positive steerAngleRad = right turn -> -Y yaw)
    wheelSteerPivots.FL.rotation.y = -state.frontWheelSteerRad[0];
    wheelSteerPivots.FR.rotation.y = -state.frontWheelSteerRad[1];

    // 2. Smooth 4-wheel rolling spin around local X axis
    const spinX = -state.wheelSpinRad;
    wheelSpinPivots.FL.rotation.x = spinX;
    wheelSpinPivots.FR.rotation.x = spinX;
    wheelSpinPivots.RL.rotation.x = spinX;
    wheelSpinPivots.RR.rotation.x = spinX;

    // 3. Real stitched-leather Audi steering wheel rotation around its tilted column axis
    steeringWheelPivot.rotation.z = -state.steerAngleRad * STEERING_WHEEL_RATIO;

    // 4. Dynamic LED brake & reverse lights
    if (emissiveTailMat) {
      emissiveTailMat.emissiveIntensity = state.brakeActive ? 2.6 : 0.55;
    }
    if (reverseLensMat) {
      reverseLensMat.emissiveIntensity = state.reverseActive ? 2.2 : 0.0;
    }

    // 5. Turn signal blink cadence (1.5 Hz)
    const blinkOn = Math.floor(state.elapsedSec * 3.0) % 2 === 0;
    const leftBlink =
      blinkOn && (state.signal === 'left' || state.signal === 'hazard');
    const rightBlink =
      blinkOn && (state.signal === 'right' || state.signal === 'hazard');

    // 6. Live Audi Virtual Cockpit OLED + 10.1" Center MMI Touch update
    if (interiorMode) {
      virtualCockpit.update(
        state.speedKph ?? 0,
        state.engineRpm ?? tunedSpec.idleRpm,
        state.gear ?? 'D',
        state.handbrakeEngaged,
        leftBlink,
        rightBlink,
      );
      mmiScreen.update(
        state.gear ?? 'D',
        state.handbrakeEngaged,
        state.steerAngleRad,
        state.speedKph ?? 0,
      );
    }
  };

  return {
    root,
    exteriorGroup,
    cockpitGroup,
    spec: tunedSpec,
    steeringWheelPivot,
    mirrors,
    setInteriorMode,
    updateVisuals,
    dispose() {
      virtualCockpit.dispose();
      mmiScreen.dispose();
      for (const g of disposableGeoms) g.dispose();
      for (const m of disposableMats) m.dispose();
      for (const t of disposableTex) t.dispose();
    },
  };
}
