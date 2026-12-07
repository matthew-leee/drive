import { ProceduralAudioEngine } from '@hk-drive/audio-engine';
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
  UnifiedInputHub,
  type DiscreteInputState,
  type HapticClutchBridge,
  type TouchSteeringMode,
} from '@hk-drive/input-hub';
import { CapacitorHapticClutchBridge, ThermalSoakLogger } from '@hk-drive/mobile';
import {
  PART_B_SPAWN_PRESETS,
  isCameraModeAllowed,
  type PartBSpawnPresetId,
} from '@hk-drive/world-hk';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  areGuidedOverlaysAllowed,
  createDefaultHudLayout,
  loadHudLayout,
  resetHudLayout,
  saveHudLayout,
  shouldShowManualClutchControls,
  updateClusterLayout,
  type HudClusterId,
  type HudLayout,
} from './hud/hudLayoutStore.js';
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

const EXAM_OPTIONS: readonly { readonly id: ExamMode; readonly label: string }[] = [
  { id: 'guided', label: 'Guided' },
  { id: 'micro_drill', label: 'Micro Drill' },
  { id: 'mock_part_b', label: 'Mock Part B' },
  { id: 'mock_part_c', label: 'Mock Part C' },
  { id: 'mock_combined', label: 'Mock Combined' },
  { id: 'free_drive', label: 'Free Drive' },
];

const STEERING_MODE_OPTIONS: readonly { readonly id: TouchSteeringMode; readonly label: string }[] = [
  { id: 'wheel', label: 'Wheel' },
  { id: 'gyro', label: 'Gyro' },
  { id: 'buttons', label: 'Buttons' },
];

