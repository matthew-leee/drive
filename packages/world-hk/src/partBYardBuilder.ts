import * as THREE from 'three';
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

/**
 * Computes exact scene triangle count and draw call count across a Three.js hierarchy
 * so Vitest can enforce the M0 budget (< 50k tris, < 75 draw calls).
 */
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
 * Builds the continuous sculpted 15% ramp road deck + solid embankment walls
 * matching `sampleRampCenterline(z)` vertex-for-vertex.
 */
function createRampGeometry(spec: PartBYardSpec): {
  readonly deckGeom: THREE.BufferGeometry;
  readonly wallGeom: THREE.BufferGeometry;
} {
  const r = spec.ramp;
  const segmentsZ = 76; // 1.0 m longitudinal resolution from z=34 to z=-42
  const halfW = r.widthM * 0.5;

  const deckPositions: number[] = [];
  const deckNormals: number[] = [];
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

    // Deck left & right vertices
    deckPositions.push(r.centerX - halfW, y + 0.015, z);
    deckNormals.push(0, ny, nz);
    deckPositions.push(r.centerX + halfW, y + 0.015, z);
    deckNormals.push(0, ny, nz);

    // West embankment wall (bottom & top)
    wallPositions.push(r.centerX - halfW, 0, z);
    wallNormals.push(-1, 0, 0);
    wallPositions.push(r.centerX - halfW, y + 0.015, z);
    wallNormals.push(-1, 0, 0);

    // East embankment wall (bottom & top)
    wallPositions.push(r.centerX + halfW, 0, z);
    wallNormals.push(1, 0, 0);
    wallPositions.push(r.centerX + halfW, y + 0.015, z);
    wallNormals.push(1, 0, 0);
  }

  for (let i = 0; i < segmentsZ; i += 1) {
    // Deck quad
    const d0 = i * 2;
    const d1 = d0 + 1;
    const d2 = d0 + 2;
    const d3 = d0 + 3;
    deckIndices.push(d0, d1, d2, d1, d3, d2);

    // West wall quad (facing -X)
    const w0 = i * 4;
    const w1 = w0 + 1;
    const w2 = w0 + 4;
    const w3 = w0 + 5;
    wallIndices.push(w0, w2, w1, w1, w2, w3);

    // East wall quad (facing +X)
    const e0 = i * 4 + 2;
    const e1 = e0 + 1;
    const e2 = e0 + 4;
    const e3 = e0 + 5;
    wallIndices.push(e0, e1, e2, e1, e3, e2);
  }

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(deckPositions, 3));
  deckGeom.setAttribute('normal', new THREE.Float32BufferAttribute(deckNormals, 3));
  deckGeom.setIndex(deckIndices);

  const wallGeom = new THREE.BufferGeometry();
  wallGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
  wallGeom.setAttribute('normal', new THREE.Float32BufferAttribute(wallNormals, 3));
  wallGeom.setIndex(wallIndices);

  return { deckGeom, wallGeom };
}

/**
 * Helper to batch flat painted road markings (lines, bays, yellow boxes) into a single
 * merged InstancedMesh per color so draw calls stay ultra-low (< 75 total).
 */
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
 * Builds the procedural stylized 3D Hong Kong Part B Maneuver Yard.
 * Budget: < 50k tris, < 75 draw calls using THREE.InstancedMesh for cones, railings,
 * paint markings, kerbs, lampposts, trees, and perimeter HK blocks.
 */
