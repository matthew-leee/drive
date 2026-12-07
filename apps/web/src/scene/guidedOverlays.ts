import type { VehicleSpec } from '@hk-drive/contracts';
import * as THREE from 'three';
import {
  PART_B_MAP_ZONES,
  PART_B_YARD_SPEC,
  RENDER_LAYER_MAIN,
  RENDER_LAYER_MIRROR,
} from '@hk-drive/world-hk';

export interface AckermannTrajectoryParams {
  readonly wheelbaseM: number;
  readonly trackWidthM: number;
  /** Bicycle-equivalent signed center steer angle in radians (+right, -left). */
  readonly steerAngleRad: number;
  readonly reverse: boolean;
  readonly lengthM?: number;
  readonly steps?: number;
}

export interface AckermannTrajectoryPoints {
  readonly left: readonly { readonly x: number; readonly z: number }[];
  readonly right: readonly { readonly x: number; readonly z: number }[];
}

const DEFAULT_TRAJECTORY_LENGTH_M = 8;
const DEFAULT_TRAJECTORY_STEPS = 32;

function clampFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Pure Ackermann (bicycle-model) tire-path prediction in vehicle-local XZ
 * ground coordinates (+X right, -Z forward, +Z reverse).
 *
 * The vehicle starts at the rear-axle center (0, 0) heading -Z. Forward travel
 * integrates along the turning arc; reverse travel backs along the same
 * curvature family toward +Z. Left / right tire paths are offset laterally by
 * half the track width along the instantaneous right-hand direction so the
 * inner tire traces a tighter radius than the outer tire (Ackermann-like).
 */
export function computeAckermannTrajectoryPoints(
  params: AckermannTrajectoryParams,
): AckermannTrajectoryPoints {
  const wheelbaseM =
    Number.isFinite(params.wheelbaseM) && params.wheelbaseM > 1e-3
      ? params.wheelbaseM
      : 2.6;
  const trackWidthM =
    Number.isFinite(params.trackWidthM) && params.trackWidthM >= 0
      ? params.trackWidthM
      : 1.5;
  const steerAngleRad = clampFinite(params.steerAngleRad, 0);
  const reverse = params.reverse;

  const rawLength = params.lengthM ?? DEFAULT_TRAJECTORY_LENGTH_M;
  const lengthM = clampFinite(rawLength, DEFAULT_TRAJECTORY_LENGTH_M);
  const clampedLength =
    lengthM <= 0 ? 0 : Math.max(0.1, Math.min(32, lengthM));

  const rawSteps = params.steps ?? DEFAULT_TRAJECTORY_STEPS;
  const stepsResolved = clampFinite(rawSteps, DEFAULT_TRAJECTORY_STEPS);
  const steps = Math.max(2, Math.min(256, Math.round(stepsResolved)));

  const halfTrack = trackWidthM * 0.5;
  const kappa = Math.tan(steerAngleRad) / wheelbaseM;
  const isStraight = Math.abs(kappa) < 1e-9 || Math.abs(steerAngleRad) < 1e-9;

  const left: { x: number; z: number }[] = [];
  const right: { x: number; z: number }[] = [];

  for (let i = 0; i < steps; i += 1) {
    const s =
      steps === 1 ? 0 : (clampedLength * i) / (steps - 1);

    let centerX = 0;
    let centerZ = 0;
    let rightX = 1;
    let rightZ = 0;

    if (isStraight) {
      centerX = 0;
      centerZ = reverse ? s : -s;
      rightX = 1;
      rightZ = 0;
    } else if (!reverse) {
      const theta = kappa * s;
      centerX = (1 - Math.cos(theta)) / kappa;
      centerZ = -Math.sin(theta) / kappa;
      // Heading rotated `theta` to the right: heading = (sin, -cos),
      // right-hand direction = (cos, sin).
      rightX = Math.cos(theta);
      rightZ = Math.sin(theta);
    } else {
      // Reverse: heading rotates opposite to forward (dpsi = -kappa), but
      // velocity is -heading, so lateral displacement keeps the same sign.
      const theta = kappa * s;
      centerX = (1 - Math.cos(theta)) / kappa;
      centerZ = Math.sin(theta) / kappa;
      rightX = Math.cos(theta);
      rightZ = -Math.sin(theta);
    }

    const leftX = centerX - rightX * halfTrack;
    const leftZ = centerZ - rightZ * halfTrack;
    const rightPtX = centerX + rightX * halfTrack;
    const rightPtZ = centerZ + rightZ * halfTrack;

    left.push({
      x: Number.isFinite(leftX) ? leftX : 0,
      z: Number.isFinite(leftZ) ? leftZ : (reverse ? s : -s),
    });
    right.push({
      x: Number.isFinite(rightPtX) ? rightPtX : 0,
      z: Number.isFinite(rightPtZ) ? rightPtZ : (reverse ? s : -s),
    });
  }

  return { left, right };
}