const AUTO_GEARS: readonly GearPosition[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: readonly GearPosition[] = ['R', 'N', '1', '2', '3', '4', '5'];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const CLUTCH_ARC_CIRCUMFERENCE = 2 * Math.PI * 32;

interface CustomDragState {
  readonly id: HudClusterId;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly origOffsetX: number;
  readonly origOffsetY: number;
}

interface WheelDragState {
  readonly active: boolean;
  readonly centerX: number;
  readonly centerY: number;
  readonly pointerId: number;
}

interface SwipeState {
  readonly startClientX: number;
  readonly pointerId: number;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const speedRef = useRef<HTMLSpanElement | null>(null);
  const rpmFillRef = useRef<HTMLDivElement | null>(null);
  const gearStallRef = useRef<HTMLSpanElement | null>(null);
  const steeringWheelVisualRef = useRef<HTMLDivElement | null>(null);
  const steeringWheelWrapRef = useRef<HTMLDivElement | null>(null);
  const throttleFillRef = useRef<HTMLDivElement | null>(null);
  const brakeFillRef = useRef<HTMLDivElement | null>(null);
  const clutchArcRef = useRef<SVGCircleElement | null>(null);
  const clutchValueRef = useRef<HTMLSpanElement | null>(null);
  const clutchInputRef = useRef<HTMLInputElement | null>(null);
  const clutchLabelValRef = useRef<HTMLSpanElement | null>(null);
  const gyroIndicatorRef = useRef<HTMLDivElement | null>(null);
  const perfRef = useRef<HTMLDivElement | null>(null);
  const glanceFeedbackRef = useRef<HTMLDivElement | null>(null);

  const sceneHandleRef = useRef<DrivingSceneHandle | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const hubRef = useRef<UnifiedInputHub | null>(null);
  const audioRef = useRef<ProceduralAudioEngine | null>(null);
  const soakLoggerRef = useRef<ThermalSoakLogger>(
    new ThermalSoakLogger({
      targetDurationSec: 600,
      device: {
        platform: typeof navigator !== 'undefined' ? navigator.platform || 'web' : 'web',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        hardwareConcurrency:
          typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 0 : 0,
        devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
        viewport:
          typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '0x0',
      },
    }),
  );
  const soakSummaryRef = useRef<HTMLDivElement | null>(null);

  const vehicleIdRef = useRef<VehicleArchetypeId>('hatchback_1a');
  const hapticTierRef = useRef<HapticClutchBridge['tier']>('audio_visual_only');
  const throttlePointerIdRef = useRef<number | null>(null);
  const brakePointerIdRef = useRef<number | null>(null);
  const clutchSliderDraggingRef = useRef<boolean>(false);
  const lastThrottleRef = useRef(0);
  const lastBrakeRef = useRef(0);
  const lastHornRef = useRef(false);
  const lastSignalRef = useRef<TurnSignalState>('off');
  const lastGearRef = useRef<GearPosition>('D');
  const customDragRef = useRef<CustomDragState | null>(null);
  const wheelDragRef = useRef<WheelDragState | null>(null);
  const swipeRef = useRef<SwipeState | null>(null);
  const hudLayoutRef = useRef<HudLayout>(createDefaultHudLayout());

  const [vehicleId, setVehicleId] = useState<VehicleArchetypeId>('hatchback_1a');
  const [spawnId, setSpawnId] = useState<PartBSpawnPresetId>('free_yard');
  const [examMode, setExamMode] = useState<ExamMode>('guided');
  const [cameraMode, setCameraMode] = useState<CameraMode>('cockpit');
  const [steeringMode, setSteeringMode] = useState<TouchSteeringMode>('wheel');
  const [uiGear, setUiGear] = useState<GearPosition>('D');
  const [uiHandbrake, setUiHandbrake] = useState<boolean>(false);
  const [uiSignal, setUiSignal] = useState<TurnSignalState>('off');
  const [uiClutch, setUiClutch] = useState<number>(1);
  const [hapticTier, setHapticTier] = useState<string>('audio_visual_only');
  const [workerStatus, setWorkerStatus] = useState<string>('Booting Rapier3D WASM worker...');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [showPerfHud, setShowPerfHud] = useState<boolean>(false);
  const [soakRunning, setSoakRunning] = useState<boolean>(false);
  const [soakExportStatus, setSoakExportStatus] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState<boolean>(false);
  const [customiseMode, setCustomiseMode] = useState<boolean>(false);
  const [selectedCluster, setSelectedCluster] = useState<HudClusterId | null>(null);
  const [hudLayout, setHudLayout] = useState<HudLayout>(() => loadHudLayout());
  const [guidedOverlaysEnabled, setGuidedOverlaysEnabled] = useState<boolean>(false);

  useEffect(() => {
    hudLayoutRef.current = hudLayout;
  }, [hudLayout]);

  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container) {
      return;
    }

    const nativeHaptics = new CapacitorHapticClutchBridge();
    const hapticsBridge: HapticClutchBridge = {
      get tier() {
        return nativeHaptics.tier;
      },
      async initialize() {
        const caps = await nativeHaptics.initialize();
        return caps.tier;
      },
      dispatch(command) {
        nativeHaptics.dispatch(command);
      },
      stop() {
        nativeHaptics.stop();
      },
      dispose() {
        nativeHaptics.dispose();
      },
    };

    const hub = new UnifiedInputHub('hatchback_1a', {
      initialTouchSteeringMode: 'wheel',
      hapticsBridge,
      onDiscreteStateChange: (state: DiscreteInputState) => {
        setUiGear(state.gear);
        lastGearRef.current = state.gear;
        setUiHandbrake(state.handbrake);
        setUiSignal(state.signal);
        lastSignalRef.current = state.signal;
        setUiClutch(state.clutch);
        setSteeringMode(state.touchSteeringMode);
        setHapticTier(state.hapticTier);
        hapticTierRef.current = state.hapticTier;
      },
    });
    hub.attachBrowserListeners();
    hubRef.current = hub;
    void hub.initializeHaptics().catch(() => undefined);

    const audio = new ProceduralAudioEngine();
    audioRef.current = audio;
    const unlockAudio = (): void => {
      void audio.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    let sceneHandle: DrivingSceneHandle | null = null;
    try {
      sceneHandle = createDrivingScene(container, 'hatchback_1a', {
        initialExamMode: 'guided',
        onFrameMetrics: (m) => {
          // Imperative DOM update: zero 60 Hz React re-renders (ARCHITECTURE.md §3)
          const logger = soakLoggerRef.current;
          if (logger.isRunning) {
            logger.recordSample({
              timestampMs: performance.now(),
              fps: m.fps,
              avgFrameMs: m.avgFrameMs,
              rollingP95FrameMs: m.mirrorStatus.rollingP95FrameMs,
              gpuTier: m.mirrorStatus.tier,
              mirrorCadence: m.mirrorStatus.activeCadence,
              thermalThrottled: m.mirrorStatus.thermalThrottled,
              recommendedMaxDpr: m.mirrorStatus.recommendedMaxDpr,
              hapticTier: hapticTierRef.current,
            });
            if (soakSummaryRef.current) {
              const s = logger.getSummary();
              soakSummaryRef.current.textContent =
                `Soak ${s.elapsedSec.toFixed(0)}s/${s.targetDurationSec}s | ` +
                `avg ${s.avgFps.toFixed(1)} FPS | max p95 ${s.maxP95FrameMs.toFixed(1)}ms | ` +
                `throttles ${s.throttleEventCount} | ${s.passKillCriteria ? 'PASS' : 'WATCH'}`;
            }
          }
          if (perfRef.current) {
            perfRef.current.textContent =
              `${m.fps.toFixed(0)} FPS | p95 ${m.mirrorStatus.rollingP95FrameMs.toFixed(1)}ms/frame | ` +
              `GPU ${m.mirrorStatus.tier} | Mirror ${m.mirrorStatus.activeCadence} | ` +
              `Throttle ${m.mirrorStatus.thermalThrottled ? 'YES' : 'no'} | ` +
              `Haptic ${hapticTierRef.current}`;
          }
        },
        onGlanceEvent: (evt: GlanceObservationEvent) => {
          if (glanceFeedbackRef.current) {
            glanceFeedbackRef.current.textContent =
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
        hub.dispatchHaptic(msg.command as HapticClutchCommand);
        return;
      }

      const snapshot = decodeTelemetryFromBuffer(msg.buffer);
      const gear = msg.gear ?? lastGearRef.current;
      sceneHandleRef.current?.updateTelemetry({
        snapshot,
        gear,
        frontWheelSteerRad: msg.frontWheelSteerRad ?? [snapshot.steerAngleRad, snapshot.steerAngleRad],
        wheelSpinRad: msg.wheelSpinRad ?? 0,
        brakeActive: lastBrakeRef.current > 0.05,
        signal: lastSignalRef.current,
      });

      // All 60 Hz visuals below are imperative ref updates only (no setState).
      if (speedRef.current) {
        speedRef.current.textContent = snapshot.speedKph.toFixed(1);
      }
      const spec = PHASE1_VEHICLE_SPECS[vehicleIdRef.current];
      if (rpmFillRef.current) {
        const rpmFrac = clamp01(snapshot.engineRpm / Math.max(1000, spec.redlineRpm));
        rpmFillRef.current.style.width = `${(rpmFrac * 100).toFixed(1)}%`;
      }
      if (gearStallRef.current) {
        const stallBadge = snapshot.stalled ? ' STALL' : '';
        const hbBadge = snapshot.handbrakeEngaged ? ' HB' : '';
        gearStallRef.current.textContent = `${gear}${stallBadge}${hbBadge}`;
      }
      if (steeringWheelVisualRef.current) {
        const normalized = clamp(snapshot.steerAngleRad / Math.max(0.1, spec.maxSteerAngleRad), -1, 1);
        steeringWheelVisualRef.current.style.transform =
          `rotate(${(normalized * 540).toFixed(1)}deg)`;
      }
      if (throttleFillRef.current) {
        throttleFillRef.current.style.height = `${(lastThrottleRef.current * 100).toFixed(1)}%`;
      }
      if (brakeFillRef.current) {
        brakeFillRef.current.style.height = `${(lastBrakeRef.current * 100).toFixed(1)}%`;
      }
      if (clutchArcRef.current) {
        const e = clamp01(snapshot.clutchEngagement);
        clutchArcRef.current.style.strokeDashoffset =
          `${(CLUTCH_ARC_CIRCUMFERENCE * (1 - e)).toFixed(2)}`;
        clutchArcRef.current.style.stroke =
          e >= 0.25 && e <= 0.65 ? '#facc15' : '#38bdf8';
      }
      if (clutchValueRef.current) {
        clutchValueRef.current.textContent = snapshot.clutchEngagement.toFixed(2);
      }
      if (
        clutchInputRef.current &&
        !clutchSliderDraggingRef.current &&
        document.activeElement !== clutchInputRef.current
      ) {
        clutchInputRef.current.value = snapshot.clutchEngagement.toFixed(2);
      }
      if (clutchLabelValRef.current) {
        clutchLabelValRef.current.textContent = snapshot.clutchEngagement.toFixed(2);
      }

      // Procedural audio update (imperative, no React state).
      audioRef.current?.update({
        timestampMs: snapshot.tick * (1000 / 60),
        vehicleSpec: spec,
        engineRpm: snapshot.engineRpm,
        throttle: lastThrottleRef.current,
        clutchEngagement: snapshot.clutchEngagement,
        clutchBiteIntensity: snapshot.clutchBiteIntensity,
        stalled: snapshot.stalled,
        speedKph: snapshot.speedKph,
        signal: lastSignalRef.current,
        horn: lastHornRef.current,
      });
    };

    const initMsg: PhysicsWorkerRequest = {
      type: 'init',
      vehicleSpecId: 'hatchback_1a',
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
    };
    worker.postMessage(initMsg);

    // 60 Hz control pump (imperative ref updates, zero React re-renders)
    let lastInputMs = performance.now();
    const inputTimer = window.setInterval(() => {
      const nowMs = performance.now();
      const dtSec = Math.min(Math.max((nowMs - lastInputMs) / 1000, 0.001), 0.05);
      lastInputMs = nowMs;
      const frame = hub.sample(dtSec, nowMs);
      lastThrottleRef.current = frame.throttle;
      lastBrakeRef.current = frame.brake;
      lastHornRef.current = frame.horn;
      lastSignalRef.current = frame.signal;
      lastGearRef.current = frame.gear;
      if (frame.ignitionStarter) {
        audioRef.current?.triggerStarterCrank();
      }
      sceneHandleRef.current?.setGlance(frame.glance);

      if (throttleFillRef.current) {
        throttleFillRef.current.style.height = `${(frame.throttle * 100).toFixed(1)}%`;
      }
      if (brakeFillRef.current) {
        brakeFillRef.current.style.height = `${(frame.brake * 100).toFixed(1)}%`;
      }
      if (steeringWheelVisualRef.current) {
        steeringWheelVisualRef.current.style.transform =
          `rotate(${(frame.steer * 540).toFixed(1)}deg)`;
      }
      if (gyroIndicatorRef.current) {
        const gyroState = hub.getGyroFilter().getState();
        gyroIndicatorRef.current.style.transform =
          `translateX(${(gyroState.normalizedSteer * 28).toFixed(1)}px)`;
      }

      const req: PhysicsWorkerRequest = { type: 'control', frame };
      worker.postMessage(req);
    }, 16);

    return () => {
      window.clearInterval(inputTimer);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      hub.detachBrowserListeners();
      hub.dispose();
      hubRef.current = null;
      audio.dispose();
      audioRef.current = null;
      worker.terminate();
      workerRef.current = null;
      sceneHandleRef.current?.dispose();
      sceneHandleRef.current = null;
    };
  }, []);

  const handleSelectVehicle = (nextId: VehicleArchetypeId) => {
    vehicleIdRef.current = nextId;
    const preset = PART_B_SPAWN_PRESETS[spawnId];
    setVehicleId(nextId);
    hubRef.current?.resetForVehicle(nextId, preset.recommendedHandbrake);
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
    hubRef.current?.resetForVehicle(vehicleId, preset.recommendedHandbrake);
    workerRef.current?.postMessage({
      type: 'reset',
      spawn: preset.spawn,
    } satisfies PhysicsWorkerRequest);
  };

  const handleSelectExamMode = (nextMode: ExamMode) => {
    setExamMode(nextMode);
    const effectiveCamera = sceneHandleRef.current?.setExamMode(nextMode) ?? 'cockpit';
    setCameraMode(effectiveCamera);
    if (!areGuidedOverlaysAllowed(nextMode)) {
      setGuidedOverlaysEnabled(false);
    }
  };

  const handleSelectCamera = (nextCam: CameraMode) => {
    const effective = sceneHandleRef.current?.requestCameraMode(nextCam) ?? 'cockpit';
    setCameraMode(effective);
  };

  const handleSelectSteeringMode = (nextMode: TouchSteeringMode) => {
    hubRef.current?.setTouchSteeringMode(nextMode);
    if (nextMode === 'gyro') {
      void hubRef.current?.requestGyroPermission();
    }
  };

  const handleToggleGuidedOverlays = () => {
    const next = !guidedOverlaysEnabled;
    const effective =
      sceneHandleRef.current?.setGuidedOverlaysEnabled(next) ?? next;
    setGuidedOverlaysEnabled(effective);
  };

  const handleToggleAudioMute = () => {
    const next = !audioMuted;
    setAudioMuted(next);
    audioRef.current?.setMuted(next);
  };

  const handleToggleCustomise = () => {
    setCustomiseMode((prev) => {
      if (prev) {
        setSelectedCluster(null);
      }
      return !prev;
    });
  };

  const handleResetCustomiser = () => {
    const reset = resetHudLayout();
    hudLayoutRef.current = reset;
    setHudLayout(reset);
  };

  const applyClusterPatch = (id: HudClusterId, patch: Partial<{ offsetX: number; offsetY: number; scale: number; opacity: number }>) => {
    const next = updateClusterLayout(hudLayoutRef.current, id, patch);
    hudLayoutRef.current = next;
    setHudLayout(next);
    saveHudLayout(next);
  };

  const handleClusterPointerDown = (e: ReactPointerEvent<HTMLDivElement>, id: HudClusterId) => {
    if (!customiseMode) {
      return;
    }
    setSelectedCluster(id);
    const cfg = hudLayoutRef.current[id];
    customDragRef.current = {
      id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origOffsetX: cfg.offsetX,
      origOffsetY: cfg.offsetY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture failures on synthetic / older browsers
    }
  };

  const handleClusterPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!customiseMode) {
      return;
    }
    const drag = customDragRef.current;
    if (!drag) {
      return;
    }
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    applyClusterPatch(drag.id, {
      offsetX: drag.origOffsetX + dx,
      offsetY: drag.origOffsetY + dy,
    });
  };

  const handleClusterPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was not held
    }
    customDragRef.current = null;
  };

  const handleClusterPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    customDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  // Steering wheel drag (pointer capture + angle mapping)
  const handleWheelPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (customiseMode) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    wheelDragRef.current = {
      active: true,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      pointerId: e.pointerId,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    void audioRef.current?.unlock();
    handleWheelPointerMove(e);
  };

  const handleWheelPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = wheelDragRef.current;
    if (!drag || !drag.active || drag.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - drag.centerX;
    const dy = e.clientY - drag.centerY;
    const angle = Math.atan2(dx, -dy);
    const steer = clamp(angle / (Math.PI * 0.65), -1, 1);
    hubRef.current?.setWheelSteer(steer, true);
  };

  const handleWheelPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (wheelDragRef.current && wheelDragRef.current.pointerId === e.pointerId) {
      hubRef.current?.releaseWheel();
      wheelDragRef.current = null;
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleWheelPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    hubRef.current?.releaseWheel();
    wheelDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  // Progressive pedals (vertical Y mapping, multi-touch safe)
  const pedalValueFromEvent = (e: ReactPointerEvent<HTMLDivElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const height = Math.max(1, rect.height);
    return clamp01((rect.bottom - e.clientY) / height);
  };

  const handleThrottlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (customiseMode) {
      return;
    }
    throttlePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    void audioRef.current?.unlock();
    hubRef.current?.setTouchThrottle(pedalValueFromEvent(e));
  };
  const handleThrottlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (throttlePointerIdRef.current !== e.pointerId) {
      return;
    }
    hubRef.current?.setTouchThrottle(pedalValueFromEvent(e));
  };
  const handleThrottlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (throttlePointerIdRef.current !== e.pointerId) {
      return;
    }
    throttlePointerIdRef.current = null;
    hubRef.current?.setTouchThrottle(0);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };
  const handleThrottlePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (throttlePointerIdRef.current !== e.pointerId) {
      return;
    }
    throttlePointerIdRef.current = null;
    hubRef.current?.setTouchThrottle(0);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleBrakePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (customiseMode) {
      return;
    }
    brakePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    void audioRef.current?.unlock();
    hubRef.current?.setTouchBrake(pedalValueFromEvent(e));
  };
  const handleBrakePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (brakePointerIdRef.current !== e.pointerId) {
      return;
    }
    hubRef.current?.setTouchBrake(pedalValueFromEvent(e));
  };
  const handleBrakePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (brakePointerIdRef.current !== e.pointerId) {
      return;
    }
    brakePointerIdRef.current = null;
    hubRef.current?.setTouchBrake(0);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };
  const handleBrakePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (brakePointerIdRef.current !== e.pointerId) {
      return;
    }
    brakePointerIdRef.current = null;
    hubRef.current?.setTouchBrake(0);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleToggleSoak = () => {
    const logger = soakLoggerRef.current;
    if (logger.isRunning) {
      logger.stop(performance.now());
      setSoakRunning(false);
    } else {
      logger.reset();
      logger.start(performance.now());
      setSoakRunning(true);
      setSoakExportStatus(null);
    }
  };

  const handleExportSoakJson = async () => {
    const json = soakLoggerRef.current.exportJson();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSoakExportStatus('Copied JSON');
        return;
      }
    } catch {
      // Fall back to file download
    }
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hk-drive-thermal-soak-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setSoakExportStatus('Downloaded JSON');
    } catch {
      setSoakExportStatus('Export ready');
    }
  };

  // Centre-screen swipe glance on the canvas host
  const handleSwipePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    swipeRef.current = { startClientX: e.clientX, pointerId: e.pointerId };
  };
  const handleSwipePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - swipe.startClientX;
    if (dx < -35) {
      hubRef.current?.setTouchGlance('left');
    } else if (dx > 35) {
      hubRef.current?.setTouchGlance('right');
    }
  };
  const handleSwipePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (swipeRef.current && swipeRef.current.pointerId === e.pointerId) {
      hubRef.current?.setTouchGlance('center');
      swipeRef.current = null;
    }
  };
  const handleSwipePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (swipeRef.current && swipeRef.current.pointerId === e.pointerId) {
      hubRef.current?.setTouchGlance('center');
      swipeRef.current = null;
    }
  };

  const handleGyroRecalibrate = async () => {
    const hub = hubRef.current;
    if (!hub) {
      return;
    }
    await hub.requestGyroPermission();
    hub.recalibrateGyro();
  };

  const handleClutchSlider = (value: number) => {
    hubRef.current?.setTouchClutch(value);
  };

  const activeSpec = PHASE1_VEHICLE_SPECS[vehicleId];
  const isManual = activeSpec.transmission === 'manual';
  const showClutchCluster = shouldShowManualClutchControls(vehicleId);
  const showBiteMeter =
    showClutchCluster &&
    guidedOverlaysEnabled &&
    areGuidedOverlaysAllowed(examMode);

  const clusterClass = (id: HudClusterId): string => {
    const base = `hud-cluster hud-anchor-${id}`;
    if (customiseMode) {
      return `${base} hud-editing${selectedCluster === id ? ' hud-selected' : ''}`;
    }
    return base;
  };

  const clusterStyle = (id: HudClusterId): CSSProperties => {
    const cfg = hudLayout[id];
    return {
      transform: `translate(${cfg.offsetX.toFixed(1)}px, ${cfg.offsetY.toFixed(1)}px) scale(${cfg.scale.toFixed(2)})`,
      opacity: cfg.opacity,
    };
  };

  const clusterDragHandlers = (id: HudClusterId) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => handleClusterPointerDown(e, id),
    onPointerMove: handleClusterPointerMove,
    onPointerUp: handleClusterPointerUp,
    onPointerCancel: handleClusterPointerCancel,
  });

  const selectedCfg = selectedCluster ? hudLayout[selectedCluster] : null;

  return (
    <div className="sim-shell">
      <div
        ref={canvasHostRef}
        className="sim-canvas-host"
        onPointerDown={handleSwipePointerDown}
        onPointerMove={handleSwipePointerMove}
        onPointerUp={handleSwipePointerUp}
        onPointerCancel={handleSwipePointerCancel}
      />

      <div className="sim-topbar">
        <div className="sim-topbar-pill sim-topbar-left">
          <span className="sim-brand">學車 · Part B</span>
          <span className="sim-topbar-status">{workerStatus}</span>
          {renderError ? <span className="sim-topbar-error">{renderError}</span> : null}
          {guidedOverlaysEnabled ? <span className="sim-topbar-badge">Guided</span> : null}
          <span className="sim-topbar-badge sim-topbar-haptic" title="Active haptic tier">{hapticTier}</span>
        </div>
        <div className="sim-topbar-pill sim-topbar-right">
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            data-active={customiseMode}
            onClick={(e) => {
              e.currentTarget.blur();
              handleToggleCustomise();
            }}
          >
            自訂
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            data-active={guidedOverlaysEnabled}
            disabled={!areGuidedOverlaysAllowed(examMode)}
            onClick={(e) => {
              e.currentTarget.blur();
              handleToggleGuidedOverlays();
            }}
          >
            Guided {!areGuidedOverlaysAllowed(examMode) ? '🔒' : ''}
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            aria-label="Open Setup Menu"
            data-active={showSetup}
            onClick={(e) => {
              e.currentTarget.blur();
              setShowSetup((prev) => !prev);
            }}
          >
            ⚙
          </button>
        </div>
        {showSetup ? (
          <div className="sim-setup-popover">
            <div className="sim-setup-row">
              <span>Vehicle</span>
              <div className="sim-badge-row">
                {VEHICLE_OPTIONS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="sim-btn"
                    data-active={id === vehicleId}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      handleSelectVehicle(id);
                    }}
                  >
                    {PHASE1_VEHICLE_SPECS[id].classCode} · {id.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Spawn</span>
              <div className="sim-badge-row">
                {SPAWN_OPTIONS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="sim-btn"
                    data-active={id === spawnId}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      handleSelectSpawn(id);
                    }}
                  >
                    {PART_B_SPAWN_PRESETS[id].label.zhHK}
                  </button>
                ))}
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Exam Mode</span>
              <div className="sim-badge-row">
                {EXAM_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="sim-btn"
                    data-active={examMode === opt.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      handleSelectExamMode(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Camera</span>
              <div className="sim-badge-row">
                {CAMERA_OPTIONS.map((cam) => {
                  const allowed = isCameraModeAllowed(cam.id, examMode);
                  return (
                    <button
                      key={cam.id}
                      type="button"
                      className="sim-btn"
                      disabled={!allowed}
                      data-active={cameraMode === cam.id}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleSelectCamera(cam.id);
                      }}
                    >
                      {cam.label}
                      {!allowed ? ' 🔒' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Steering Mode</span>
              <div className="sim-badge-row">
                {STEERING_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="sim-btn"
                    data-active={steeringMode === opt.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      handleSelectSteeringMode(opt.id);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Audio</span>
              <div className="sim-badge-row">
                <button
                  type="button"
                  className="sim-btn"
                  data-active={audioMuted}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleToggleAudioMute();
                  }}
                >
                  {audioMuted ? 'Unmute 🔊' : 'Mute 🔇'}
                </button>
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Perf HUD</span>
              <div className="sim-badge-row">
                <button
                  type="button"
                  className="sim-btn"
                  data-active={showPerfHud}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setShowPerfHud((prev) => !prev);
                  }}
                >
                  {showPerfHud ? 'Hide Perf' : 'Show Perf'}
                </button>
              </div>
            </div>
            <div className="sim-setup-row">
              <span>Customise HUD</span>
              <div className="sim-badge-row">
                <button
                  type="button"
                  className="sim-btn"
                  data-active={customiseMode}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleToggleCustomise();
                  }}
                >
                  自訂介面 / Customise
                </button>
                <button
                  type="button"
                  className="sim-btn"
                  data-active={guidedOverlaysEnabled}
                  disabled={!areGuidedOverlaysAllowed(examMode)}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleToggleGuidedOverlays();
                  }}
                >
                  Guided Overlays {!areGuidedOverlaysAllowed(examMode) ? '🔒' : ''}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="sim-perf" style={{ display: showPerfHud ? 'flex' : 'none' }}>
        <div ref={perfRef}>Render: -- FPS</div>
        <div ref={soakSummaryRef} className="sim-perf-soak-line">
          10-min Thermal Soak: idle
        </div>
        <div className="sim-perf-actions">
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            data-active={soakRunning}
            onClick={(e) => {
              e.currentTarget.blur();
              handleToggleSoak();
            }}
          >
            {soakRunning ? 'Stop Soak' : 'Start 10m Soak'}
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            onClick={(e) => {
              e.currentTarget.blur();
              void handleExportSoakJson();
            }}
          >
            Export JSON
          </button>
          {soakExportStatus ? <span className="sim-topbar-badge">{soakExportStatus}</span> : null}
        </div>
      </div>

      {/* Steering cluster (wheel / gyro / buttons + instrument) */}
      <div
        className={clusterClass('steering')}
        style={clusterStyle('steering')}
        {...clusterDragHandlers('steering')}
      >
        <div className="hud-cluster-body">
          <div className="hud-instrument">
            <span className="hud-speed">
              <span ref={speedRef}>0.0</span> km/h
            </span>
            <div className="hud-rpm-bar">
              <div ref={rpmFillRef} className="hud-rpm-fill" />
            </div>
            <span ref={gearStallRef} className="hud-gear-stall">D</span>
          </div>

          {steeringMode === 'wheel' ? (
            <div
              ref={steeringWheelWrapRef}
              className="hud-wheel"
              onPointerDown={handleWheelPointerDown}
              onPointerMove={handleWheelPointerMove}
              onPointerUp={handleWheelPointerUp}
              onPointerCancel={handleWheelPointerCancel}
            >
              <div ref={steeringWheelVisualRef} className="hud-wheel-visual">
                <span className="hud-wheel-top" />
                <span className="hud-wheel-hub" />
                <span className="hud-wheel-spoke hud-wheel-spoke-left" />
                <span className="hud-wheel-spoke hud-wheel-spoke-right" />
                <span className="hud-wheel-spoke hud-wheel-spoke-bottom" />
              </div>
            </div>
          ) : null}

          {steeringMode === 'gyro' ? (
            <div className="hud-gyro">
              <div className="hud-gyro-track">
                <div ref={gyroIndicatorRef} className="hud-gyro-dot" />
              </div>
              <span className="hud-gyro-label">Gyro Tilt</span>
              <button
                type="button"
                className="sim-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  void handleGyroRecalibrate();
                }}
              >
                歸零 Recalibrate
              </button>
            </div>
          ) : null}

          {steeringMode === 'buttons' ? (
            <div className="hud-steer-buttons">
              <button
                type="button"
                className="sim-btn hud-steer-btn"
                onPointerDown={() => hubRef.current?.setSteerButton('left', true)}
                onPointerUp={() => hubRef.current?.setSteerButton('left', false)}
                onPointerLeave={() => hubRef.current?.setSteerButton('left', false)}
                onPointerCancel={() => hubRef.current?.setSteerButton('left', false)}
                onClick={(e) => e.currentTarget.blur()}
              >
                ◀
              </button>
              <button
                type="button"
                className="sim-btn hud-steer-btn"
                onPointerDown={() => hubRef.current?.setSteerButton('right', true)}
                onPointerUp={() => hubRef.current?.setSteerButton('right', false)}
                onPointerLeave={() => hubRef.current?.setSteerButton('right', false)}
                onPointerCancel={() => hubRef.current?.setSteerButton('right', false)}
                onClick={(e) => e.currentTarget.blur()}
              >
                ▶
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Pedals cluster */}
      <div
        className={clusterClass('pedals')}
        style={clusterStyle('pedals')}
        {...clusterDragHandlers('pedals')}
      >
        <div className="hud-cluster-body hud-pedals-body">
          <div
            className="hud-pedal hud-pedal-brake"
            onPointerDown={handleBrakePointerDown}
            onPointerMove={handleBrakePointerMove}
            onPointerUp={handleBrakePointerUp}
            onPointerCancel={handleBrakePointerCancel}
          >
            <div ref={brakeFillRef} className="hud-pedal-fill hud-pedal-fill-brake" />
            <span className="hud-pedal-label">Brake 掣</span>
          </div>
          <div
            className="hud-pedal hud-pedal-throttle"
            onPointerDown={handleThrottlePointerDown}
            onPointerMove={handleThrottlePointerMove}
            onPointerUp={handleThrottlePointerUp}
            onPointerCancel={handleThrottlePointerCancel}
          >
            <div ref={throttleFillRef} className="hud-pedal-fill hud-pedal-fill-throttle" />
            <span className="hud-pedal-label">Throttle 油</span>
          </div>
        </div>
      </div>

      {/* Manual clutch cluster (hidden in 1A / 2A) */}
      {showClutchCluster ? (
        <div
          className={clusterClass('clutch')}
          style={clusterStyle('clutch')}
          {...clusterDragHandlers('clutch')}
        >
          <div className="hud-cluster-body hud-clutch-body">
            {showBiteMeter ? (
              <div className="hud-bite-meter">
                <svg viewBox="0 0 80 80" className="hud-bite-svg" aria-label="Clutch bite-point arc meter">
                  <circle
                    cx="40"
                    cy="40"
                    r="32"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="7"
                  />
                  <circle
                    cx="40"
                    cy="40"
                    r="32"
                    fill="none"
                    stroke="#facc15"
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={`${(0.4 * CLUTCH_ARC_CIRCUMFERENCE).toFixed(2)} ${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)}`}
                    strokeDashoffset={`${(-0.25 * CLUTCH_ARC_CIRCUMFERENCE).toFixed(2)}`}
                    transform="rotate(-90 40 40)"
                    opacity="0.85"
                  />
                  <circle
                    ref={clutchArcRef}
                    cx="40"
                    cy="40"
                    r="32"
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={`${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)} ${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)}`}
                    strokeDashoffset={`${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)}`}
                    transform="rotate(-90 40 40)"
                  />
                </svg>
                <span className="hud-bite-label">
                  <span ref={clutchValueRef}>0.00</span>
                </span>
              </div>
            ) : null}
            <div className="hud-clutch-controls">
              <label className="hud-clutch-slider">
                <span>
                  極力子 <span ref={clutchLabelValRef}>{uiClutch.toFixed(2)}</span>
                  {areGuidedOverlaysAllowed(examMode) ? ' (0.25–0.65)' : ''}
                </span>
                <span className="hud-clutch-track">
                  <input
                    ref={clutchInputRef}
                    type="range"
                    aria-label="Manual Clutch Pedal"
                    min={0}
                    max={1}
                    step={0.01}
                    defaultValue={uiClutch}
                    onPointerDown={() => {
                      clutchSliderDraggingRef.current = true;
                    }}
                    onPointerUp={() => {
                      clutchSliderDraggingRef.current = false;
                    }}
                    onPointerCancel={() => {
                      clutchSliderDraggingRef.current = false;
                    }}
                    onBlur={() => {
                      clutchSliderDraggingRef.current = false;
                    }}
                    onChange={(e) => handleClutchSlider(Number(e.target.value))}
                  />
                  {areGuidedOverlaysAllowed(examMode) ? (
                    <span className="hud-bite-zone" aria-hidden="true" />
                  ) : null}
                </span>
              </label>
              <button
                type="button"
                className="sim-btn sim-btn-slim"
                onClick={(e) => {
                  e.currentTarget.blur();
                  hubRef.current?.pulseIgnitionStarter();
                }}
              >
                啟動 I
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Gear & handbrake cluster */}
      <div
        className={clusterClass('gears')}
        style={clusterStyle('gears')}
        {...clusterDragHandlers('gears')}
      >
        <div className="hud-cluster-body">
          <div className="sim-badge-row hud-gear-row">
            {(isManual ? MANUAL_GEARS : AUTO_GEARS).map((g) => (
              <button
                key={g}
                type="button"
                className="sim-btn"
                data-active={uiGear === g}
                onClick={(e) => {
                  e.currentTarget.blur();
                  hubRef.current?.setGear(g);
                }}
              >
                {g}
              </button>
            ))}
            <button
              type="button"
              className="sim-btn sim-btn-slim"
              aria-label="Toggle Handbrake"
              data-active={uiHandbrake}
              onClick={(e) => {
                e.currentTarget.blur();
                hubRef.current?.toggleHandbrake();
              }}
            >
              手掣
            </button>
          </div>
        </div>
      </div>

      {/* Stalks & horn cluster */}
      <div
        className={clusterClass('stalks')}
        style={clusterStyle('stalks')}
        {...clusterDragHandlers('stalks')}
      >
        <div className="hud-cluster-body">
          <div className="sim-badge-row hud-compact-row">
            <button
              type="button"
              className="sim-btn sim-btn-slim"
              aria-label="Left Turn Signal"
              data-active={uiSignal === 'left'}
              onClick={(e) => {
                e.currentTarget.blur();
                hubRef.current?.toggleSignal('left');
              }}
            >
              ◀
            </button>
            <button
              type="button"
              className="sim-btn sim-btn-slim"
              aria-label="Hazard Lights"
              data-active={uiSignal === 'hazard'}
              onClick={(e) => {
                e.currentTarget.blur();
                hubRef.current?.toggleSignal('hazard');
              }}
            >
              ⚠
            </button>
            <button
              type="button"
              className="sim-btn sim-btn-slim"
              aria-label="Right Turn Signal"
              data-active={uiSignal === 'right'}
              onClick={(e) => {
                e.currentTarget.blur();
                hubRef.current?.toggleSignal('right');
              }}
            >
              ▶
            </button>
            <button
              type="button"
              className="sim-btn sim-btn-slim hud-horn-btn"
              aria-label="Horn"
              onPointerDown={() => hubRef.current?.setHorn(true)}
              onPointerUp={() => hubRef.current?.setHorn(false)}
              onPointerLeave={() => hubRef.current?.setHorn(false)}
              onPointerCancel={() => hubRef.current?.setHorn(false)}
              onClick={(e) => e.currentTarget.blur()}
            >
              📣
            </button>
          </div>
        </div>
      </div>

      {/* Blind-spot glance cluster */}
      <div
        className={clusterClass('glances')}
        style={clusterStyle('glances')}
        {...clusterDragHandlers('glances')}
      >
        <div className="hud-cluster-body">
          <div className="sim-badge-row hud-compact-row">
            <button
              type="button"
              className="sim-btn sim-btn-slim hud-glance-btn"
              aria-label="Blind-Spot Glance Left 120 Degrees"
              onPointerDown={() => hubRef.current?.setTouchGlance('left')}
              onPointerUp={() => hubRef.current?.setTouchGlance('center')}
              onPointerLeave={() => hubRef.current?.setTouchGlance('center')}
              onPointerCancel={() => hubRef.current?.setTouchGlance('center')}
              onClick={(e) => e.currentTarget.blur()}
            >
              ◀ 擰左
            </button>
            <button
              type="button"
              className="sim-btn sim-btn-slim hud-glance-btn"
              aria-label="Blind-Spot Glance Right 120 Degrees"
              onPointerDown={() => hubRef.current?.setTouchGlance('right')}
              onPointerUp={() => hubRef.current?.setTouchGlance('center')}
              onPointerLeave={() => hubRef.current?.setTouchGlance('center')}
              onPointerCancel={() => hubRef.current?.setTouchGlance('center')}
              onClick={(e) => e.currentTarget.blur()}
            >
              擰右 ▶
            </button>
          </div>
          <div ref={glanceFeedbackRef} className="hud-glance-feedback">
            Q/E 120° · Swipe
          </div>
        </div>
      </div>

      {customiseMode ? (
        <div className="sim-customizer-toolbar">
          {selectedCluster && selectedCfg ? (
            <>
              <span className="sim-customizer-title">Selected: {selectedCluster}</span>
              <label className="sim-customizer-slider">
                <span>Scale {Math.round(selectedCfg.scale * 100)}%</span>
                <input
                  type="range"
                  min={70}
                  max={140}
                  step={1}
                  value={Math.round(selectedCfg.scale * 100)}
                  onChange={(e) =>
                    applyClusterPatch(selectedCluster, {
                      scale: Number(e.target.value) / 100,
                    })
                  }
                />
              </label>
              <label className="sim-customizer-slider">
                <span>Opacity {Math.round(selectedCfg.opacity * 100)}%</span>
                <input
                  type="range"
                  min={35}
                  max={100}
                  step={1}
                  value={Math.round(selectedCfg.opacity * 100)}
                  onChange={(e) =>
                    applyClusterPatch(selectedCluster, {
                      opacity: Number(e.target.value) / 100,
                    })
                  }
                />
              </label>
            </>
          ) : (
            <span className="sim-customizer-title">Tap a cluster to select · Drag to move</span>
          )}
          <button
            type="button"
            className="sim-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              handleResetCustomiser();
            }}
          >
            重設 Reset
          </button>
          <button
            type="button"
            className="sim-btn"
            data-active={true}
            onClick={(e) => {
              e.currentTarget.blur();
              setCustomiseMode(false);
              setSelectedCluster(null);
            }}
          >
            完成 Done
          </button>
        </div>
      ) : null}

      <div className="sim-disclaimer">{DEFAULT_NON_OFFICIAL_DISCLAIMER.zhHK}</div>
    </div>
  );
}
