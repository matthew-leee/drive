import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  PHASE1_VEHICLE_SPECS,
  decodeTelemetryFromBuffer,
  type CameraMode,
  type ExamMode,
  type GearPosition,
  type GlanceObservationEvent,
  type HapticClutchCommand,
  type PhysicsWorkerRequest,
  type PhysicsWorkerResponse,
  type TurnSignalState,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import {
  PART_B_SPAWN_PRESETS,
  isCameraModeAllowed,
  type PartBSpawnPresetId,
} from '@hk-drive/world-hk';
import { useEffect, useRef, useState } from 'react';
import { TempKeyboardDriver } from './input/tempKeyboardDriver.js';
import { createDrivingScene, type DrivingSceneHandle } from './scene/createDrivingScene.js';

const VEHICLE_OPTIONS: readonly VehicleArchetypeId[] = [
  'hatchback_1a',
  'sedan_1a',
  'sedan_1',
  'suv_1a',
  'van_2',
  'van_2a',
];

const SPAWN_OPTIONS: readonly PartBSpawnPresetId[] = [
  'free_yard',
  's_park',
  'l_park',
  'three_point',
  'slope_start',
];

const CAMERA_OPTIONS: readonly { readonly id: CameraMode; readonly label: string }[] = [
  { id: 'cockpit', label: 'Cockpit' },
  { id: 'chase', label: 'Chase' },
  { id: 'topDown', label: 'Top-Down' },
];