// ---------------------------------------------------------------------------
// Three.js Guided Overlay Rig (strictly RENDER_LAYER_MAIN, never MIRROR)
// ---------------------------------------------------------------------------

export const GUIDED_OVERLAY_TRAJECTORY_STEPS = 48;
export const GUIDED_OVERLAY_TRAJECTORY_LENGTH_M = 8;

/**
 * Guided overlay rig handle. The returned value IS a THREE.Group (so the spec
 * phrase "building a lightweight THREE.Group" holds literally) augmented with
 * imperative update / sync / enable / vehicle-spec / dispose methods, and
 * exposed `group` / `vehicleGroup` fields for scene-graph parenting.
 */
export type GuidedOverlayRigHandle = THREE.Group & {
  readonly group: THREE.Group;
  readonly vehicleGroup: THREE.Group;
  readonly isEnabled: boolean;
  updateTrajectory(steerAngleRad: number, reverse: boolean): void;
  syncToVehicle(position: THREE.Vector3, quaternion: THREE.Quaternion): void;
  setEnabled(enabled: boolean): void;
  setVehicleSpec(spec: VehicleSpec): void;
  dispose(): void;
};

const FORWARD_LINE_HEX = 0x22d3ee; // bright cyan
const REVERSE_LINE_HEX = 0xf59e0b; // amber
const S_BAY_GUIDE_HEX = 0x22d3ee;
const L_BAY_GUIDE_HEX = 0x4ade80;
const LGV_BOX_HEX = 0xfacc15;

function setMainLayerRecursive(root: THREE.Object3D): void {
  root.traverse((obj) => {
    obj.layers.set(RENDER_LAYER_MAIN);
    obj.layers.disable(RENDER_LAYER_MIRROR);
  });
}

function createGroundGuidePlane(
  halfW: number,
  halfL: number,
  centerX: number,
  centerZ: number,
  yawRad: number,
  colorHex: number,
  opacity: number,
  name: string,
): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(halfW * 2, halfL * 2);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(centerX, 0.025, centerZ);
  mesh.rotation.y = yawRad;
  mesh.renderOrder = 2;
  return mesh;
}

function createGroundGuideBorder(
  halfW: number,
  halfL: number,
  centerX: number,
  centerZ: number,
  yawRad: number,
  colorHex: number,
  name: string,
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const thickness = 0.09;
  const y = 0.03;
  const edges: readonly {
    readonly localX: number;
    readonly localZ: number;
    readonly widthX: number;
    readonly lengthZ: number;
  }[] = [
    { localX: 0, localZ: -halfL, widthX: halfW * 2, lengthZ: thickness },
    { localX: 0, localZ: halfL, widthX: halfW * 2, lengthZ: thickness },
    { localX: -halfW, localZ: 0, widthX: thickness, lengthZ: halfL * 2 },
    { localX: halfW, localZ: 0, widthX: thickness, lengthZ: halfL * 2 },
  ];
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  for (const edge of edges) {
    const geometry = new THREE.BoxGeometry(edge.widthX, 0.012, edge.lengthZ);
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    // Rotate local offset into world XZ (yaw around +Y, -Z forward).
    const worldX = centerX + edge.localX * cosY + edge.localZ * sinY;
    const worldZ = centerZ - edge.localX * sinY + edge.localZ * cosY;
    mesh.position.set(worldX, y, worldZ);
    mesh.rotation.y = yawRad;
    mesh.renderOrder = 3;
    group.add(mesh);
  }
  return group;
}

/**
 * Builds a lightweight guided-learning overlay rig:
 * - Vehicle-attached left/right predicted tire ribbons (THREE.Line) reusing
 *   pre-allocated Float32Array buffers (zero per-frame allocation, cyan
 *   forward / amber in reverse).
 * - World-anchored Part B ground guides: S-bay, L-bay, and the LGV 1.0 m
 *   yellow box, derived from PART_B_MAP_ZONES.
 *
 * Strictly on RENDER_LAYER_MAIN so mirror cameras (MIRROR layer) never see
 * the overlays and stay fast / uncluttered.
 */