export function buildPartBYardScene(
  spec: PartBYardSpec = PART_B_YARD_SPEC,
): PartBYardSceneHandle {
  const root = new THREE.Group();
  root.name = 'hk_part_b_yard_root';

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

  // Shared unit primitives for instancing
  const unitBoxGeom = trackGeom(new THREE.BoxGeometry(1, 1, 1));
  const coneBodyGeom = trackGeom(new THREE.ConeGeometry(0.18, 0.68, 10));
  const coneCollarGeom = trackGeom(new THREE.CylinderGeometry(0.085, 0.125, 0.16, 10));
  const poleGeom = trackGeom(new THREE.CylinderGeometry(0.08, 0.11, 1, 6));
  const canopyGeom = trackGeom(new THREE.DodecahedronGeometry(1.4, 0));

  // Stylized HK materials
  const asphaltMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x333a44, roughness: 0.92, metalness: 0.04 }),
  );
  const rampDeckMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3d4654, roughness: 0.88, metalness: 0.06 }),
  );
  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85, metalness: 0.05 }),
  );
  const kerbMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.82, metalness: 0.04 }),
  );
  const whitePaintMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6, metalness: 0.02 }),
  );
  const yellowPaintMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55, metalness: 0.04 }),
  );
  const coneOrangeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.5, metalness: 0.05 }),
  );
  const coneWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.1 }),
  );
  const railingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.35 }),
  );
  const hkBuildingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.8, metalness: 0.08 }),
  );
  const hkAccentBuildingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x8b7e74, roughness: 0.82, metalness: 0.05 }),
  );
  const lampPostMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5, metalness: 0.45 }),
  );
  const treeFoliageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2e7d4f, roughness: 0.85, metalness: 0.02 }),
  );
  const surroundGroundMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x233329, roughness: 0.95, metalness: 0 }),
  );

  // 1. Main Yard Asphalt Compound (mirror-visible)
  const yardW = spec.halfWidthX * 2;
  const yardL = spec.halfLengthZ * 2;
  const yardGroundGeom = trackGeom(new THREE.PlaneGeometry(yardW, yardL));
  const yardGround = new THREE.Mesh(yardGroundGeom, asphaltMat);
  yardGround.name = 'yard_asphalt';
  yardGround.rotation.x = -Math.PI / 2;
  yardGround.receiveShadow = true;
  enableMirrorVisible(yardGround);
  root.add(yardGround);

  // Outer perimeter ground apron (decor only)
  const outerGroundGeom = trackGeom(new THREE.PlaneGeometry(340, 340));
  const outerGround = new THREE.Mesh(outerGroundGeom, surroundGroundMat);
  outerGround.name = 'outer_terrain';
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.04;
  setDecorOnly(outerGround);
  root.add(outerGround);

  // 2. Sculpted 15% Slope Ramp Deck + Embankment Walls (mirror-visible)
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

  // 3. White Painted Markings (S-Bay, L-Bay, 3-Point Turn, Slope Stop Line, Yard Perimeter)
  const lineW = 0.14;
  const yPaint = 0.014;
  const whiteStrips: PaintStrip[] = [
    // S-Bay (center x=-26, z=-22, width=2.6 -> x in [-27.3, -24.7], length=6.5 -> z in [-25.25, -18.75])
    { x: -27.3, y: yPaint, z: -22.0, widthX: lineW, lengthZ: 6.5 },
    { x: -26.0, y: yPaint, z: -25.25, widthX: 2.6, lengthZ: lineW },
    { x: -26.0, y: yPaint, z: -18.75, widthX: 2.6, lengthZ: lineW },
    // S-Bay dashed entrance guide line on +X edge
    { x: -24.7, y: yPaint, z: -24.2, widthX: lineW, lengthZ: 1.5 },
    { x: -24.7, y: yPaint, z: -22.0, widthX: lineW, lengthZ: 1.5 },
    { x: -24.7, y: yPaint, z: -19.8, widthX: lineW, lengthZ: 1.5 },

    // L-Bay (center x=4, z=-28, width=2.8 -> x in [2.6, 5.4], length=6.0 -> z in [-31.0, -25.0])
    { x: 2.6, y: yPaint, z: -28.0, widthX: lineW, lengthZ: 6.0 },
    { x: 5.4, y: yPaint, z: -28.0, widthX: lineW, lengthZ: 6.0 },
    { x: 4.0, y: yPaint, z: -31.0, widthX: 2.8, lengthZ: lineW },
    // L-Bay entrance dashed threshold
    { x: 3.2, y: yPaint, z: -25.0, widthX: 0.9, lengthZ: lineW },
    { x: 4.8, y: yPaint, z: -25.0, widthX: 0.9, lengthZ: lineW },
    // L-Bay approach apron lane line
    { x: 4.0, y: yPaint, z: -17.3, widthX: 16.0, lengthZ: lineW },

    // 3-Point Turn Narrow Road lane markings (x in [-34, -6], z in [18.3, 25.7], center z=22.0)
    { x: -20.0, y: yPaint, z: 18.4, widthX: 28.0, lengthZ: lineW },
    { x: -20.0, y: yPaint, z: 25.6, widthX: 28.0, lengthZ: lineW },
    // Dashed centerline along 3-point turn road
    ...Array.from({ length: 7 }, (_, i) => ({
      x: -32.0 + i * 4.0,
      y: yPaint,
      z: 22.0,
      widthX: 1.8,
      lengthZ: 0.12,
    })),

    // 15% Slope Ramp stop line at z = 17.5 (exact ramp elevation + pitch)
    {
      x: 30.0,
      y: sampleRampCenterline(17.5).y + 0.025,
      z: 17.5,
      widthX: 8.6,
      lengthZ: 0.35,
      pitchRad: Math.atan(0.15),
    },
    // Slope ramp lane edge lines along constant 15% segment (z in [10, 30])
    {
      x: 25.7,
      y: sampleRampCenterline(20.0).y + 0.025,
      z: 20.0,
      widthX: lineW,
      lengthZ: Math.hypot(20, 3.0),
      pitchRad: Math.atan(0.15),
    },
    {
      x: 34.3,
      y: sampleRampCenterline(20.0).y + 0.025,
      z: 20.0,
      widthX: lineW,
      lengthZ: Math.hypot(20, 3.0),
      pitchRad: Math.atan(0.15),
    },
    // Slope ramp center divider
    {
      x: 30.0,
      y: sampleRampCenterline(20.0).y + 0.025,
      z: 20.0,
      widthX: 0.1,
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

  // 4. High-Contrast Yellow Markings: 1.0 m LGV Rear Stopping Box + Slope Warning Bars
  const yellowStrips: PaintStrip[] = [
    // 1.0 m LGV rear stopping box inside L-Bay: x in [2.6, 5.4], z in [-31.0, -30.0]
    { x: 4.0, y: yPaint + 0.004, z: -30.0, widthX: 2.8, lengthZ: 0.14 },
    { x: 4.0, y: yPaint + 0.004, z: -30.93, widthX: 2.8, lengthZ: 0.14 },
    { x: 2.67, y: yPaint + 0.004, z: -30.5, widthX: 0.14, lengthZ: 1.0 },
    { x: 5.33, y: yPaint + 0.004, z: -30.5, widthX: 0.14, lengthZ: 1.0 },
    // Crisp diagonal hatch bars inside the 1.0m LGV yellow zone
    { x: 3.15, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 3.72, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 4.28, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    { x: 4.85, y: yPaint + 0.004, z: -30.5, widthX: 0.12, lengthZ: 1.15, yawRad: Math.PI / 4 },
    // Slope zone entry/exit yellow warning bars
    {
      x: 30.0,
      y: sampleRampCenterline(30.0).y + 0.025,
      z: 30.0,
      widthX: 8.4,
      lengthZ: 0.25,
      pitchRad: Math.atan(0.15),
    },
    {
      x: 30.0,
      y: sampleRampCenterline(10.0).y + 0.025,
      z: 10.0,
      widthX: 8.4,
      lengthZ: 0.25,
      pitchRad: Math.atan(0.15),
    },
  ];
  root.add(createPaintStripsInstanced(yellowStrips, yellowPaintMat, unitBoxGeom, 'yard_yellow_markings'));

  // 5. Instanced Concrete Kerbs (mirror-visible)
  const kerbInst = new THREE.InstancedMesh(unitBoxGeom, kerbMat, spec.kerbs.length);
  kerbInst.name = 'yard_kerbs';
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

  // 6. Instanced Traffic Cones (orange body + reflective white collar, mirror-visible)
  const coneBodies = new THREE.InstancedMesh(coneBodyGeom, coneOrangeMat, spec.cones.length);
  coneBodies.name = 'yard_cones_body';
  const coneCollars = new THREE.InstancedMesh(coneCollarGeom, coneWhiteMat, spec.cones.length);
  coneCollars.name = 'yard_cones_collar';
  spec.cones.forEach((c, idx) => {
    dummy.position.set(c.position.x, c.position.y + c.heightM * 0.5, c.position.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coneBodies.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(c.position.x, c.position.y + c.heightM * 0.55, c.position.z);
    dummy.updateMatrix();
    coneCollars.setMatrixAt(idx, dummy.matrix);
  });
  coneBodies.instanceMatrix.needsUpdate = true;
  coneCollars.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(coneBodies);
  enableMirrorVisible(coneCollars);
  root.add(coneBodies, coneCollars);

  // 7. Instanced HK Pedestrian Railings (posts + horizontal bars, mirror-visible)
  const railBarCount = spec.railings.length * 2;
  const railPostCount = spec.railings.length * 2;
  const railBars = new THREE.InstancedMesh(unitBoxGeom, railingMat, railBarCount);
  railBars.name = 'yard_railings_bars';
  const railPosts = new THREE.InstancedMesh(unitBoxGeom, railingMat, railPostCount);
  railPosts.name = 'yard_railings_posts';

  let barIdx = 0;
  let postIdx = 0;
  for (const seg of spec.railings) {
    const cosY = Math.cos(seg.yawRad);
    const sinY = Math.sin(seg.yawRad);
    // Top bar & mid bar (bar length lies along local +X, so slope tilt is rotation around local Z!)
    for (const h of [0.92, 0.52]) {
      dummy.position.set(seg.position.x, seg.position.y + h, seg.position.z);
      dummy.rotation.set(0, seg.yawRad, seg.pitchRad, 'YXZ');
      dummy.scale.set(seg.lengthM, 0.055, 0.055);
      dummy.updateMatrix();
      railBars.setMatrixAt(barIdx++, dummy.matrix);
    }
    // Two vertical posts per railing panel (follow slope elevation along bar span)
    const sinP = Math.sin(seg.pitchRad);
    for (const offset of [-seg.lengthM * 0.42, seg.lengthM * 0.42]) {
      const px = seg.position.x + cosY * offset;
      const py = seg.position.y + sinP * offset + 0.5;
      const pz = seg.position.z - sinY * offset;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, seg.yawRad, 0);
      dummy.scale.set(0.06, 1.0, 0.06);
      dummy.updateMatrix();
      railPosts.setMatrixAt(postIdx++, dummy.matrix);
    }
  }
  railBars.instanceMatrix.needsUpdate = true;
  railPosts.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(railBars);
  enableMirrorVisible(railPosts);
  root.add(railBars, railPosts);

  // 8. Decorative Perimeter Props (STRICTLY CULLED from mirrors: setDecorOnly!)
  // 8a. Perimeter HK stylized residential towers (instanced)
  const towerPlacements: readonly { x: number; z: number; w: number; h: number; d: number }[] = [
    { x: -70, z: -50, w: 18, h: 42, d: 14 },
    { x: -42, z: -66, w: 20, h: 52, d: 16 },
    { x: -12, z: -68, w: 18, h: 38, d: 15 },
    { x: 18, z: -66, w: 22, h: 48, d: 16 },
    { x: 52, z: -62, w: 18, h: 40, d: 14 },
    { x: 72, z: -26, w: 16, h: 46, d: 18 },
    { x: 72, z: 12, w: 16, h: 36, d: 20 },
    { x: 68, z: 48, w: 18, h: 44, d: 16 },
    { x: 24, z: 66, w: 20, h: 34, d: 14 },
    { x: -16, z: 68, w: 22, h: 50, d: 15 },
    { x: -56, z: 62, w: 18, h: 40, d: 16 },
    { x: -72, z: 16, w: 16, h: 44, d: 18 },
    { x: -72, z: -18, w: 16, h: 36, d: 16 },
  ];
  const towersA = towerPlacements.filter((_, i) => i % 2 === 0);
  const towersB = towerPlacements.filter((_, i) => i % 2 === 1);

  const towerMeshA = new THREE.InstancedMesh(unitBoxGeom, hkBuildingMat, towersA.length);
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

  const towerMeshB = new THREE.InstancedMesh(unitBoxGeom, hkAccentBuildingMat, towersB.length);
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
  root.add(towerMeshA, towerMeshB);

  // 8b. Instanced Yard Perimeter Lampposts (decor only)
  const lampCoords: readonly [number, number][] = [
    [-46, -42],
    [-16, -42],
    [16, -42],
    [46, -42],
    [-46, 0],
    [46, 0],
    [-46, 42],
    [-16, 42],
    [16, 42],
    [46, 42],
  ];
  const lampPoles = new THREE.InstancedMesh(poleGeom, lampPostMat, lampCoords.length);
  lampPoles.name = 'decor_lampposts';
  lampCoords.forEach(([x, z], i) => {
    dummy.position.set(x, 3.6, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 7.2, 1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);
  });
  lampPoles.instanceMatrix.needsUpdate = true;
  setDecorOnly(lampPoles);
  root.add(lampPoles);

  // 8c. Instanced Perimeter Trees (decor only)
  const treeCoords: readonly [number, number][] = [
    [-55, -36],
    [-55, -12],
    [-55, 12],
    [-55, 36],
    [55, -36],
    [55, -8],
    [55, 22],
    [55, 42],
    [-34, -52],
    [0, -52],
    [34, -52],
    [-34, 52],
    [0, 52],
    [34, 52],
  ];
  const treeTrunks = new THREE.InstancedMesh(poleGeom, hkAccentBuildingMat, treeCoords.length);
  treeTrunks.name = 'decor_tree_trunks';
  const treeCanopies = new THREE.InstancedMesh(canopyGeom, treeFoliageMat, treeCoords.length);
  treeCanopies.name = 'decor_tree_canopies';
  treeCoords.forEach(([x, z], i) => {
    dummy.position.set(x, 1.4, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1.8, 2.8, 1.8);
    dummy.updateMatrix();
    treeTrunks.setMatrixAt(i, dummy.matrix);

    const s = 1.15 + (i % 3) * 0.18;
    dummy.position.set(x, 3.8, z);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(s, s * 1.1, s);
    dummy.updateMatrix();
    treeCanopies.setMatrixAt(i, dummy.matrix);
  });
  treeTrunks.instanceMatrix.needsUpdate = true;
  treeCanopies.instanceMatrix.needsUpdate = true;
  setDecorOnly(treeTrunks);
  setDecorOnly(treeCanopies);
  root.add(treeTrunks, treeCanopies);

  // 8d. Simple Perimeter Boundary Fence Wall (mirror-visible so mirrors show yard horizon cleanly)
  const fenceStrips: PaintStrip[] = [
    { x: 0, y: 0.75, z: -spec.halfLengthZ, widthX: yardW, lengthZ: 0.3 },
    { x: 0, y: 0.75, z: spec.halfLengthZ, widthX: yardW, lengthZ: 0.3 },
    { x: -spec.halfWidthX, y: 0.75, z: 0, widthX: 0.3, lengthZ: yardL },
    { x: spec.halfWidthX, y: 0.75, z: 0, widthX: 0.3, lengthZ: yardL },
  ];
  const fenceInst = new THREE.InstancedMesh(unitBoxGeom, concreteMat, fenceStrips.length);
  fenceInst.name = 'yard_perimeter_wall';
  fenceStrips.forEach((f, idx) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(f.widthX, 1.5, f.lengthZ);
    dummy.updateMatrix();
    fenceInst.setMatrixAt(idx, dummy.matrix);
  });
  fenceInst.instanceMatrix.needsUpdate = true;
  enableMirrorVisible(fenceInst);
  root.add(fenceInst);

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
    },
  };
}
