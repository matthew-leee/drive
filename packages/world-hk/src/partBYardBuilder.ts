import * as THREE from 'three';
import {
  createChainLinkFenceTexture,
  createFoliageTexture,
  createGroundStencilTexture,
  createHkEstateFacadeTexture,
  createHkStationSignTexture,
  createPerimeterWallTexture,
  createStripedConePoleTexture,
  createWeatheredAsphaltPbrTextures,
  createYellowKerbTexture,
} from './proceduralTextures.js';
import {
  PART_B_YARD_SPEC,
  RENDER_LAYER_DECOR,
  RENDER_LAYER_MAIN,
  RENDER_LAYER_MIRROR,
  sampleRampCenterline,
  type PartBYardSpec,
} from './spec.js';

export interface SceneBudgetStats {
  readonly triangleCount: number;
  readonly drawCallEstimate: number;
  readonly instancedMeshCount: number;
  readonly mirrorVisibleMeshCount: number;
}

export interface PartBYardSceneHandle {
  readonly root: THREE.Group;
  readonly spec: PartBYardSpec;
  getBudgetStats(): SceneBudgetStats;
  dispose(): void;
}

function enableMirrorVisible(obj: THREE.Object3D): void {
  obj.layers.enable(RENDER_LAYER_MAIN);
  obj.layers.enable(RENDER_LAYER_MIRROR);
}

function setDecorOnly(obj: THREE.Object3D): void {
  obj.layers.set(RENDER_LAYER_MAIN);
  obj.layers.enable(RENDER_LAYER_DECOR);
  obj.layers.disable(RENDER_LAYER_MIRROR);
}

export function computeSceneBudgetStats(root: THREE.Object3D): SceneBudgetStats {
  let triangleCount = 0;
  let drawCallEstimate = 0;
  let instancedMeshCount = 0;
  let mirrorVisibleMeshCount = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      drawCallEstimate += 1;
      instancedMeshCount += 1;
      const geom = obj.geometry;
      const baseTris = geom.index
        ? geom.index.count / 3
        : (geom.attributes.position?.count ?? 0) / 3;
      triangleCount += Math.round(baseTris * obj.count);
      if (obj.layers.isEnabled(RENDER_LAYER_MIRROR)) {
        mirrorVisibleMeshCount += 1;
      }
      return;
    }
    if (obj instanceof THREE.Mesh) {
      drawCallEstimate += 1;
      const geom = obj.geometry;
      const baseTris = geom.index
        ? geom.index.count / 3
        : (geom.attributes.position?.count ?? 0) / 3;
      triangleCount += Math.round(baseTris);
      if (obj.layers.isEnabled(RENDER_LAYER_MIRROR)) {
        mirrorVisibleMeshCount += 1;
      }
    }
  });

  return {
    triangleCount,
    drawCallEstimate,
    instancedMeshCount,
    mirrorVisibleMeshCount,
  };
}

/**
 * Builds the continuous sculpted 15% ramp road deck (with world-scale UVs for PBR asphalt tiling)
 * + solid concrete embankment walls matching `sampleRampCenterline(z)` vertex-for-vertex.
 */
function createRampGeometry(spec: PartBYardSpec): {
  readonly deckGeom: THREE.BufferGeometry;
  readonly wallGeom: THREE.BufferGeometry;
} {
  const r = spec.ramp;
  const segmentsZ = 76;
  const halfW = r.widthM * 0.5;

  const deckPositions: number[] = [];
  const deckNormals: number[] = [];
  const deckUvs: number[] = [];
  const deckIndices: number[] = [];

  const wallPositions: number[] = [];
  const wallNormals: number[] = [];
  const wallIndices: number[] = [];

  for (let i = 0; i <= segmentsZ; i += 1) {
    const t = i / segmentsZ;
    const z = r.entryStartZ + (r.exitEndZ - r.entryStartZ) * t;
    const sample = sampleRampCenterline(z);
    const y = sample.y;
    const ny = 1 / Math.hypot(1, sample.gradeForwardMinusZ);
    const nz = sample.gradeForwardMinusZ * ny;

    deckPositions.push(r.centerX - halfW, y + 0.015, z);
    deckNormals.push(0, ny, nz);
    deckUvs.push(0, t);

    deckPositions.push(r.centerX + halfW, y + 0.015, z);
    deckNormals.push(0, ny, nz);
    deckUvs.push(1, t);

    wallPositions.push(r.centerX - halfW, 0, z);
    wallNormals.push(-1, 0, 0);
    wallPositions.push(r.centerX - halfW, y + 0.015, z);
    wallNormals.push(-1, 0, 0);

    wallPositions.push(r.centerX + halfW, 0, z);
    wallNormals.push(1, 0, 0);
    wallPositions.push(r.centerX + halfW, y + 0.015, z);
    wallNormals.push(1, 0, 0);
  }

  for (let i = 0; i < segmentsZ; i += 1) {
    const d0 = i * 2;
    const d1 = d0 + 1;
    const d2 = d0 + 2;
    const d3 = d0 + 3;
    deckIndices.push(d0, d1, d2, d1, d3, d2);

    const w0 = i * 4;
    const w1 = w0 + 1;
    const w2 = w0 + 4;
    const w3 = w0 + 5;
    wallIndices.push(w0, w2, w1, w1, w2, w3);

    const e0 = i * 4 + 2;
    const e1 = e0 + 1;
    const e2 = e0 + 4;
    const e3 = e0 + 5;
    wallIndices.push(e0, e1, e2, e1, e3, e2);
  }

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(deckPositions, 3));
  deckGeom.setAttribute('normal', new THREE.Float32BufferAttribute(deckNormals, 3));
  deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(deckUvs, 2));
  deckGeom.setIndex(deckIndices);

  const wallGeom = new THREE.BufferGeometry();
  wallGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
  wallGeom.setAttribute('normal', new THREE.Float32BufferAttribute(wallNormals, 3));
  wallGeom.setIndex(wallIndices);

  return { deckGeom, wallGeom };
}

/**
 * Builds a low-poly trapezoidal Hong Kong water-filled Jersey barrier ("水馬").
 */
function createWaterBarrierGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.22, 0);
  shape.lineTo(0.22, 0);
  shape.lineTo(0.18, 0.24);
  shape.lineTo(0.11, 0.82);
  shape.lineTo(-0.11, 0.82);
  shape.lineTo(-0.18, 0.24);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1.46,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.02,
    bevelThickness: 0.02,
  });
  geom.translate(0, 0, -0.73);
  geom.rotateY(Math.PI / 2);
  return geom;
}