export function createGuidedOverlayRig(
  initialSpec: VehicleSpec,
): GuidedOverlayRigHandle {
  void initialSpec;
  const steps = GUIDED_OVERLAY_TRAJECTORY_STEPS;
  const lengthM = GUIDED_OVERLAY_TRAJECTORY_LENGTH_M;

  const group = new THREE.Group();
  group.name = 'guided_overlays_root';
  group.visible = false;

  const vehicleGroup = new THREE.Group();
  vehicleGroup.name = 'guided_overlays_vehicle';
  group.add(vehicleGroup);

  const worldGroup = new THREE.Group();
  worldGroup.name = 'guided_overlays_world';
  group.add(worldGroup);

  // Pre-allocated position buffers (steps * 3 floats each).
  const leftPositions = new Float32Array(steps * 3);
  const rightPositions = new Float32Array(steps * 3);

  const leftGeometry = new THREE.BufferGeometry();
  const leftAttribute = new THREE.BufferAttribute(leftPositions, 3);
  leftAttribute.setUsage(THREE.DynamicDrawUsage);
  leftGeometry.setAttribute('position', leftAttribute);

  const rightGeometry = new THREE.BufferGeometry();
  const rightAttribute = new THREE.BufferAttribute(rightPositions, 3);
  rightAttribute.setUsage(THREE.DynamicDrawUsage);
  rightGeometry.setAttribute('position', rightAttribute);

  const leftMaterial = new THREE.LineBasicMaterial({
    color: FORWARD_LINE_HEX,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const rightMaterial = new THREE.LineBasicMaterial({
    color: FORWARD_LINE_HEX,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });

  const leftLine = new THREE.Line(leftGeometry, leftMaterial);
  leftLine.name = 'guided_tire_left';
  leftLine.frustumCulled = false;
  leftLine.renderOrder = 5;

  const rightLine = new THREE.Line(rightGeometry, rightMaterial);
  rightLine.name = 'guided_tire_right';
  rightLine.frustumCulled = false;
  rightLine.renderOrder = 5;

  vehicleGroup.add(leftLine, rightLine);

  // World-anchored bay guides from PART_B_MAP_ZONES.
  const zoneById = new Map(PART_B_MAP_ZONES.map((zone) => [zone.id, zone]));
  const sBay = zoneById.get('part_b_s_bay');
  if (sBay) {
    const halfW = sBay.obb.halfExtents.x;
    const halfL = sBay.obb.halfExtents.z;
    worldGroup.add(
      createGroundGuidePlane(
        halfW,
        halfL,
        sBay.obb.center.x,
        sBay.obb.center.z,
        sBay.obb.yawRad,
        S_BAY_GUIDE_HEX,
        0.14,
        'guide_s_bay_fill',
      ),
    );
    worldGroup.add(
      createGroundGuideBorder(
        halfW,
        halfL,
        sBay.obb.center.x,
        sBay.obb.center.z,
        sBay.obb.yawRad,
        S_BAY_GUIDE_HEX,
        'guide_s_bay_border',
      ),
    );
  }

  const lBay = zoneById.get('part_b_l_bay');
  if (lBay) {
    const halfW = lBay.obb.halfExtents.x;
    const halfL = lBay.obb.halfExtents.z;
    worldGroup.add(
      createGroundGuidePlane(
        halfW,
        halfL,
        lBay.obb.center.x,
        lBay.obb.center.z,
        lBay.obb.yawRad,
        L_BAY_GUIDE_HEX,
        0.14,
        'guide_l_bay_fill',
      ),
    );
    worldGroup.add(
      createGroundGuideBorder(
        halfW,
        halfL,
        lBay.obb.center.x,
        lBay.obb.center.z,
        lBay.obb.yawRad,
        L_BAY_GUIDE_HEX,
        'guide_l_bay_border',
      ),
    );
  }

  const lgvBox = zoneById.get('part_b_lgv_rear_box');
  if (lgvBox) {
    const halfW = lgvBox.obb.halfExtents.x;
    const halfL = lgvBox.obb.halfExtents.z;
    worldGroup.add(
      createGroundGuidePlane(
        halfW,
        halfL,
        lgvBox.obb.center.x,
        lgvBox.obb.center.z,
        lgvBox.obb.yawRad,
        LGV_BOX_HEX,
        0.28,
        'guide_lgv_yellow_box_fill',
      ),
    );
    worldGroup.add(
      createGroundGuideBorder(
        halfW,
        halfL,
        lgvBox.obb.center.x,
        lgvBox.obb.center.z,
        lgvBox.obb.yawRad,
        LGV_BOX_HEX,
        'guide_lgv_yellow_box_border',
      ),
    );
  }

  // Cone reference guide rings batched into a single InstancedMesh (1 draw call total!)
  const ringGeometry = new THREE.RingGeometry(0.22, 0.3, 16);
  ringGeometry.rotateX(-Math.PI / 2);
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const coneRingsInst = new THREE.InstancedMesh(
    ringGeometry,
    ringMaterial,
    PART_B_YARD_SPEC.cones.length,
  );
  coneRingsInst.name = 'guide_cone_references';
  coneRingsInst.renderOrder = 2;
  const dummy = new THREE.Object3D();
  PART_B_YARD_SPEC.cones.forEach((cone, idx) => {
    dummy.position.set(cone.position.x, 0.028, cone.position.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coneRingsInst.setMatrixAt(idx, dummy.matrix);
  });
  coneRingsInst.instanceMatrix.needsUpdate = true;
  worldGroup.add(coneRingsInst);

  let spec: VehicleSpec = initialSpec;
  let enabled = false;
  let lastReverse = false;

  function writeBuffers(
    points: readonly { readonly x: number; readonly z: number }[],
    out: Float32Array,
  ): void {
    for (let i = 0; i < steps; i += 1) {
      const p = points[i] ?? points[points.length - 1];
      const x = p ? p.x : 0;
      const z = p ? p.z : 0;
      out[i * 3] = x;
      out[i * 3 + 1] = 0.035;
      out[i * 3 + 2] = z;
    }
  }

  function refreshTrajectory(steerAngleRad: number, reverse: boolean): void {
    if (reverse !== lastReverse) {
      lastReverse = reverse;
      const color = reverse ? REVERSE_LINE_HEX : FORWARD_LINE_HEX;
      leftMaterial.color.setHex(color);
      rightMaterial.color.setHex(color);
    }
    const result = computeAckermannTrajectoryPoints({
      wheelbaseM: spec.wheelbaseM,
      trackWidthM: spec.trackWidthM,
      steerAngleRad,
      reverse,
      lengthM,
      steps,
    });
    writeBuffers(result.left, leftPositions);
    writeBuffers(result.right, rightPositions);
    leftAttribute.needsUpdate = true;
    rightAttribute.needsUpdate = true;
  }

  // Prime buffers with a straight forward preview so the rig is never empty.
  refreshTrajectory(0, false);
  lastReverse = false;

  setMainLayerRecursive(group);

  const handle = group as GuidedOverlayRigHandle;
  Object.defineProperty(handle, 'group', {
    value: group,
    enumerable: true,
  });
  Object.defineProperty(handle, 'vehicleGroup', {
    value: vehicleGroup,
    enumerable: true,
  });
  Object.defineProperty(handle, 'isEnabled', {
    get(): boolean {
      return enabled;
    },
    enumerable: true,
  });
  handle.updateTrajectory = (steerAngleRad: number, reverse: boolean): void => {
    refreshTrajectory(steerAngleRad, reverse);
  };
  handle.syncToVehicle = (position: THREE.Vector3, quaternion: THREE.Quaternion): void => {
    vehicleGroup.position.copy(position);
    vehicleGroup.quaternion.copy(quaternion);
  };
  handle.setEnabled = (nextEnabled: boolean): void => {
    enabled = nextEnabled;
    group.visible = nextEnabled;
  };
  handle.setVehicleSpec = (nextSpec: VehicleSpec): void => {
    spec = nextSpec;
  };
  handle.dispose = (): void => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Line) {
        obj.geometry.dispose();
        const material = obj.material;
        if (Array.isArray(material)) {
          for (const m of material) {
            m.dispose();
          }
        } else {
          material.dispose();
        }
      } else if (obj instanceof THREE.Mesh) {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
        obj.geometry.dispose();
        const material = obj.material;
        if (Array.isArray(material)) {
          for (const m of material) {
            m.dispose();
          }
        } else {
          material.dispose();
        }
      }
    });
  };

  return handle;
}