const AUTO_GEARS: readonly GearPosition[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: readonly GearPosition[] = ['R', 'N', '1', '2', '3', '4', '5'];

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const frameLineRef = useRef<HTMLDivElement | null>(null);
  const telemetryLineRef = useRef<HTMLDivElement | null>(null);
  const clutchLineRef = useRef<HTMLDivElement | null>(null);
  const glanceLineRef = useRef<HTMLDivElement | null>(null);

  const sceneHandleRef = useRef<DrivingSceneHandle | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const driverRef = useRef<TempKeyboardDriver | null>(null);
  const lastBrakeActiveRef = useRef(false);
  const lastSignalRef = useRef<TurnSignalState>('off');
  const lastHapticRef = useRef<HapticClutchCommand | null>(null);

  const [vehicleId, setVehicleId] = useState<VehicleArchetypeId>('hatchback_1a');
  const [spawnId, setSpawnId] = useState<PartBSpawnPresetId>('free_yard');
  const [examMode, setExamMode] = useState<ExamMode>('guided');
  const [cameraMode, setCameraMode] = useState<CameraMode>('cockpit');
  const [uiGear, setUiGear] = useState<GearPosition>('D');
  const [uiHandbrake, setUiHandbrake] = useState<boolean>(false);
  const [uiClutch, setUiClutch] = useState<number>(0);
  const [workerStatus, setWorkerStatus] = useState<string>('Booting Rapier3D WASM worker...');
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container) {
      return;
    }

    const driver = new TempKeyboardDriver('hatchback_1a');
    driver.attach();
    driverRef.current = driver;

    let sceneHandle: DrivingSceneHandle | null = null;
    try {
      sceneHandle = createDrivingScene(container, 'hatchback_1a', {
        initialExamMode: 'guided',
        onFrameMetrics: (m) => {
          // Imperative DOM update: zero 60 Hz React re-renders (ARCHITECTURE.md §3)
          if (frameLineRef.current) {
            const throttleTag = m.mirrorStatus.thermalThrottled ? ' [THROTTLED]' : '';
            frameLineRef.current.textContent =
              `${m.fps.toFixed(0)} FPS | p95 ${m.mirrorStatus.rollingP95FrameMs.toFixed(1)}ms | ` +
              `Mirrors: ${m.mirrorStatus.tier}/${m.mirrorStatus.activeCadence}${throttleTag}`;
          }
        },
        onGlanceEvent: (evt: GlanceObservationEvent) => {
          if (glanceLineRef.current) {
            glanceLineRef.current.textContent =
              `Glance ${evt.direction.toUpperCase()}: ${evt.peakYawDeg.toFixed(0)}° ` +
              `(${evt.durationMs.toFixed(0)}ms) ${evt.verified ? '✓ VERIFIED' : '✗ TOO BRIEF'}`;
          }
        },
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
        setWorkerStatus(`Rapier3D ${msg.fixedHz} Hz Ready`);
        return;
      }
      if (msg.type === 'error') {
        setWorkerStatus(`Physics Error: ${msg.message}`);
        return;
      }
      if (msg.type === 'haptic') {
        lastHapticRef.current = msg.command;
        return;
      }

      const snapshot = decodeTelemetryFromBuffer(msg.buffer);
      const gear = msg.gear ?? driver.getGear();
      sceneHandle?.updateTelemetry({
        snapshot,
        gear,
        frontWheelSteerRad: msg.frontWheelSteerRad ?? [snapshot.steerAngleRad, snapshot.steerAngleRad],
        wheelSpinRad: msg.wheelSpinRad ?? 0,
        brakeActive: lastBrakeActiveRef.current,
        signal: lastSignalRef.current,
      });

      if (telemetryLineRef.current) {
        const stallBadge = snapshot.stalled ? ' [STALLED — Press I]' : '';
        const hbBadge = snapshot.handbrakeEngaged ? ' [HB]' : '';
        telemetryLineRef.current.textContent =
          `${snapshot.speedKph.toFixed(1)} km/h | ${snapshot.engineRpm.toFixed(0)} RPM | ` +
          `Gear ${gear}${hbBadge}${stallBadge} | Slope ${(snapshot.slopeGradeRatio * 100).toFixed(1)}%`;
      }
      if (clutchLineRef.current) {
        const h = lastHapticRef.current;
        const hapticTxt = h && h.mode !== 'off' ? `${h.mode}(${h.intensity.toFixed(2)})` : 'off';
        clutchLineRef.current.textContent =
          `Clutch e=${snapshot.clutchEngagement.toFixed(2)} | Bite I=${snapshot.clutchBiteIntensity.toFixed(2)} | ` +
          `Rollback ${snapshot.rollbackMeters.toFixed(2)}m | Haptic: ${hapticTxt}`;
      }
    };

    const initMsg: PhysicsWorkerRequest = {
      type: 'init',
      vehicleSpecId: 'hatchback_1a',
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
    };
    worker.postMessage(initMsg);

    // 60 Hz control pump (imperative, zero React re-renders)
    let lastInputMs = performance.now();
    const inputTimer = window.setInterval(() => {
      const nowMs = performance.now();
      const dtSec = Math.min(Math.max((nowMs - lastInputMs) / 1000, 0.001), 0.05);
      lastInputMs = nowMs;
      const frame = driver.sample(dtSec, nowMs);
      lastBrakeActiveRef.current = frame.brake > 0.05;
      lastSignalRef.current = frame.signal;
      sceneHandle?.setGlance(frame.glance);
      const req: PhysicsWorkerRequest = { type: 'control', frame };
      worker.postMessage(req);
    }, 16);

    return () => {
      window.clearInterval(inputTimer);
      driver.detach();
      driverRef.current = null;
      worker.terminate();
      workerRef.current = null;
      sceneHandle?.dispose();
      sceneHandleRef.current = null;
    };
  }, []);

  const handleSelectVehicle = (nextId: VehicleArchetypeId) => {
    const preset = PART_B_SPAWN_PRESETS[spawnId];
    setVehicleId(nextId);
    driverRef.current?.resetForVehicle(nextId, preset.recommendedHandbrake);
    setUiGear(PHASE1_VEHICLE_SPECS[nextId].transmission === 'auto' ? 'D' : 'N');
    setUiHandbrake(preset.recommendedHandbrake);
    setUiClutch(PHASE1_VEHICLE_SPECS[nextId].transmission === 'auto' ? 1 : 0);
    sceneHandleRef.current?.setVehicleSpec(nextId);
    workerRef.current?.postMessage({
      type: 'set_vehicle',
      vehicleSpecId: nextId,
    } satisfies PhysicsWorkerRequest);
    workerRef.current?.postMessage({
      type: 'reset',
      spawn: preset.spawn,
    } satisfies PhysicsWorkerRequest);
  };

  const handleSelectSpawn = (nextSpawnId: PartBSpawnPresetId) => {
    const preset = PART_B_SPAWN_PRESETS[nextSpawnId];
    setSpawnId(nextSpawnId);
    driverRef.current?.resetForVehicle(vehicleId, preset.recommendedHandbrake);
    setUiGear(PHASE1_VEHICLE_SPECS[vehicleId].transmission === 'auto' ? 'D' : 'N');
    setUiHandbrake(preset.recommendedHandbrake);
    setUiClutch(PHASE1_VEHICLE_SPECS[vehicleId].transmission === 'auto' ? 1 : 0);
    workerRef.current?.postMessage({
      type: 'reset',
      spawn: preset.spawn,
    } satisfies PhysicsWorkerRequest);
  };

  const handleToggleExamMode = (nextMode: ExamMode) => {
    setExamMode(nextMode);
    const effectiveCamera = sceneHandleRef.current?.setExamMode(nextMode) ?? 'cockpit';
    setCameraMode(effectiveCamera);
  };

  const handleSelectCamera = (nextCam: CameraMode) => {
    const effective = sceneHandleRef.current?.requestCameraMode(nextCam) ?? 'cockpit';
    setCameraMode(effective);
  };

  const handleSelectGear = (gear: GearPosition) => {
    setUiGear(gear);
    driverRef.current?.setGear(gear);
  };

  const handleToggleHandbrake = () => {
    const next = !uiHandbrake;
    setUiHandbrake(next);
    driverRef.current?.setHandbrake(next);
  };

  const handleClutchSlider = (value: number) => {
    setUiClutch(value);
    driverRef.current?.setClutchOverride(value);
  };

  const activeSpec = PHASE1_VEHICLE_SPECS[vehicleId];
  const isManual = activeSpec.transmission === 'manual';

  return (
    <div className="sim-shell">
      <div ref={canvasHostRef} className="sim-canvas-host" />

      <div className="sim-hud-top">
        <div className="sim-card sim-controls-card">
          <div className="sim-title">香港3D學車路試模擬器 · Part B Yard ({workerStatus})</div>
          {renderError ? <div style={{ color: '#f87171' }}>{renderError}</div> : null}

          <div className="sim-badge-row">
            {VEHICLE_OPTIONS.map((id) => (
              <button
                key={id}
                type="button"
                className="sim-btn"
                data-active={id === vehicleId}
                onClick={() => handleSelectVehicle(id)}
              >
                {PHASE1_VEHICLE_SPECS[id].classCode} · {id.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="sim-badge-row">
            {SPAWN_OPTIONS.map((id) => (
              <button
                key={id}
                type="button"
                className="sim-btn"
                data-active={id === spawnId}
                onClick={() => handleSelectSpawn(id)}
              >
                {PART_B_SPAWN_PRESETS[id].label.zhHK}
              </button>
            ))}
          </div>

          <div className="sim-badge-row">
            <button
              type="button"
              className="sim-btn"
              data-active={examMode === 'guided'}
              onClick={() => handleToggleExamMode('guided')}
            >
              Guided Mode
            </button>
            <button
              type="button"
              className="sim-btn"
              data-active={examMode === 'mock_part_b'}
              onClick={() => handleToggleExamMode('mock_part_b')}
            >
              Mock Exam (Cam Locked)
            </button>
            {CAMERA_OPTIONS.map((cam) => {
              const allowed = isCameraModeAllowed(cam.id, examMode);
              return (
                <button
                  key={cam.id}
                  type="button"
                  className="sim-btn"
                  disabled={!allowed}
                  data-active={cameraMode === cam.id}
                  onClick={() => handleSelectCamera(cam.id)}
                >
                  {cam.label}
                  {!allowed ? ' 🔒' : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="sim-card sim-telemetry">
          <div ref={frameLineRef}>Render: -- FPS</div>
          <div ref={telemetryLineRef}>0.0 km/h | Waiting for physics...</div>
          <div ref={clutchLineRef}>Clutch e=0.00 | Bite I=0.00 | Rollback 0.00m</div>
          <div ref={glanceLineRef}>Glance: Hold Q (Left 120°) / E (Right 120°)</div>
        </div>
      </div>

      <div className="sim-hud-bottom">
        <div className="sim-card sim-drive-bar">
          <div className="sim-badge-row" style={{ marginTop: 0 }}>
            {(isManual ? MANUAL_GEARS : AUTO_GEARS).map((g) => (
              <button
                key={g}
                type="button"
                className="sim-btn"
                data-active={uiGear === g}
                onClick={() => handleSelectGear(g)}
              >
                {g}
              </button>
            ))}
            <button
              type="button"
              className="sim-btn"
              data-active={uiHandbrake}
              onClick={handleToggleHandbrake}
            >
              Handbrake (Space)
            </button>
            {isManual ? (
              <button
                type="button"
                className="sim-btn"
                onClick={() => driverRef.current?.pulseIgnitionStarter()}
              >
                Starter (I)
              </button>
            ) : null}
          </div>

          {isManual ? (
            <label className="sim-clutch-slider">
              <span>極力子 Clutch e={uiClutch.toFixed(2)} (Bite 0.25–0.65)</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={uiClutch}
                onChange={(e) => handleClutchSlider(Number(e.target.value))}
              />
            </label>
          ) : null}

          <div className="sim-key-hint">
            WASD/Arrows Drive · Space Handbrake · Q/E 120° Glance · Z/X/H Signals
            {isManual ? ' · C/V or Slider Clutch · 1-5/R/N Gears · I Restart' : ' · P/R/N/G Gears'}
          </div>
        </div>
      </div>

      <div className="sim-disclaimer">{DEFAULT_NON_OFFICIAL_DISCLAIMER.zhHK}</div>
    </div>
  );
}