/**
 * Merges multiple displaced organic icosahedron lobes into a realistic asymmetrical
 * Hong Kong street-tree canopy (zero smooth cartoon balls!).
 */
function createOrganicTreeCanopyGeometry(): THREE.BufferGeometry {
  const lobes: readonly { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [
    { x: 0.0, y: 0.4, z: 0.0, sx: 1.5, sy: 1.15, sz: 1.45 },
    { x: -1.05, y: -0.05, z: 0.35, sx: 1.15, sy: 0.9, sz: 1.1 },
    { x: 1.0, y: 0.05, z: -0.25, sx: 1.2, sy: 0.92, sz: 1.15 },
    { x: 0.2, y: -0.1, z: -0.95, sx: 1.1, sy: 0.88, sz: 1.05 },
    { x: -0.3, y: 0.0, z: 0.95, sx: 1.12, sy: 0.85, sz: 1.05 },
  ];

  const positions: number[] = [];
  const uvs: number[] = [];

  for (const lobe of lobes) {
    const base = new THREE.IcosahedronGeometry(1, 1);
    const nonIdx = base.index ? base.toNonIndexed() : base;
    const posAttr = nonIdx.attributes.position;
    const uvAttr = nonIdx.attributes.uv;

    if (posAttr) {
      for (let i = 0; i < posAttr.count; i += 1) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);
        // Subtle deterministic organic irregularity per vertex
        const bump = 1 + 0.14 * Math.sin(vx * 5.2 + vy * 3.8) * Math.cos(vz * 4.7);
        positions.push(
          lobe.x + vx * lobe.sx * bump,
          lobe.y + vy * lobe.sy * bump,
          lobe.z + vz * lobe.sz * bump,
        );
        if (uvAttr) {
          uvs.push(uvAttr.getX(i), uvAttr.getY(i));
        } else {
          uvs.push(vx * 0.5 + 0.5, vz * 0.5 + 0.5);
        }
      }
    }
    base.dispose();
    if (nonIdx !== base) {
      nonIdx.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.computeVertexNormals();
  return merged;
}

/**
 * Builds a single-draw-call sculpted Hong Kong coastal mountain range encircling
 * the distant horizon (Lion Rock / Kowloon ridge silhouette with vertex-colored
 * vegetated slopes and rocky granite outcrops — zero smooth green spheres!).
 */
function createHkMountainRangeGeometry(): THREE.BufferGeometry {
  const segsTheta = 72;
  const segsRad = 7;
  const innerR = 112;
  const outerR = 230;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cBase = new THREE.Color(0x3a5b42);
  const cMid = new THREE.Color(0x4f724d);
  const cPeak = new THREE.Color(0x6d7f74);
  const cRock = new THREE.Color(0x7c868a);
  const tmpCol = new THREE.Color();

  for (let ir = 0; ir <= segsRad; ir += 1) {
    const rf = ir / segsRad; // 0 = inner base, 1 = outer skirt
    const radius = innerR + (outerR - innerR) * rf;
    // Mountain ridge peaks around rf = 0.55 and tapers smoothly to 0 at inner & outer rims
    const ridgeEnv = Math.sin(rf * Math.PI);

    for (let it = 0; it <= segsTheta; it += 1) {
      const tf = it / segsTheta;
      const theta = tf * Math.PI * 2;

      // Multi-octave harmonic HK mountain ridge profile (asymmetric Lion Rock / Kowloon peaks)
      const h1 = Math.sin(theta * 3 + 0.4) * 0.45 + 0.55;
      const h2 = Math.sin(theta * 7 - 1.2) * 0.28 + 0.28;
      const h3 = Math.cos(theta * 13 + rf * 5.2) * 0.14;
      const h4 = Math.sin(theta * 21 - rf * 8.4) * 0.06;
      const rawH = Math.max(0, (h1 + h2 + h3 + h4) * ridgeEnv);
      const y = ir === 0 || ir === segsRad ? -2.0 : rawH * 52.0 - 1.5;

      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      positions.push(x, y, z);

      const hNorm = Math.min(1, Math.max(0, y / 52.0));
      const rockMask = Math.max(0, Math.sin(theta * 11 + rf * 9.0) * 0.5 + 0.5);
      if (hNorm < 0.45) {
        tmpCol.copy(cBase).lerp(cMid, hNorm / 0.45);
      } else {
        tmpCol.copy(cMid).lerp(cPeak, (hNorm - 0.45) / 0.55);
      }
      if (hNorm > 0.55 && rockMask > 0.65) {
        tmpCol.lerp(cRock, 0.45);
      }
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const stride = segsTheta + 1;
  for (let ir = 0; ir < segsRad; ir += 1) {
    for (let it = 0; it < segsTheta; it += 1) {
      const a = ir * stride + it;
      const b = a + 1;
      const c = (ir + 1) * stride + it;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

interface PaintStrip {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly widthX: number;
  readonly lengthZ: number;
  readonly yawRad?: number;
  readonly pitchRad?: number;
}

function createPaintStripsInstanced(
  strips: readonly PaintStrip[],
  material: THREE.Material,
  sharedBoxGeom: THREE.BufferGeometry,
  name: string,
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(sharedBoxGeom, material, strips.length);
  inst.name = name;
  const dummy = new THREE.Object3D();
  strips.forEach((s, idx) => {
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(s.pitchRad ?? 0, s.yawRad ?? 0, 0, 'YXZ');
    dummy.scale.set(s.widthX, 0.014, s.lengthZ);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(inst);
  return inst;
}

/**
 * Builds the authentic PBR 3D Hong Kong Part B Maneuver Yard (DRV-040):
 * - 1024px PBR weathered concrete/asphalt ground & 15% slope ramp (albedo + bump + roughness)
 * - Traffic cones with 1.4m red/white striped sighting poles (雪糕筒棍)
 * - Yellow raised kerbs, double yellow lines, 1.0m LGV yellow box, & bay stencils
 * - Pale-blue HK municipal pedestrian railings (政府欄杆) with vertical pickets
 * - Alternating red/white 水馬 Jersey barriers & blue/white HK station signposts
 * - Weathered concrete plinth + transparent chain-link perimeter fence (never a blank grey box!)
 * - Sculpted HK mountain range, multi-cluster leafy trees, multi-wing 1024px HK estate towers & test pavilion
 * Budget: strictly < 50k tris, < 75 draw calls using InstancedMesh & strict mirror layers.
 */
export function buildPartBYardScene(
  spec: PartBYardSpec = PART_B_YARD_SPEC,
): PartBYardSceneHandle {
  const root = new THREE.Group();
  root.name = 'hk_part_b_yard_root';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const extraDisposables: { dispose(): void }[] = [];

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

  // Shared unit primitives for instancing
  const unitBoxGeom = trackGeom(new THREE.BoxGeometry(1, 1, 1));
  const coneBaseGeom = trackGeom(new THREE.BoxGeometry(0.4, 0.045, 0.4));
  const coneBodyGeom = trackGeom(new THREE.ConeGeometry(0.18, 0.68, 12));
  const coneCollarGeom = trackGeom(new THREE.CylinderGeometry(0.088, 0.128, 0.16, 12));
  const conePoleGeom = trackGeom(new THREE.CylinderGeometry(0.02, 0.024, 1.4, 8));
  const waterBarrierGeom = trackGeom(createWaterBarrierGeometry());
  const poleGeom = trackGeom(new THREE.CylinderGeometry(0.075, 0.105, 1, 8));
  const canopyGeom = trackGeom(createOrganicTreeCanopyGeometry());
  const mountainGeom = trackGeom(createHkMountainRangeGeometry());

  // 1024px PBR Procedural Textures (Node/Vitest-safe)
  const asphaltPbr = createWeatheredAsphaltPbrTextures(20, 18);
  const rampPbr = createWeatheredAsphaltPbrTextures(2, 16);
  if (asphaltPbr) extraDisposables.push(asphaltPbr);
  if (rampPbr) extraDisposables.push(rampPbr);

  const kerbYellowTex = trackTex(createYellowKerbTexture());
  const conePoleTex = trackTex(createStripedConePoleTexture());
  const estateTexA = trackTex(createHkEstateFacadeTexture('cream_harmony'));
  const estateTexB = trackTex(createHkEstateFacadeTexture('coastal_blue_grey'));
  const perimeterWallTex = trackTex(createPerimeterWallTexture());
  const chainLinkTex = trackTex(createChainLinkFenceTexture());
  const foliageTex = trackTex(createFoliageTexture());

  // Authentic HK PBR Materials
  const asphaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: asphaltPbr ? 0xffffff : 0x5c636c,
      map: asphaltPbr?.map ?? null,
      bumpMap: asphaltPbr?.bumpMap ?? null,
      bumpScale: 0.028,
      roughnessMap: asphaltPbr?.roughnessMap ?? null,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.65,
    }),
  );
  const rampDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: rampPbr ? 0xf6f8fa : 0x626c78,
      map: rampPbr?.map ?? null,
      bumpMap: rampPbr?.bumpMap ?? null,
      bumpScale: 0.026,
      roughnessMap: rampPbr?.roughnessMap ?? null,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.65,
    }),
  );
  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: perimeterWallTex ? 0xffffff : 0xa6b0bc,
      map: perimeterWallTex,
      roughness: 0.84,
      metalness: 0.04,
    }),
  );
  const chainLinkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: chainLinkTex,
      transparent: true,
      alphaTest: 0.25,
      roughness: 0.42,
      metalness: 0.65,
      side: THREE.DoubleSide,
    }),
  );
  const kerbYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: kerbYellowTex ? 0xffffff : 0xeab308,
      map: kerbYellowTex,
      roughness: 0.66,
      metalness: 0.05,
    }),
  );
  const whitePaintMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.58, metalness: 0.02 }),
  );
  const yellowPaintMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.52, metalness: 0.04 }),
  );
  const coneBaseMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.9, metalness: 0.04 }),
  );
  const coneOrangeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.38, metalness: 0.06 }),
  );
  const coneWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe2e8f0,
      emissiveIntensity: 0.16,
      roughness: 0.3,
      metalness: 0.12,
    }),
  );
  const conePoleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: conePoleTex ? 0xffffff : 0xef4444,
      map: conePoleTex,
      roughness: 0.34,
      metalness: 0.08,
    }),
  );
  const hkRailingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x62c2e6,
      roughness: 0.36,
      metalness: 0.34,
      envMapIntensity: 0.95,
    }),
  );
  const waterBarrierRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.06 }),
  );
  const waterBarrierWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42, metalness: 0.06 }),
  );
  const hkEstateMatA = trackMat(
    new THREE.MeshStandardMaterial({
      color: estateTexA ? 0xffffff : 0xdcd4c6,
      map: estateTexA,
      roughness: 0.72,
      metalness: 0.12,
      envMapIntensity: 0.65,
    }),
  );
  const hkEstateMatB = trackMat(
    new THREE.MeshStandardMaterial({
      color: estateTexB ? 0xffffff : 0xd0dce8,
      map: estateTexB,
      roughness: 0.7,
      metalness: 0.14,
      envMapIntensity: 0.7,
    }),
  );
  const hkRoofPenthouseMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x9aa6b5, roughness: 0.84, metalness: 0.08 }),
  );
  const lampPostMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.36, metalness: 0.68 }),
  );
  const lampHeadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xfff7d6,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    }),
  );
  const signPostMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4, metalness: 0.6 }),
  );
  const trunkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x4e3c2e, roughness: 0.94, metalness: 0.02 }),
  );
  const treeFoliageMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: foliageTex ? 0xffffff : 0x356e3e,
      map: foliageTex,
      roughness: 0.82,
      metalness: 0.02,
      envMapIntensity: 0.45,
    }),
  );
  const mountainMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const surroundGroundMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x436044, roughness: 0.95, metalness: 0 }),
  );
  const shelterRoofMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.42, metalness: 0.25 }),
  );

  // ============================================================================
  // 1. Main Yard 1024px PBR Concrete/Asphalt Compound (mirror-visible)
  // ============================================================================
  const yardW = spec.halfWidthX * 2;
  const yardL = spec.halfLengthZ * 2;
  const yardGroundGeom = trackGeom(new THREE.PlaneGeometry(yardW, yardL));
  const yardGround = new THREE.Mesh(yardGroundGeom, asphaltMat);
  yardGround.name = 'yard_asphalt';
  yardGround.rotation.x = -Math.PI / 2;
  yardGround.receiveShadow = true;
  enableMirrorVisible(yardGround);
  root.add(yardGround);

  const outerGroundGeom = trackGeom(new THREE.PlaneGeometry(460, 460));
  const outerGround = new THREE.Mesh(outerGroundGeom, surroundGroundMat);
  outerGround.name = 'outer_terrain';
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.05;
  setDecorOnly(outerGround);
  root.add(outerGround);

  // ============================================================================
  // 2. Sculpted 15% Slope Ramp Deck + Embankment Walls (mirror-visible)
  // ============================================================================
  const { deckGeom, wallGeom } = createRampGeometry(spec);
  trackGeom(deckGeom);
  trackGeom(wallGeom);
  const rampDeckMesh = new THREE.Mesh(deckGeom, rampDeckMat);
  rampDeckMesh.name = 'part_b_ramp_deck';
  rampDeckMesh.receiveShadow = true;
  enableMirrorVisible(rampDeckMesh);
  root.add(rampDeckMesh);

  const rampWallMesh = new THREE.Mesh(wallGeom, concreteMat);
  rampWallMesh.name = 'part_b_ramp_walls';
  enableMirrorVisible(rampWallMesh);
  root.add(rampWallMesh);

  // ============================================================================
  // 3. White & Yellow Road Markings + Painted Bay Stencils (mirror-visible)
  // ============================================================================
  const lineW = 0.14;
  const yPaint = 0.014;
  const whiteStrips: PaintStrip[] = [
    // S-Bay
    { x: -27.3, y: yPaint, z: -22.0, widthX: lineW, lengthZ: 6.5 },
    { x: -26.0, y: yPaint, z: -25.25, widthX: 2.6, lengthZ: lineW },
    { x: -26.0, y: yPaint, z: -18.75, widthX: 2.6, lengthZ: lineW },
    { x: -24.7, y: yPaint, z: -24.2, widthX: lineW, lengthZ: 1.5 },
    { x: -24.7, y: yPaint, z: -22.0, widthX: lineW, lengthZ: 1.5 },
    { x: -24.7, y: yPaint, z: -19.8, widthX: lineW, lengthZ: 1.5 },

    // L-Bay
    { x: 2.6, y: yPaint, z: -28.0, widthX: lineW, lengthZ: 6.0 },
    { x: 5.4, y: yPaint, z: -28.0, widthX: lineW, lengthZ: 6.0 },
    { x: 4.0, y: yPaint, z: -31.0, widthX: 2.8, lengthZ: lineW },
    { x: 3.2, y: yPaint, z: -25.0, widthX: 0.9, lengthZ: lineW },
    { x: 4.8, y: yPaint, z: -25.0, widthX: 0.9, lengthZ: lineW },
    { x: 4.0, y: yPaint, z: -17.3, widthX: 16.0, lengthZ: lineW },

    // 3-Point Turn
    { x: -20.0, y: yPaint, z: 18.4, widthX: 28.0, lengthZ: lineW },
    { x: -20.0, y: yPaint, z: 25.6, widthX: 28.0, lengthZ: lineW },
    ...Array.from({ length: 7 }, (_, i) => ({
      x: -32.0 + i * 4.0,
      y: yPaint,
      z: 22.0,
      widthX: 1.8,
      lengthZ: 0.12,
    })),

    // 15% Slope Stop Line & Divider
    {
      x: 30.0,
      y: sampleRampCenterline(17.5).y + 0.025,
      z: 17.5,
      widthX: 8.6,
      lengthZ: 0.36,
      pitchRad: Math.atan(0.15),
    },
    {
      x: 30.0,
      y: sampleRampCenterline(20.0).y + 0.025,
      z: 20.0,
      widthX: 0.12,
      lengthZ: Math.hypot(20, 3.0),
      pitchRad: Math.atan(0.15),
    },

    // Yard perimeter white border
    { x: 0, y: yPaint, z: -spec.halfLengthZ + 1, widthX: yardW - 2, lengthZ: 0.2 },
    { x: 0, y: yPaint, z: spec.halfLengthZ - 1, widthX: yardW - 2, lengthZ: 0.2 },
    { x: -spec.halfWidthX + 1, y: yPaint, z: 0, widthX: 0.2, lengthZ: yardL - 2 },
    { x: spec.halfWidthX - 1, y: yPaint, z: 0, widthX: 0.2, lengthZ: yardL - 2 },
  ];
  root.add(createPaintStripsInstanced(whiteStrips, whitePaintMat, unitBoxGeom, 'yard_white_markings'));

  const slopeLen = Math.hypot(20, 3.0);
  const slopePitch = Math.atan(0.15);
  const slopeMidY = sampleRampCenterline(20.0).y + 0.025;

  const yellowStrips: PaintStrip[] = [
    // 1.0 m LGV rear stopping box inside L-Bay
    { x: 4.0, y: yPaint + 0.004, z: -30.0, widthX: 2.8, lengthZ: 0.15 },
    { x: 4.0, y: yPaint + 0.004, z: -30.93, widthX: 2.8, lengthZ: 0.15 },
    { x: 2.67, y: yPaint + 0.004, z: -30.5, widthX: 0.15, lengthZ: 1.0 },
    { x: 5.33, y: yPaint + 0.004, z: -30.5, widthX: 0.15, lengthZ: 1.0 },
    { x: 3.15, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 3.72, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 4.28, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 4.85, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },

    // Authentic HK double yellow kerb lines on 15% slope & 3-pt turn
    { x: 25.65, y: slopeMidY, z: 20.0, widthX: 0.11, lengthZ: slopeLen, pitchRad: slopePitch },
    { x: 25.88, y: slopeMidY, z: 20.0, widthX: 0.11, lengthZ: slopeLen, pitchRad: slopePitch },
    { x: 34.35, y: slopeMidY, z: 20.0, widthX: 0.11, lengthZ: slopeLen, pitchRad: slopePitch },
    { x: 34.12, y: slopeMidY, z: 20.0, widthX: 0.11, lengthZ: slopeLen, pitchRad: slopePitch },
    { x: -20.0, y: yPaint + 0.002, z: 18.62, widthX: 28.0, lengthZ: 0.1 },
    { x: -20.0, y: yPaint + 0.002, z: 25.38, widthX: 28.0, lengthZ: 0.1 },
    {
      x: 30.0,
      y: sampleRampCenterline(30.0).y + 0.025,
      z: 30.0,
      widthX: 8.4,
      lengthZ: 0.25,
      pitchRad: slopePitch,
    },
    {
      x: 30.0,
      y: sampleRampCenterline(10.0).y + 0.025,
      z: 10.0,
      widthX: 8.4,
      lengthZ: 0.25,
      pitchRad: slopePitch,
    },
  ];
  root.add(createPaintStripsInstanced(yellowStrips, yellowPaintMat, unitBoxGeom, 'yard_yellow_markings'));

  const addGroundStencil = (cfg: {
    name: string;
    primary: string;
    secondary: string;
    colorHex: string;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    yawRad?: number;
    pitchRad?: number;
  }) => {
    const tex = trackTex(createGroundStencilTexture(cfg.primary, cfg.secondary, cfg.colorHex));
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: tex ? 0xffffff : cfg.colorHex,
        map: tex,
        transparent: true,
        opacity: tex ? 0.92 : 0.0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    const geom = trackGeom(new THREE.PlaneGeometry(cfg.w, cfg.h));
    geom.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = cfg.name;
    mesh.position.set(cfg.x, cfg.y, cfg.z);
    mesh.rotation.set(cfg.pitchRad ?? 0, cfg.yawRad ?? 0, 0, 'YXZ');
    enableMirrorVisible(mesh);
    root.add(mesh);
  };

  addGroundStencil({
    name: 'stencil_s_bay',
    primary: 'S位',
    secondary: 'S-BAY',
    colorHex: '#f8fafc',
    x: -26.0,
    y: 0.02,
    z: -22.0,
    w: 2.1,
    h: 1.25,
    yawRad: Math.PI / 2,
  });
  addGroundStencil({
    name: 'stencil_l_bay',
    primary: 'L位',
    secondary: 'L-BAY',
    colorHex: '#f8fafc',
    x: 4.0,
    y: 0.02,
    z: -27.4,
    w: 2.2,
    h: 1.25,
  });
  addGroundStencil({
    name: 'stencil_lgv_box',
    primary: 'LGV',
    secondary: '1m BOX',
    colorHex: '#facc15',
    x: 4.0,
    y: 0.022,
    z: -30.48,
    w: 2.2,
    h: 0.9,
  });
  addGroundStencil({
    name: 'stencil_3pt_turn',
    primary: '掉頭',
    secondary: '3-PT TURN',
    colorHex: '#f8fafc',
    x: -20.0,
    y: 0.02,
    z: 22.0,
    w: 4.2,
    h: 2.1,
    yawRad: -Math.PI / 2,
  });
  addGroundStencil({
    name: 'stencil_slope',
    primary: '15%斜路',
    secondary: 'STOP 停',
    colorHex: '#facc15',
    x: 30.0,
    y: sampleRampCenterline(23.5).y + 0.03,
    z: 23.5,
    w: 4.4,
    h: 2.2,
    pitchRad: slopePitch,
  });

  // ============================================================================
  // 4. Instanced Yellow Raised HK Kerbs, Traffic Cones + 1.4m Poles & Railings
  // ============================================================================
  const kerbInst = new THREE.InstancedMesh(unitBoxGeom, kerbYellowMat, spec.kerbs.length);
  kerbInst.name = 'yard_kerbs';
  kerbInst.castShadow = true;
  kerbInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  spec.kerbs.forEach((k, idx) => {
    dummy.position.set(k.center.x, k.center.y, k.center.z);
    dummy.rotation.set(k.pitchRad ?? 0, k.yawRad, 0, 'YXZ');
    dummy.scale.set(k.size.x, k.size.y, k.size.z);
    dummy.updateMatrix();
    kerbInst.setMatrixAt(idx, dummy.matrix);
  });
  kerbInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(kerbInst);
  root.add(kerbInst);

  const coneBases = new THREE.InstancedMesh(coneBaseGeom, coneBaseMat, spec.cones.length);
  coneBases.name = 'yard_cones_base';
  const coneBodies = new THREE.InstancedMesh(coneBodyGeom, coneOrangeMat, spec.cones.length);
  coneBodies.name = 'yard_cones_body';
  coneBodies.castShadow = true;
  const coneCollars = new THREE.InstancedMesh(coneCollarGeom, coneWhiteMat, spec.cones.length);
  coneCollars.name = 'yard_cones_collar';
  const conePoles = new THREE.InstancedMesh(conePoleGeom, conePoleMat, spec.cones.length);
  conePoles.name = 'yard_cone_poles';
  conePoles.castShadow = true;

  spec.cones.forEach((c, idx) => {
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);

    dummy.position.set(c.position.x, c.position.y + 0.022, c.position.z);
    dummy.updateMatrix();
    coneBases.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(c.position.x, c.position.y + c.heightM * 0.5 + 0.03, c.position.z);
    dummy.updateMatrix();
    coneBodies.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(c.position.x, c.position.y + c.heightM * 0.57 + 0.03, c.position.z);
    dummy.updateMatrix();
    coneCollars.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(c.position.x, c.position.y + 0.72, c.position.z);
    dummy.updateMatrix();
    conePoles.setMatrixAt(idx, dummy.matrix);
  });
  coneBases.instanceMatrix.needsUpdate = true;
  coneBodies.instanceMatrix.needsUpdate = true;
  coneCollars.instanceMatrix.needsUpdate = true;
  conePoles.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(coneBases);
  enableMirrorVisible(coneBodies);
  enableMirrorVisible(coneCollars);
  enableMirrorVisible(conePoles);
  root.add(coneBases, coneBodies, coneCollars, conePoles);

  // Pale-Blue HK Municipal Pedestrian Railings (政府欄杆)
  const railBarCount = spec.railings.length * 2;
  const railPostCount = spec.railings.length * 2;
  const picketsPerPanel = 5;
  const railPicketCount = spec.railings.length * picketsPerPanel;

  const railBars = new THREE.InstancedMesh(unitBoxGeom, hkRailingMat, railBarCount);
  railBars.name = 'yard_railings_bars';
  const railPosts = new THREE.InstancedMesh(unitBoxGeom, hkRailingMat, railPostCount);
  railPosts.name = 'yard_railings_posts';
  const railPickets = new THREE.InstancedMesh(unitBoxGeom, hkRailingMat, railPicketCount);
  railPickets.name = 'yard_railings_pickets';

  let barIdx = 0;
  let postIdx = 0;
  let picketIdx = 0;
  for (const seg of spec.railings) {
    const cosY = Math.cos(seg.yawRad);
    const sinY = Math.sin(seg.yawRad);
    const sinP = Math.sin(seg.pitchRad);

    for (const h of [0.96, 0.2]) {
      dummy.position.set(seg.position.x, seg.position.y + h, seg.position.z);
      dummy.rotation.set(0, seg.yawRad, seg.pitchRad, 'YXZ');
      dummy.scale.set(seg.lengthM, 0.055, 0.055);
      dummy.updateMatrix();
      railBars.setMatrixAt(barIdx++, dummy.matrix);
    }

    for (const offset of [-seg.lengthM * 0.46, seg.lengthM * 0.46]) {
      const px = seg.position.x + cosY * offset;
      const py = seg.position.y + sinP * offset + 0.5;
      const pz = seg.position.z - sinY * offset;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, seg.yawRad, 0);
      dummy.scale.set(0.065, 1.0, 0.065);
      dummy.updateMatrix();
      railPosts.setMatrixAt(postIdx++, dummy.matrix);
    }

    for (let p = 0; p < picketsPerPanel; p += 1) {
      const frac = -0.34 + (p / (picketsPerPanel - 1)) * 0.68;
      const offset = seg.lengthM * frac;
      const px = seg.position.x + cosY * offset;
      const py = seg.position.y + sinP * offset + 0.58;
      const pz = seg.position.z - sinY * offset;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, seg.yawRad, 0);
      dummy.scale.set(0.032, 0.74, 0.032);
      dummy.updateMatrix();
      railPickets.setMatrixAt(picketIdx++, dummy.matrix);
    }
  }
  railBars.instanceMatrix.needsUpdate = true;
  railPosts.instanceMatrix.needsUpdate = true;
  railPickets.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(railBars);
  enableMirrorVisible(railPosts);
  enableMirrorVisible(railPickets);
  root.add(railBars, railPosts, railPickets);

  // Alternating Red-and-White Water-Filled Jersey Barriers ("水馬")
  const barrierPlacements: readonly { x: number; z: number; yawRad: number }[] = [
    ...Array.from({ length: 6 }, (_, i) => ({ x: -29.8, z: -26.0 + i * 1.6, yawRad: Math.PI / 2 })),
    ...Array.from({ length: 8 }, (_, i) => ({ x: -1.6 + i * 1.6, z: -33.2, yawRad: 0 })),
    ...Array.from({ length: 5 }, (_, i) => ({ x: -13.5, z: -32.0 + i * 1.6, yawRad: Math.PI / 2 })),
    ...Array.from({ length: 5 }, (_, i) => ({ x: 16.5, z: -32.0 + i * 1.6, yawRad: Math.PI / 2 })),
    ...Array.from({ length: 4 }, (_, i) => ({ x: 14.0 + i * 1.6, z: 36.5, yawRad: 0 })),
  ];
  const redBarriers = barrierPlacements.filter((_, i) => i % 2 === 0);
  const whiteBarriers = barrierPlacements.filter((_, i) => i % 2 === 1);

  const redBarrierInst = new THREE.InstancedMesh(waterBarrierGeom, waterBarrierRedMat, redBarriers.length);
  redBarrierInst.name = 'yard_water_barriers_red';
  redBarrierInst.castShadow = true;
  redBarriers.forEach((b, i) => {
    dummy.position.set(b.x, 0, b.z);
    dummy.rotation.set(0, b.yawRad, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    redBarrierInst.setMatrixAt(i, dummy.matrix);
  });
  redBarrierInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(redBarrierInst);

  const whiteBarrierInst = new THREE.InstancedMesh(
    waterBarrierGeom,
    waterBarrierWhiteMat,
    whiteBarriers.length,
  );
  whiteBarrierInst.name = 'yard_water_barriers_white';
  whiteBarrierInst.castShadow = true;
  whiteBarriers.forEach((b, i) => {
    dummy.position.set(b.x, 0, b.z);
    dummy.rotation.set(0, b.yawRad, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    whiteBarrierInst.setMatrixAt(i, dummy.matrix);
  });
  whiteBarrierInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(whiteBarrierInst);
  root.add(redBarrierInst, whiteBarrierInst);

  // ============================================================================
  // 5. Blue-and-White Hong Kong Driving Test Station Signposts + Control Pavilion
  // ============================================================================
  const signDefs: readonly {
    id: string;
    zh: string;
    en: string;
    badge: string;
    x: number;
    y: number;
    z: number;
    yawRad: number;
    boardW: number;
    boardH: number;
  }[] = [
    {
      id: 'sign_s_bay',
      zh: 'S位泊車',
      en: 'S-BAY PARKING',
      badge: 'PART B · 1',
      x: -29.2,
      y: 0,
      z: -26.8,
      yawRad: 0.45,
      boardW: 2.3,
      boardH: 1.15,
    },
    {
      id: 'sign_l_bay',
      zh: 'L位泊車 (LGV)',
      en: 'L-BAY · 1m BOX',
      badge: 'PART B · 2',
      x: 7.4,
      y: 0,
      z: -32.2,
      yawRad: -0.2,
      boardW: 2.3,
      boardH: 1.15,
    },
    {
      id: 'sign_3pt',
      zh: '窄路掉頭',
      en: '3-POINT TURN',
      badge: 'PART B · 3',
      x: -18.5,
      y: 0,
      z: 16.5,
      yawRad: -Math.PI / 2,
      boardW: 2.3,
      boardH: 1.15,
    },
    {
      id: 'sign_slope',
      zh: '15% 斜路開車',
      en: '15% HILL START',
      badge: 'PART B · 4',
      x: 36.4,
      y: 0,
      z: 30.2,
      yawRad: -0.35,
      boardW: 2.4,
      boardH: 1.2,
    },
    {
      id: 'sign_yard_welcome',
      zh: '香港駕駛乙部考場',
      en: 'HK PART B MANEUVER YARD',
      badge: '考場',
      x: 0,
      y: 0,
      z: -45.5,
      yawRad: 0,
      boardW: 5.2,
      boardH: 1.8,
    },
  ];

  const signPostsInst = new THREE.InstancedMesh(poleGeom, signPostMat, signDefs.length * 2);
  signPostsInst.name = 'yard_station_sign_posts';
  let spIdx = 0;

  for (const sd of signDefs) {
    const tex = trackTex(createHkStationSignTexture(sd.zh, sd.en, sd.badge));
    const boardMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: tex ? 0xffffff : 0x1d4ed8,
        map: tex,
        roughness: 0.38,
        metalness: 0.14,
      }),
    );
    const boardGeom = trackGeom(new THREE.BoxGeometry(sd.boardW, sd.boardH, 0.08));
    const boardMesh = new THREE.Mesh(boardGeom, [
      signPostMat,
      signPostMat,
      signPostMat,
      signPostMat,
      boardMat,
      signPostMat,
    ]);
    boardMesh.name = sd.id;
    boardMesh.position.set(sd.x, sd.y + 2.35, sd.z);
    boardMesh.rotation.y = sd.yawRad;
    boardMesh.castShadow = true;
    enableMirrorVisible(boardMesh);
    root.add(boardMesh);

    const cosY = Math.cos(sd.yawRad);
    const sinY = Math.sin(sd.yawRad);
    const postHalfSpan = sd.boardW * 0.34;
    for (const side of [-1, 1]) {
      dummy.position.set(
        sd.x + cosY * side * postHalfSpan,
        sd.y + 1.18,
        sd.z - sinY * side * postHalfSpan,
      );
      dummy.rotation.set(0, sd.yawRad, 0);
      dummy.scale.set(0.65, 2.36, 0.65);
      dummy.updateMatrix();
      signPostsInst.setMatrixAt(spIdx++, dummy.matrix);
    }
  }
  signPostsInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(signPostsInst);
  root.add(signPostsInst);

  // Examiner waiting canopy pavilion along west yard apron (outside all active maneuver bays)
  const shelterGroup = new THREE.Group();
  shelterGroup.name = 'decor_examiner_shelter';
  const shelterCanopy = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(4.2, 0.28, 9.2)), shelterRoofMat);
  shelterCanopy.position.set(-44.5, 3.2, -4.0);
  shelterCanopy.castShadow = true;
  const shelterDesk = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(2.4, 2.5, 4.6)), concreteMat);
  shelterDesk.position.set(-45.2, 1.25, -4.0);
  shelterGroup.add(shelterCanopy, shelterDesk);
  setDecorOnly(shelterGroup);
  root.add(shelterGroup);

  // ============================================================================
  // 6. Weathered Concrete Plinth (0.85m) + See-Through Galvanized Chain-Link Fence (1.7m)
  // Eliminates the flat grey prison wall when driving near the yard edge!
  // ============================================================================
  const plinthStrips: PaintStrip[] = [
    { x: 0, y: 0.42, z: -spec.halfLengthZ, widthX: yardW, lengthZ: 0.34 },
    { x: 0, y: 0.42, z: spec.halfLengthZ, widthX: yardW, lengthZ: 0.34 },
    { x: -spec.halfWidthX, y: 0.42, z: 0, widthX: 0.34, lengthZ: yardL },
    { x: spec.halfWidthX, y: 0.42, z: 0, widthX: 0.34, lengthZ: yardL },
  ];
  const fencePlinthInst = new THREE.InstancedMesh(unitBoxGeom, concreteMat, plinthStrips.length);
  fencePlinthInst.name = 'yard_perimeter_wall';
  plinthStrips.forEach((f, idx) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(f.widthX, 0.85, f.lengthZ);
    dummy.updateMatrix();
    fencePlinthInst.setMatrixAt(idx, dummy.matrix);
  });
  fencePlinthInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(fencePlinthInst);
  root.add(fencePlinthInst);

  // Transparent galvanized chain-link mesh above the concrete plinth (opens sightline to trees & HK skyline!)
  const fenceMeshH = 1.65;
  const fenceMeshY = 0.85 + fenceMeshH * 0.5;
  const fencePlaneNSGeom = trackGeom(new THREE.PlaneGeometry(yardW, fenceMeshH));
  const fencePlaneEWGeom = trackGeom(new THREE.PlaneGeometry(yardL, fenceMeshH));

  const fenceN = new THREE.Mesh(fencePlaneNSGeom, chainLinkMat);
  fenceN.position.set(0, fenceMeshY, -spec.halfLengthZ);
  const fenceS = new THREE.Mesh(fencePlaneNSGeom, chainLinkMat);
  fenceS.position.set(0, fenceMeshY, spec.halfLengthZ);
  const fenceW = new THREE.Mesh(fencePlaneEWGeom, chainLinkMat);
  fenceW.position.set(-spec.halfWidthX, fenceMeshY, 0);
  fenceW.rotation.y = Math.PI / 2;
  const fenceE = new THREE.Mesh(fencePlaneEWGeom, chainLinkMat);
  fenceE.position.set(spec.halfWidthX, fenceMeshY, 0);
  fenceE.rotation.y = Math.PI / 2;
  for (const fm of [fenceN, fenceS, fenceW, fenceE]) {
    enableMirrorVisible(fm);
    root.add(fm);
  }

  // ============================================================================
  // 7. Decorative Perimeter HK Skyline, Mountain Range, Lampposts & Organic Trees
  // (STRICTLY CULLED from mirrors: setDecorOnly!)
  // ============================================================================
  const towerPlacements: readonly { x: number; z: number; w: number; h: number; d: number }[] = [
    { x: -72, z: -52, w: 18, h: 46, d: 14 },
    { x: -42, z: -68, w: 22, h: 58, d: 16 },
    { x: -12, z: -70, w: 20, h: 42, d: 15 },
    { x: 18, z: -68, w: 22, h: 54, d: 16 },
    { x: 52, z: -64, w: 19, h: 44, d: 15 },
    { x: 74, z: -26, w: 16, h: 50, d: 18 },
    { x: 74, z: 12, w: 16, h: 40, d: 20 },
    { x: 70, z: 48, w: 18, h: 48, d: 16 },
    { x: 24, z: 68, w: 20, h: 38, d: 15 },
    { x: -16, z: 70, w: 22, h: 54, d: 16 },
    { x: -56, z: 64, w: 18, h: 44, d: 16 },
    { x: -74, z: 16, w: 16, h: 48, d: 18 },
    { x: -74, z: -18, w: 16, h: 40, d: 16 },
    { x: -58, z: -88, w: 20, h: 68, d: 16 },
    { x: 4, z: -92, w: 24, h: 74, d: 16 },
    { x: 66, z: -84, w: 20, h: 64, d: 16 },
  ];
  const towersA = towerPlacements.filter((_, i) => i % 2 === 0);
  const towersB = towerPlacements.filter((_, i) => i % 2 === 1);

  const towerMeshA = new THREE.InstancedMesh(unitBoxGeom, hkEstateMatA, towersA.length);
  towerMeshA.name = 'decor_hk_towers_a';
  towersA.forEach((b, i) => {
    dummy.position.set(b.x, b.h * 0.5, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    towerMeshA.setMatrixAt(i, dummy.matrix);
  });
  towerMeshA.instanceMatrix.needsUpdate = true;
  setDecorOnly(towerMeshA);

  const towerMeshB = new THREE.InstancedMesh(unitBoxGeom, hkEstateMatB, towersB.length);
  towerMeshB.name = 'decor_hk_towers_b';
  towersB.forEach((b, i) => {
    dummy.position.set(b.x, b.h * 0.5, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    towerMeshB.setMatrixAt(i, dummy.matrix);
  });
  towerMeshB.instanceMatrix.needsUpdate = true;
  setDecorOnly(towerMeshB);

  // Cruciform architectural setback wings giving HK Harmony/Trident estates true 3D silhouette depth!
  const towerWings = new THREE.InstancedMesh(unitBoxGeom, hkEstateMatB, towerPlacements.length);
  towerWings.name = 'decor_hk_tower_wings';
  towerPlacements.forEach((b, i) => {
    const wh = b.h * 0.86;
    dummy.position.set(b.x, wh * 0.5, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w * 0.44, wh, b.d * 1.48);
    dummy.updateMatrix();
    towerWings.setMatrixAt(i, dummy.matrix);
  });
  towerWings.instanceMatrix.needsUpdate = true;
  setDecorOnly(towerWings);

  // Rooftop lift-motor penthouses & water tanks
  const towerRoofs = new THREE.InstancedMesh(unitBoxGeom, hkRoofPenthouseMat, towerPlacements.length);
  towerRoofs.name = 'decor_hk_tower_roofs';
  towerPlacements.forEach((b, i) => {
    const ph = 4.5;
    dummy.position.set(b.x, b.h + ph * 0.5, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(b.w * 0.42, ph, b.d * 0.46);
    dummy.updateMatrix();
    towerRoofs.setMatrixAt(i, dummy.matrix);
  });
  towerRoofs.instanceMatrix.needsUpdate = true;
  setDecorOnly(towerRoofs);
  root.add(towerMeshA, towerMeshB, towerWings, towerRoofs);

  // Sculpted Hong Kong Coastal Mountain Range (1 draw call, organic multi-peak ridges!)
  const mountainRangeMesh = new THREE.Mesh(mountainGeom, mountainMat);
  mountainRangeMesh.name = 'decor_hk_mountains';
  setDecorOnly(mountainRangeMesh);
  root.add(mountainRangeMesh);

  // Instanced Yard Perimeter Lampposts + Arms + Luminaire Heads
  const lampCoords: readonly [number, number, number][] = [
    [-46, -42, 0],
    [-16, -42, 0],
    [16, -42, 0],
    [46, -42, 0],
    [-46, 0, Math.PI / 2],
    [46, 0, -Math.PI / 2],
    [-46, 42, Math.PI],
    [-16, 42, Math.PI],
    [16, 42, Math.PI],
    [46, 42, Math.PI],
  ];
  const lampPoles = new THREE.InstancedMesh(poleGeom, lampPostMat, lampCoords.length);
  lampPoles.name = 'decor_lampposts';
  const lampArms = new THREE.InstancedMesh(unitBoxGeom, lampPostMat, lampCoords.length);
  lampArms.name = 'decor_lamp_arms';
  const lampHeads = new THREE.InstancedMesh(unitBoxGeom, lampHeadMat, lampCoords.length);
  lampHeads.name = 'decor_lamp_heads';
  lampCoords.forEach(([x, z, yaw], i) => {
    dummy.position.set(x, 3.8, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 7.6, 1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);

    const armX = x + Math.sin(yaw) * 0.9;
    const armZ = z + Math.cos(yaw) * 0.9;
    dummy.position.set(armX, 7.55, armZ);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(0.11, 0.09, 1.85);
    dummy.updateMatrix();
    lampArms.setMatrixAt(i, dummy.matrix);

    const headX = x + Math.sin(yaw) * 1.75;
    const headZ = z + Math.cos(yaw) * 1.75;
    dummy.position.set(headX, 7.46, headZ);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(0.28, 0.1, 0.55);
    dummy.updateMatrix();
    lampHeads.setMatrixAt(i, dummy.matrix);
  });
  lampPoles.instanceMatrix.needsUpdate = true;
  lampArms.instanceMatrix.needsUpdate = true;
  lampHeads.instanceMatrix.needsUpdate = true;
  setDecorOnly(lampPoles);
  setDecorOnly(lampArms);
  setDecorOnly(lampHeads);
  root.add(lampPoles, lampArms, lampHeads);

  // Organic Multi-Cluster HK Street Trees (leaf-textured asymmetrical crowns + tall trunks!)
  const treeCoords: readonly [number, number][] = [
    [-56, -38],
    [-56, -16],
    [-56, 8],
    [-56, 34],
    [56, -36],
    [56, -10],
    [56, 18],
    [56, 40],
    [-38, -53],
    [-18, -53],
    [2, -53],
    [24, -53],
    [42, -53],
    [-36, 53],
    [-8, 53],
    [20, 53],
    [44, 53],
  ];
  const treeTrunks = new THREE.InstancedMesh(poleGeom, trunkMat, treeCoords.length);
  treeTrunks.name = 'decor_tree_trunks';
  const treeCanopies = new THREE.InstancedMesh(canopyGeom, treeFoliageMat, treeCoords.length);
  treeCanopies.name = 'decor_tree_canopies';
  treeCoords.forEach(([x, z], i) => {
    const hScale = 1.0 + (i % 3) * 0.2;
    dummy.position.set(x, 1.9 * hScale, z);
    dummy.rotation.set(0, i * 0.5, 0);
    dummy.scale.set(2.1, 3.8 * hScale, 2.1);
    dummy.updateMatrix();
    treeTrunks.setMatrixAt(i, dummy.matrix);

    const s = 1.15 + (i % 4) * 0.16;
    dummy.position.set(x, 4.3 * hScale, z);
    dummy.rotation.set(0, i * 1.15, 0);
    dummy.scale.set(s * 1.15, s, s * 1.1);
    dummy.updateMatrix();
    treeCanopies.setMatrixAt(i, dummy.matrix);
  });
  treeTrunks.instanceMatrix.needsUpdate = true;
  treeCanopies.instanceMatrix.needsUpdate = true;
  setDecorOnly(treeTrunks);
  setDecorOnly(treeCanopies);
  root.add(treeTrunks, treeCanopies);

  return {
    root,
    spec,
    getBudgetStats() {
      return computeSceneBudgetStats(root);
    },
    dispose() {
      root.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
      for (const g of geometries) {
        g.dispose();
      }
      for (const m of materials) {
        m.dispose();
      }
      for (const t of textures) {
        t.dispose();
      }
      for (const d of extraDisposables) {
        d.dispose();
      }
    },
  };
}
