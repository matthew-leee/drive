/// <reference lib="webworker" />

import {
  TELEMETRY_BUFFER_FLOAT_COUNT,
  type PhysicsWorkerRequest,
  type PhysicsWorkerResponse,
  type SpawnPose,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import { FIXED_PHYSICS_HZ, FIXED_TIMESTEP_SEC, VehicleSimulation } from '@hk-drive/sim-core';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const MAX_STEPS_PER_TICK = 4;
const MAX_FRAME_DELTA_SEC = FIXED_TIMESTEP_SEC * MAX_STEPS_PER_TICK;

let sim: VehicleSimulation | null = null;
let timerId: ReturnType<typeof setInterval> | null = null;
let lastLoopMs = 0;
let accumulatorSec = 0;
let initGeneration = 0;
let currentResetEpoch = 0;
let pendingVehicleSpecId: VehicleArchetypeId | null = null;
let pendingSpawn: SpawnPose | undefined;
let latestControl: Extract<PhysicsWorkerRequest, { readonly type: 'control' }>['frame'] | null =
  null;
/** Latches one-shot ignitionStarter pulses until consumed by a physics step so rapid control updates cannot drop a starter press. */
let pendingIgnitionStarter = false;
let isPaused = false;

function buildControlWithStarter(
  frame: Extract<PhysicsWorkerRequest, { readonly type: 'control' }>['frame'],
  starter: boolean,
): Extract<PhysicsWorkerRequest, { readonly type: 'control' }>['frame'] {
  if (starter) {
    return { ...frame, ignitionStarter: true };
  }
  if (!frame.ignitionStarter) {
    return frame;
  }
  const { ignitionStarter: _omitted, ...rest } = frame;
  return rest;
}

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
    if (isPaused) {
      lastLoopMs = nowMs;
      accumulatorSec = 0;
      return;
    }
    const dtSec = Math.min(Math.max((nowMs - lastLoopMs) / 1000, 0), MAX_FRAME_DELTA_SEC);
    lastLoopMs = nowMs;
    accumulatorSec += dtSec;

    let steps = 0;
    while (accumulatorSec >= FIXED_TIMESTEP_SEC && steps < MAX_STEPS_PER_TICK) {
      const buffer = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT);
      const { detail } = sim.stepToBuffer(buffer);
      if (pendingIgnitionStarter) {
        pendingIgnitionStarter = false;
        if (latestControl?.ignitionStarter) {
          latestControl = buildControlWithStarter(latestControl, false);
          sim.applyControl(latestControl);
        }
      }
      accumulatorSec -= FIXED_TIMESTEP_SEC;
      steps += 1;

      // Emit every 60 Hz tick zero-copy with currentResetEpoch so main thread drops any in-flight stale ticks
      postResponse(
        {
          type: 'telemetry',
          timestampMs: detail.telemetry.timestampMs,
          buffer,
          gear: detail.telemetry.gear,
          wheelSpinRad: detail.wheelSpinRad,
          frontWheelSteerRad: detail.frontWheelSteerRad,
          resetEpoch: currentResetEpoch,
        },
        [buffer.buffer],
      );

      if (detail.hapticCommand) {
        postResponse({
          type: 'haptic',
          command: detail.hapticCommand,
          resetEpoch: currentResetEpoch,
        });
      }
    }
  }, pollMs);
}

async function handleInit(
  vehicleSpecId: VehicleArchetypeId,
  spawn?: SpawnPose,
  resetEpoch?: number,
): Promise<void> {
  const gen = ++initGeneration;
  currentResetEpoch = resetEpoch ?? currentResetEpoch + 1;
  pendingVehicleSpecId = vehicleSpecId;
  pendingSpawn = spawn;
  try {
    stopLoop();
    if (sim) {
      sim.dispose();
      sim = null;
    }
    const created = await VehicleSimulation.create(
      vehicleSpecId,
      spawn ? { spawn } : undefined,
    );
    if (gen !== initGeneration) {
      created.dispose();
      return;
    }
    sim = created;
    const effectiveSpecId = pendingVehicleSpecId ?? vehicleSpecId;
    if (effectiveSpecId !== vehicleSpecId || pendingSpawn !== spawn) {
      sim.setVehicle(effectiveSpecId, pendingSpawn);
    }
    if (latestControl) {
      sim.applyControl(buildControlWithStarter(latestControl, pendingIgnitionStarter));
    }
    postResponse({
      type: 'ready',
      engine: 'rapier3d-compat',
      fixedHz: FIXED_PHYSICS_HZ,
      vehicleSpecId: effectiveSpecId,
      resetEpoch: currentResetEpoch,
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
      void handleInit(msg.vehicleSpecId, msg.spawn, msg.resetEpoch);
      break;
    case 'set_vehicle':
      currentResetEpoch = msg.resetEpoch ?? currentResetEpoch + 1;
      pendingVehicleSpecId = msg.vehicleSpecId;
      if (msg.spawn !== undefined) {
        pendingSpawn = msg.spawn;
      }
      latestControl = null;
      pendingIgnitionStarter = false;
      sim?.setVehicle(msg.vehicleSpecId, msg.spawn);
      break;
    case 'control':
      if (msg.frame.ignitionStarter) {
        pendingIgnitionStarter = true;
      }
      latestControl = buildControlWithStarter(msg.frame, pendingIgnitionStarter);
      sim?.applyControl(latestControl);
      break;
    case 'set_paused':
      isPaused = msg.paused;
      accumulatorSec = 0;
      lastLoopMs = performance.now();
      break;
    case 'reset':
      currentResetEpoch = msg.resetEpoch ?? currentResetEpoch + 1;
      pendingSpawn = msg.spawn;
      latestControl = null;
      pendingIgnitionStarter = false;
      sim?.reset(msg.spawn);
      break;
    case 'stop':
      initGeneration += 1;
      pendingIgnitionStarter = false;
      stopLoop();
      if (sim) {
        sim.dispose();
        sim = null;
      }
      break;
  }
};
