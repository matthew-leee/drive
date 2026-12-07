import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  decodeTelemetryFromBuffer,
  type PhysicsWorkerRequest,
  type PhysicsWorkerResponse,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import { useEffect, useRef, useState } from 'react';
import { createBootScene, type BootSceneHandle } from './scene/createBootScene.js';

const VEHICLE_OPTIONS: readonly VehicleArchetypeId[] = [
  'hatchback_1a',
  'sedan_1a',
  'sedan_1',
  'van_2',
  'van_2a',
];

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const telemetryLineRef = useRef<HTMLDivElement | null>(null);
  const frameLineRef = useRef<HTMLDivElement | null>(null);
  const sceneHandleRef = useRef<BootSceneHandle | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const [vehicleId, setVehicleId] = useState<VehicleArchetypeId>('hatchback_1a');
  const [workerStatus, setWorkerStatus] = useState<string>('Booting Rapier3D WASM worker...');
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container) {
      return;
    }

    let sceneHandle: BootSceneHandle | null = null;
    try {
      sceneHandle = createBootScene(container, 'hatchback_1a', (fps, frameMs) => {
        // Imperative DOM update: zero 60 Hz React re-renders (ARCHITECTURE.md §3)
        if (frameLineRef.current) {
          frameLineRef.current.textContent = `Render: ${fps.toFixed(0)} FPS (${frameMs.toFixed(1)} ms/frame)`;
        }
      });
      sceneHandleRef.current = sceneHandle;
      setRenderError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setRenderError(`WebGL unavailable: ${message}`);
    }

    const worker = new Worker(new URL('./workers/physics.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onerror = (event: ErrorEvent) => {
      setWorkerStatus(`Physics Worker Error: ${event.message || 'failed to load worker'}`);
    };

    worker.onmessageerror = () => {
      setWorkerStatus('Physics Worker Error: failed to deserialize worker message');
    };

    worker.onmessage = (event: MessageEvent<PhysicsWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'ready') {
        setWorkerStatus(`Physics Ready: ${msg.engine} @ ${msg.fixedHz} Hz`);
        return;
      }
      if (msg.type === 'error') {
        setWorkerStatus(`Physics Error: ${msg.message}`);
        return;
      }
      const snapshot = decodeTelemetryFromBuffer(msg.buffer);
      sceneHandle?.updateTelemetry(snapshot);
      if (telemetryLineRef.current) {
        telemetryLineRef.current.textContent =
          `Tick ${snapshot.tick} | Y=${snapshot.pose.position.y.toFixed(2)}m | ` +
          `${snapshot.speedKph.toFixed(1)} km/h | RPM ${snapshot.engineRpm.toFixed(0)} | ` +
          `Step ${snapshot.stepMs.toFixed(2)} ms`;
      }
    };

    const initMsg: PhysicsWorkerRequest = { type: 'init', vehicleSpecId: 'hatchback_1a' };
    worker.postMessage(initMsg);

    return () => {
      worker.terminate();
      workerRef.current = null;
      sceneHandle?.dispose();
      sceneHandleRef.current = null;
    };
  }, []);

  const handleSelectVehicle = (nextId: VehicleArchetypeId) => {
    setVehicleId(nextId);
    sceneHandleRef.current?.setVehicleSpec(nextId);
    const req: PhysicsWorkerRequest = { type: 'set_vehicle', vehicleSpecId: nextId };
    workerRef.current?.postMessage(req);
  };

  const activeSpec = PHASE1_VEHICLE_SPECS[vehicleId];

  return (
    <div className="sim-shell">
      <div ref={canvasHostRef} className="sim-canvas-host" />

      <div className="sim-hud-top">
        <div className="sim-card">
          <div className="sim-title">香港3D學車路試模擬器 · M0 Boot Shell</div>
          <div>{workerStatus}</div>
          {renderError ? <div style={{ color: '#f87171' }}>{renderError}</div> : null}
          <div>
            {activeSpec.label.zhHK} ({activeSpec.label.en}) — {activeSpec.lengthM}m ×{' '}
            {activeSpec.widthM}m, R={activeSpec.turningRadiusM}m
          </div>
          <div className="sim-badge-row">
            {VEHICLE_OPTIONS.map((id) => (
              <button
                key={id}
                type="button"
                className="sim-btn"
                data-active={id === vehicleId}
                onClick={() => handleSelectVehicle(id)}
              >
                {PHASE1_VEHICLE_SPECS[id].classCode} · {id}
              </button>
            ))}
          </div>
        </div>

        <div className="sim-card sim-telemetry">
          <div ref={frameLineRef}>Render: -- FPS</div>
          <div ref={telemetryLineRef}>Tick 0 | Waiting for worker...</div>
        </div>
      </div>

      <div className="sim-disclaimer">{DEFAULT_NON_OFFICIAL_DISCLAIMER.zhHK}</div>
    </div>
  );
}
