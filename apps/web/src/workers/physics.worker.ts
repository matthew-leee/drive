/// <reference lib="webworker" />

import {
  TELEMETRY_BUFFER_FLOAT_COUNT,
  type PhysicsWorkerRequest,
  type PhysicsWorkerResponse,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import { BootPhysicsSimulation, FIXED_PHYSICS_HZ, FIXED_TIMESTEP_SEC } from '../physics/bootSimulation.js';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const MAX_STEPS_PER_TICK = 4;
const MAX_FRAME_DELTA_SEC = FIXED_TIMESTEP_SEC * MAX_STEPS_PER_TICK;

let sim: BootPhysicsSimulation | null = null;
let timerId: ReturnType<typeof setInterval> | null = null;
let lastLoopMs = 0;
let accumulatorSec = 0;
let initGeneration = 0;
let pendingVehicleSpecId: VehicleArchetypeId | null = null;
let latestControl: Extract<PhysicsWorkerRequest, { readonly type: 'control' }>['frame'] | null =
  null;

function postResponse(msg: PhysicsWorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    workerScope.postMessage(msg, transfer);
  } else {
    workerScope.postMessage(msg);
  }
}

function stopLoop(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  accumulatorSec = 0;
}

function startLoop(): void {
  stopLoop();
  lastLoopMs = performance.now();
  const pollMs = Math.max(4, Math.floor((FIXED_TIMESTEP_SEC * 1000) / 2));
  timerId = setInterval(() => {
    if (!sim) {
      return;
    }
    const nowMs = performance.now();
    const dtSec = Math.min(Math.max((nowMs - lastLoopMs) / 1000, 0), MAX_FRAME_DELTA_SEC);
    lastLoopMs = nowMs;
    accumulatorSec += dtSec;

    let stepped = false;
    let steps = 0;
    const buffer = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT);
    while (accumulatorSec >= FIXED_TIMESTEP_SEC && steps < MAX_STEPS_PER_TICK) {
      sim.stepToBuffer(buffer);
      accumulatorSec -= FIXED_TIMESTEP_SEC;
      steps += 1;
      stepped = true;
    }

    if (stepped) {
      postResponse(
        {
          type: 'telemetry',
          timestampMs: nowMs,
          buffer,
        },
        [buffer.buffer],
      );
    }
  }, pollMs);
}

async function handleInit(vehicleSpecId: VehicleArchetypeId): Promise<void> {
  const gen = ++initGeneration;
  pendingVehicleSpecId = vehicleSpecId;
  try {
    stopLoop();
    if (sim) {
      sim.dispose();
      sim = null;
    }
    const created = await BootPhysicsSimulation.create(vehicleSpecId);
    if (gen !== initGeneration) {
      created.dispose();
      return;
    }
    sim = created;
    const effectiveSpecId = pendingVehicleSpecId ?? vehicleSpecId;
    if (effectiveSpecId !== vehicleSpecId) {
      sim.setVehicle(effectiveSpecId);
    }
    if (latestControl) {
      sim.applyControl(latestControl);
    }
    postResponse({
      type: 'ready',
      engine: 'rapier3d-compat',
      fixedHz: FIXED_PHYSICS_HZ,
      vehicleSpecId: effectiveSpecId,
    });
    startLoop();
  } catch (err) {
    if (gen !== initGeneration) {
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    postResponse({ type: 'error', message });
  }
}

workerScope.onmessage = (event: MessageEvent<PhysicsWorkerRequest>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'init':
      void handleInit(msg.vehicleSpecId);
      break;
    case 'set_vehicle':
      pendingVehicleSpecId = msg.vehicleSpecId;
      sim?.setVehicle(msg.vehicleSpecId);
      break;
    case 'control':
      latestControl = msg.frame;
      sim?.applyControl(msg.frame);
      break;
    case 'reset':
      sim?.reset();
      break;
    case 'stop':
      initGeneration += 1;
      stopLoop();
      if (sim) {
        sim.dispose();
        sim = null;
      }
      break;
  }
};
