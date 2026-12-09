import { ProceduralAudioEngine } from '@hk-drive/audio-engine';
import {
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
  type YellowSheetReport,
} from '@hk-drive/contracts';
import {
  PartBRuleEngine,
  spawnPresetToStation,
  type PartBEngineRunStatus,
} from '@hk-drive/rule-pack-hk-td';
import {
  CumulativeWheelTracker,
  UnifiedInputHub,
  WHEEL_MAX_LOCK_DEG,
  type DiscreteInputState,
  type HapticClutchBridge,
  type TouchSteeringMode,
} from '@hk-drive/input-hub';
import { CapacitorHapticClutchBridge, ThermalSoakLogger } from '@hk-drive/mobile';
import {
  PART_B_SPAWN_PRESETS,
  type PartBSpawnPresetId,
} from '@hk-drive/world-hk';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { DesktopHudBar } from './components/DesktopHudBar.js';
import { PortraitGuardOverlay } from './components/PortraitGuardOverlay.js';
import { SetupModal } from './components/SetupModal.js';
import { YellowSheetModal, formatDurationMs } from './components/YellowSheetModal.js';
import { isDebugModeEnabled } from './hud/debugMode.js';
import { computeGuidedStepCoach, getNextPartBStation } from './hud/guidedCoach.js';
import { HeadDragController } from './hud/headDragController.js';
import {
  areGuidedOverlaysAllowed,
  createDefaultHudLayout,
  isSingleStationSpawnAllowed,
  loadHudLayout,
  resetHudLayout,
  saveHudLayout,
  shouldShowManualClutchControls,
  updateClusterLayout,
  type HudClusterId,
  type HudLayout,
} from './hud/hudLayoutStore.js';
import {
  getStationStats,
  loadMicroDrillState,
  recordDrillAttempt,
  recordRetryLatency,
  saveMicroDrillState,
  type MicroDrillState,
} from './hud/microDrillStore.js';
import {
  PORTRAIT_GUARD_MAX_WIDTH,
  readBrowserViewportEnvironment,
  resolveTouchHudVisible,
  shouldShowPortraitGuard,
  type TouchHudPreference,
  type ViewportEnvironment,
} from './hud/viewportPolicy.js';
import { WorkerEpochGuard } from './hud/workerEpochGuard.js';
import { HK_UI_DICTIONARY, pickText, type AppLocale } from './i18n/dictionary.js';
import { loadLocale, saveLocale } from './i18n/localeStore.js';
import { createDrivingScene, type DrivingSceneHandle } from './scene/createDrivingScene.js';

const AUTO_GEARS: readonly GearPosition[] = ['P', 'R', 'N', 'D'];
const MANUAL_GEARS: readonly GearPosition[] = ['R', 'N', '1', '2', '3', '4', '5'];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

const CLUTCH_ARC_CIRCUMFERENCE = 2 * Math.PI * 32;
const STEERING_LOCK_RING_CIRCUMFERENCE = 2 * Math.PI * 56;

interface CustomDragState {
  readonly id: HudClusterId;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly origOffsetX: number;
  readonly origOffsetY: number;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const speedRef = useRef<HTMLSpanElement | null>(null);
  const rpmFillRef = useRef<HTMLDivElement | null>(null);
  const gearStallRef = useRef<HTMLSpanElement | null>(null);
  const desktopClutchFillRef = useRef<HTMLDivElement | null>(null);
  const drillTimerRef = useRef<HTMLSpanElement | null>(null);
  const lastTimerSecRef = useRef<number>(-1);
  const steeringWheelVisualRef = useRef<HTMLDivElement | null>(null);
  const steeringWheelWrapRef = useRef<HTMLDivElement | null>(null);
  const steeringLockArcRef = useRef<SVGCircleElement | null>(null);
  const steeringDegRef = useRef<HTMLSpanElement | null>(null);
  const throttleFillRef = useRef<HTMLDivElement | null>(null);
  const brakeFillRef = useRef<HTMLDivElement | null>(null);
  const clutchArcRef = useRef<SVGCircleElement | null>(null);
  const clutchValueRef = useRef<HTMLSpanElement | null>(null);
  const clutchInputRef = useRef<HTMLInputElement | null>(null);
  const clutchLabelValRef = useRef<HTMLSpanElement | null>(null);
  const gyroIndicatorRef = useRef<HTMLDivElement | null>(null);
  const perfRef = useRef<HTMLDivElement | null>(null);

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
  const examModeRef = useRef<ExamMode>('guided');
  const spawnIdRef = useRef<PartBSpawnPresetId>('free_yard');
  const engineRef = useRef<PartBRuleEngine | null>(null);
  const epochGuardRef = useRef<WorkerEpochGuard>(new WorkerEpochGuard());
  const retryStartMsRef = useRef<number | null>(null);
  const latestSimTimestampMsRef = useRef<number>(0);
  const finalizedReportRef = useRef<YellowSheetReport | null>(null);
  const modalOpenRef = useRef<boolean>(false);
  const simPausedRef = useRef<boolean>(false);
  const localeRef = useRef<AppLocale>(loadLocale());
  const microDrillRef = useRef<MicroDrillState>(loadMicroDrillState());
  const prevEngineStatusRef = useRef<PartBEngineRunStatus>('in_progress');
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
  const wheelTrackerRef = useRef<CumulativeWheelTracker>(new CumulativeWheelTracker());
  const headDragRef = useRef<HeadDragController>(new HeadDragController());
  const hudLayoutRef = useRef<HudLayout>(createDefaultHudLayout());

  const [debugMode] = useState<boolean>(() => isDebugModeEnabled());
  const [viewportEnv, setViewportEnv] = useState<ViewportEnvironment>(() =>
    readBrowserViewportEnvironment(),
  );
  const [portraitDismissed, setPortraitDismissed] = useState<boolean>(false);
  const [touchHudPref, setTouchHudPref] = useState<TouchHudPreference>('auto');
  const [vehicleId, setVehicleId] = useState<VehicleArchetypeId>('hatchback_1a');
  const [spawnId, setSpawnId] = useState<PartBSpawnPresetId>('free_yard');
  const [examMode, setExamMode] = useState<ExamMode>('guided');
  const [cameraMode, setCameraMode] = useState<CameraMode>('cockpit');
  const [steeringMode, setSteeringMode] = useState<TouchSteeringMode>('wheel');
  const [uiGear, setUiGear] = useState<GearPosition>('D');
  const [uiHandbrake, setUiHandbrake] = useState<boolean>(
    PART_B_SPAWN_PRESETS.free_yard.recommendedHandbrake,
  );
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
  const [locale, setLocale] = useState<AppLocale>(() => localeRef.current);
  const [microDrillState, setMicroDrillState] = useState<MicroDrillState>(
    () => microDrillRef.current,
  );
  const [examHudSummary, setExamHudSummary] = useState<{
    readonly minorCount: number;
    readonly seriousCount: number;
    readonly status: PartBEngineRunStatus;
  }>({ minorCount: 0, seriousCount: 0, status: 'in_progress' });
  const [yellowSheetReport, setYellowSheetReport] = useState<YellowSheetReport | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const portraitGuardActive = shouldShowPortraitGuard(
    viewportEnv.width,
    viewportEnv.height,
    portraitDismissed,
  );
  const showTouchHud = resolveTouchHudVisible(touchHudPref, viewportEnv);
  const isSimPaused = yellowSheetReport !== null || showSetup || portraitGuardActive;

  useEffect(() => {
    const syncViewport = () => {
      const next = readBrowserViewportEnvironment();
      setViewportEnv(next);
      if (next.width >= next.height || next.width >= PORTRAIT_GUARD_MAX_WIDTH) {
        setPortraitDismissed(false);
      }
    };
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  useEffect(() => {
    hudLayoutRef.current = hudLayout;
  }, [hudLayout]);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    examModeRef.current = examMode;
  }, [examMode]);

  useEffect(() => {
    spawnIdRef.current = spawnId;
  }, [spawnId]);

  useEffect(() => {
    vehicleIdRef.current = vehicleId;
  }, [vehicleId]);

  useEffect(() => {
    microDrillRef.current = microDrillState;
  }, [microDrillState]);

  useEffect(() => {
    modalOpenRef.current = yellowSheetReport !== null;
  }, [yellowSheetReport]);

  useEffect(() => {
    simPausedRef.current = isSimPaused;
    if (isSimPaused) {
      hubRef.current?.getHapticsBridge().stop();
    }
    workerRef.current?.postMessage({
      type: 'set_paused',
      paused: isSimPaused,
    } satisfies PhysicsWorkerRequest);
  }, [isSimPaused]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toast]);

  const resetTimerDisplay = () => {
    lastTimerSecRef.current = 0;
    if (drillTimerRef.current) {
      drillTimerRef.current.textContent = '00:00';
    }
  };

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
      initialHandbrake: PART_B_SPAWN_PRESETS.free_yard.recommendedHandbrake,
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
    window.addEventListener('pointerup', unlockAudio);
    window.addEventListener('touchend', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    engineRef.current = new PartBRuleEngine({
      examMode: examModeRef.current,
      vehicleSpec: PHASE1_VEHICLE_SPECS[vehicleIdRef.current],
      station: spawnPresetToStation(spawnIdRef.current),
    });
    prevEngineStatusRef.current = 'in_progress';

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
          engineRef.current?.recordGlance(evt, latestSimTimestampMsRef.current);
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
      if (msg.type === 'error') {
        setWorkerStatus(`Physics Error: ${msg.message}`);
        return;
      }
      if (!epochGuardRef.current.accepts(msg.resetEpoch)) {
        return;
      }
      if (msg.type === 'ready') {
        setWorkerStatus(`Rapier3D ${msg.fixedHz} Hz Ready`);
        if (simPausedRef.current) {
          worker.postMessage({ type: 'set_paused', paused: true } satisfies PhysicsWorkerRequest);
        }
        return;
      }
      if (msg.type === 'haptic') {
        hub.dispatchHaptic(msg.command as HapticClutchCommand);
        return;
      }

      if (retryStartMsRef.current !== null) {
        const trueRetryMs = Math.max(0, performance.now() - retryStartMsRef.current);
        retryStartMsRef.current = null;
        const station = spawnPresetToStation(spawnIdRef.current);
        const nextState = recordRetryLatency(microDrillRef.current, station, trueRetryMs);
        microDrillRef.current = nextState;
        setMicroDrillState(nextState);
        saveMicroDrillState(nextState);
      }

      latestSimTimestampMsRef.current = msg.timestampMs;
      const timerSec = Math.floor(Math.max(0, msg.timestampMs) / 1000);
      if (timerSec !== lastTimerSecRef.current) {
        lastTimerSecRef.current = timerSec;
        if (drillTimerRef.current) {
          drillTimerRef.current.textContent = formatDurationMs(msg.timestampMs);
        }
      }

      const snapshot = decodeTelemetryFromBuffer(msg.buffer);
      const gear = msg.gear ?? lastGearRef.current;
      sceneHandleRef.current?.updateTelemetry({
        snapshot,
        gear,
        frontWheelSteerRad: msg.frontWheelSteerRad ?? [
          snapshot.steerAngleRad,
          snapshot.steerAngleRad,
        ],
        wheelSpinRad: msg.wheelSpinRad ?? 0,
        brakeActive: lastBrakeRef.current > 0.05,
        signal: lastSignalRef.current,
      });

      const engineResult =
        examModeRef.current === 'mock_part_c'
          ? undefined
          : engineRef.current?.step({
              timestampMs: msg.timestampMs,
              simTick: snapshot.tick,
              pose: snapshot.pose,
              speedMps: snapshot.speedMps,
              speedKph: snapshot.speedKph,
              gear,
              steerAngleRad: snapshot.steerAngleRad,
              handbrakeEngaged: snapshot.handbrakeEngaged,
              stalled: snapshot.stalled,
              signal: lastSignalRef.current,
              slopeGradeRatio: snapshot.slopeGradeRatio,
              rollbackMeters: snapshot.rollbackMeters,
            });
      if (engineResult) {
        const engineSnapshot = engineResult.snapshot;
        const prevStatus = prevEngineStatusRef.current;
        const statusChanged = engineSnapshot.status !== prevStatus;
        const hasDiscreteChange =
          engineResult.newFaults.length > 0 ||
          engineResult.newlyCompletedStation !== null ||
          statusChanged;
        if (hasDiscreteChange) {
          prevEngineStatusRef.current = engineSnapshot.status;
          setExamHudSummary({
            minorCount: engineSnapshot.minorCount,
            seriousCount: engineSnapshot.seriousCount,
            status: engineSnapshot.status,
          });
          if (engineResult.newFaults.length > 0) {
            const latest = engineResult.newFaults[engineResult.newFaults.length - 1];
            if (latest) {
              const badge =
                latest.severity === 'serious'
                  ? pickText(HK_UI_DICTIONARY.topbar.seriousShort, localeRef.current)
                  : pickText(HK_UI_DICTIONARY.topbar.minorShort, localeRef.current);
              setToast(`${badge}: ${pickText(latest.detail, localeRef.current)}`);
            }
          }
          const mode = examModeRef.current;
          const isPartBExamMode =
            mode === 'mock_part_b' || mode === 'mock_combined' || mode === 'micro_drill';
          if (
            isPartBExamMode &&
            prevStatus === 'in_progress' &&
            (engineSnapshot.status === 'passed' || engineSnapshot.status === 'failed')
          ) {
            const report = engineRef.current?.finalize();
            if (report) {
              finalizedReportRef.current = report;
              setYellowSheetReport(report);
              const passed = engineSnapshot.status === 'passed';
              if (mode === 'micro_drill') {
                const station = spawnPresetToStation(spawnIdRef.current);
                const nextState = recordDrillAttempt(microDrillRef.current, station, passed);
                microDrillRef.current = nextState;
                setMicroDrillState(nextState);
                saveMicroDrillState(nextState);
              }
              setToast(
                pickText(
                  passed
                    ? HK_UI_DICTIONARY.microDrill.passToast
                    : HK_UI_DICTIONARY.microDrill.failToast,
                  localeRef.current,
                ),
              );
            }
          } else if (finalizedReportRef.current !== null && engineResult.newFaults.length > 0) {
            const updated = engineRef.current?.peekReport();
            if (updated) {
              finalizedReportRef.current = updated;
              if (modalOpenRef.current) {
                setYellowSheetReport(updated);
              }
            }
          }
        } else if (engineSnapshot.status !== prevEngineStatusRef.current) {
          prevEngineStatusRef.current = engineSnapshot.status;
        }
      }

      // All 60 Hz visuals below are imperative ref updates only (zero React re-renders).
      if (speedRef.current) {
        speedRef.current.textContent = snapshot.speedKph.toFixed(1);
      }
      const spec = PHASE1_VEHICLE_SPECS[vehicleIdRef.current];
      if (rpmFillRef.current) {
        const rpmFrac = clamp01(snapshot.engineRpm / Math.max(1000, spec.redlineRpm));
        rpmFillRef.current.style.width = `${(rpmFrac * 100).toFixed(1)}%`;
      }
      if (gearStallRef.current) {
        const stallBadge = snapshot.stalled
          ? ` ${pickText(HK_UI_DICTIONARY.hud.stallBadge, localeRef.current)}`
          : '';
        gearStallRef.current.textContent = `${gear}${stallBadge}`;
      }
      if (throttleFillRef.current) {
        throttleFillRef.current.style.height = `${(lastThrottleRef.current * 100).toFixed(1)}%`;
      }
      if (brakeFillRef.current) {
        brakeFillRef.current.style.height = `${(lastBrakeRef.current * 100).toFixed(1)}%`;
      }
      const clutchE = clamp01(snapshot.clutchEngagement);
      if (desktopClutchFillRef.current) {
        desktopClutchFillRef.current.style.width = `${(clutchE * 100).toFixed(1)}%`;
        desktopClutchFillRef.current.style.background =
          clutchE >= 0.25 && clutchE <= 0.65 ? '#facc15' : '#38bdf8';
      }
      if (clutchArcRef.current) {
        clutchArcRef.current.style.strokeDashoffset = `${(
          CLUTCH_ARC_CIRCUMFERENCE *
          (1 - clutchE)
        ).toFixed(2)}`;
        clutchArcRef.current.style.stroke =
          clutchE >= 0.25 && clutchE <= 0.65 ? '#facc15' : '#38bdf8';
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

    const initEpoch = epochGuardRef.current.advance();
    const initMsg: PhysicsWorkerRequest = {
      type: 'init',
      vehicleSpecId: 'hatchback_1a',
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
      resetEpoch: initEpoch,
    };
    worker.postMessage(initMsg);
    worker.postMessage({
      type: 'control',
      frame: hub.sample(1 / 60, performance.now()),
    } satisfies PhysicsWorkerRequest);
    if (simPausedRef.current) {
      worker.postMessage({ type: 'set_paused', paused: true } satisfies PhysicsWorkerRequest);
    }

    // 60 Hz control pump (imperative ref updates, zero React re-renders)
    let lastInputMs = performance.now();
    const inputTimer = window.setInterval(() => {
      const nowMs = performance.now();
      const dtSec = Math.min(Math.max((nowMs - lastInputMs) / 1000, 0.001), 0.05);
      lastInputMs = nowMs;
      const rawFrame = hub.sample(dtSec, nowMs);
      const frame = simPausedRef.current
        ? { ...rawFrame, steer: 0, throttle: 0, brake: 1, horn: false, glance: 'center' as const }
        : rawFrame;
      lastThrottleRef.current = frame.throttle;
      lastBrakeRef.current = frame.brake;
      lastHornRef.current = frame.horn;
      lastSignalRef.current = frame.signal;
      lastGearRef.current = frame.gear;
      if (frame.ignitionStarter && !simPausedRef.current) {
        audioRef.current?.triggerStarterCrank();
      }
      sceneHandleRef.current?.setGlance(frame.glance);

      if (throttleFillRef.current) {
        throttleFillRef.current.style.height = `${(frame.throttle * 100).toFixed(1)}%`;
      }
      if (brakeFillRef.current) {
        brakeFillRef.current.style.height = `${(frame.brake * 100).toFixed(1)}%`;
      }
      const wheelDeg = frame.steer * WHEEL_MAX_LOCK_DEG;
      if (steeringWheelVisualRef.current) {
        steeringWheelVisualRef.current.style.transform = `rotate(${wheelDeg.toFixed(1)}deg)`;
      }
      if (steeringWheelWrapRef.current) {
        steeringWheelWrapRef.current.dataset.wheelDeg = wheelDeg.toFixed(1);
      }
      if (steeringLockArcRef.current) {
        const absSteer = Math.abs(frame.steer);
        const arcLen = absSteer * STEERING_LOCK_RING_CIRCUMFERENCE;
        steeringLockArcRef.current.style.strokeDasharray = `${arcLen.toFixed(
          2,
        )} ${STEERING_LOCK_RING_CIRCUMFERENCE.toFixed(2)}`;
        steeringLockArcRef.current.style.strokeDashoffset =
          frame.steer < 0 ? `${(arcLen - STEERING_LOCK_RING_CIRCUMFERENCE).toFixed(2)}` : '0';
        steeringLockArcRef.current.style.stroke =
          absSteer >= 0.94 ? '#f97316' : absSteer >= 0.6 ? '#facc15' : '#38bdf8';
      }
      if (steeringDegRef.current) {
        const rounded = Math.round(wheelDeg);
        steeringDegRef.current.textContent = rounded > 0 ? `+${rounded}°` : `${rounded}°`;
      }
      if (gyroIndicatorRef.current) {
        const gyroState = hub.getGyroFilter().getState();
        gyroIndicatorRef.current.style.transform = `translateX(${(
          gyroState.normalizedSteer * 28
        ).toFixed(1)}px)`;
      }

      if (!simPausedRef.current) {
        const req: PhysicsWorkerRequest = { type: 'control', frame };
        worker.postMessage(req);
      }
    }, 16);

    return () => {
      window.clearInterval(inputTimer);
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('pointerup', unlockAudio);
      window.removeEventListener('touchend', unlockAudio);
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
      engineRef.current = null;
    };
  }, []);

  const handleSelectVehicle = (nextId: VehicleArchetypeId) => {
    vehicleIdRef.current = nextId;
    const preset = PART_B_SPAWN_PRESETS[spawnIdRef.current];
    const nextEpoch = epochGuardRef.current.advance();
    latestSimTimestampMsRef.current = 0;
    resetTimerDisplay();
    finalizedReportRef.current = null;
    retryStartMsRef.current = null;
    setVehicleId(nextId);
    hubRef.current?.getHapticsBridge().stop();
    wheelTrackerRef.current.reset();
    sceneHandleRef.current?.setHeadLookYawDeg(headDragRef.current.reset());
    hubRef.current?.resetForVehicle(nextId, preset.recommendedHandbrake);
    sceneHandleRef.current?.setVehicleSpec(nextId);
    workerRef.current?.postMessage({
      type: 'set_vehicle',
      vehicleSpecId: nextId,
      spawn: preset.spawn,
      resetEpoch: nextEpoch,
    } satisfies PhysicsWorkerRequest);
    if (hubRef.current) {
      workerRef.current?.postMessage({
        type: 'control',
        frame: hubRef.current.sample(1 / 60, performance.now()),
      } satisfies PhysicsWorkerRequest);
    }
    engineRef.current?.reset({
      examMode: examModeRef.current,
      vehicleSpec: PHASE1_VEHICLE_SPECS[nextId],
      station: spawnPresetToStation(spawnIdRef.current),
    });
    prevEngineStatusRef.current = 'in_progress';
    setExamHudSummary({ minorCount: 0, seriousCount: 0, status: 'in_progress' });
    setYellowSheetReport(null);
    setToast(null);
  };

  const handleSelectSpawn = (nextSpawnId: PartBSpawnPresetId) => {
    const effectiveSpawnId: PartBSpawnPresetId = !isSingleStationSpawnAllowed(examModeRef.current)
      ? 'free_yard'
      : nextSpawnId;
    spawnIdRef.current = effectiveSpawnId;
    const preset = PART_B_SPAWN_PRESETS[effectiveSpawnId];
    const nextEpoch = epochGuardRef.current.advance();
    latestSimTimestampMsRef.current = 0;
    resetTimerDisplay();
    finalizedReportRef.current = null;
    retryStartMsRef.current = null;
    setSpawnId(effectiveSpawnId);
    hubRef.current?.getHapticsBridge().stop();
    wheelTrackerRef.current.reset();
    sceneHandleRef.current?.setHeadLookYawDeg(headDragRef.current.reset());
    hubRef.current?.resetForVehicle(vehicleIdRef.current, preset.recommendedHandbrake);
    workerRef.current?.postMessage({
      type: 'reset',
      spawn: preset.spawn,
      resetEpoch: nextEpoch,
    } satisfies PhysicsWorkerRequest);
    if (hubRef.current) {
      workerRef.current?.postMessage({
        type: 'control',
        frame: hubRef.current.sample(1 / 60, performance.now()),
      } satisfies PhysicsWorkerRequest);
    }
    engineRef.current?.reset({
      examMode: examModeRef.current,
      vehicleSpec: PHASE1_VEHICLE_SPECS[vehicleIdRef.current],
      station: spawnPresetToStation(effectiveSpawnId),
    });
    prevEngineStatusRef.current = 'in_progress';
    setExamHudSummary({ minorCount: 0, seriousCount: 0, status: 'in_progress' });
    setYellowSheetReport(null);
    setToast(null);
  };

  const handleSelectExamMode = (nextMode: ExamMode) => {
    examModeRef.current = nextMode;
    finalizedReportRef.current = null;
    setExamMode(nextMode);
    hubRef.current?.getHapticsBridge().stop();
    const effectiveCamera = sceneHandleRef.current?.setExamMode(nextMode) ?? 'cockpit';
    setCameraMode(effectiveCamera);
    if (!areGuidedOverlaysAllowed(nextMode)) {
      setGuidedOverlaysEnabled(false);
    }
    if (!isSingleStationSpawnAllowed(nextMode) && spawnIdRef.current !== 'free_yard') {
      spawnIdRef.current = 'free_yard';
      setSpawnId('free_yard');
      const preset = PART_B_SPAWN_PRESETS.free_yard;
      const nextEpoch = epochGuardRef.current.advance();
      latestSimTimestampMsRef.current = 0;
      resetTimerDisplay();
      retryStartMsRef.current = null;
      hubRef.current?.resetForVehicle(vehicleIdRef.current, preset.recommendedHandbrake);
      wheelTrackerRef.current.reset();
      sceneHandleRef.current?.setHeadLookYawDeg(headDragRef.current.reset());
      workerRef.current?.postMessage({
        type: 'reset',
        spawn: preset.spawn,
        resetEpoch: nextEpoch,
      } satisfies PhysicsWorkerRequest);
      if (hubRef.current) {
        workerRef.current?.postMessage({
          type: 'control',
          frame: hubRef.current.sample(1 / 60, performance.now()),
        } satisfies PhysicsWorkerRequest);
      }
    }
    engineRef.current?.reset({
      examMode: nextMode,
      vehicleSpec: PHASE1_VEHICLE_SPECS[vehicleIdRef.current],
      station: spawnPresetToStation(spawnIdRef.current),
    });
    prevEngineStatusRef.current = 'in_progress';
    setExamHudSummary({ minorCount: 0, seriousCount: 0, status: 'in_progress' });
    setYellowSheetReport(null);
    setToast(null);
  };

  const handleSelectCamera = (nextCam: CameraMode) => {
    const effective = sceneHandleRef.current?.requestCameraMode(nextCam) ?? 'cockpit';
    setCameraMode(effective);
  };

  const handleSelectLocale = (next: AppLocale) => {
    localeRef.current = next;
    setLocale(next);
    saveLocale(next);
  };

  const handleInstantRetry = () => {
    const nextEpoch = epochGuardRef.current.advance();
    retryStartMsRef.current = performance.now();
    latestSimTimestampMsRef.current = 0;
    resetTimerDisplay();
    finalizedReportRef.current = null;
    const preset = PART_B_SPAWN_PRESETS[spawnIdRef.current];
    hubRef.current?.getHapticsBridge().stop();
    wheelTrackerRef.current.reset();
    sceneHandleRef.current?.setHeadLookYawDeg(headDragRef.current.reset());
    hubRef.current?.resetForVehicle(vehicleIdRef.current, preset.recommendedHandbrake);
    workerRef.current?.postMessage({
      type: 'reset',
      spawn: preset.spawn,
      resetEpoch: nextEpoch,
    } satisfies PhysicsWorkerRequest);
    if (hubRef.current) {
      workerRef.current?.postMessage({
        type: 'control',
        frame: hubRef.current.sample(1 / 60, performance.now()),
      } satisfies PhysicsWorkerRequest);
    }
    engineRef.current?.reset({
      examMode: examModeRef.current,
      vehicleSpec: PHASE1_VEHICLE_SPECS[vehicleIdRef.current],
      station: spawnPresetToStation(spawnIdRef.current),
    });
    prevEngineStatusRef.current = 'in_progress';
    setExamHudSummary({ minorCount: 0, seriousCount: 0, status: 'in_progress' });
    setYellowSheetReport(null);
    setToast(pickText(HK_UI_DICTIONARY.microDrill.readyToast, localeRef.current));
  };

  const handleOpenYellowSheet = () => {
    if (examModeRef.current === 'mock_part_c') {
      setToast(
        `${pickText(HK_UI_DICTIONARY.yellowSheet.partCTitle, localeRef.current)}: ${pickText(
          HK_UI_DICTIONARY.yellowSheet.notEvaluated,
          localeRef.current,
        )}`,
      );
      return;
    }
    setShowSetup(false);
    const report = finalizedReportRef.current ?? engineRef.current?.peekReport();
    if (report) {
      setYellowSheetReport(report);
    }
  };

  const handleSelectSteeringMode = (nextMode: TouchSteeringMode) => {
    wheelTrackerRef.current.reset();
    hubRef.current?.setTouchSteeringMode(nextMode);
    if (nextMode === 'gyro') {
      void hubRef.current?.requestGyroPermission();
    }
  };

  const handleToggleGuidedOverlays = () => {
    const next = !guidedOverlaysEnabled;
    const effective = sceneHandleRef.current?.setGuidedOverlaysEnabled(next) ?? next;
    setGuidedOverlaysEnabled(effective);
  };

  const handleToggleAudioMute = () => {
    const next = !audioMuted;
    setAudioMuted(next);
    audioRef.current?.setMuted(next);
  };

  const handleEnterCustomiseFromSetup = () => {
    setShowSetup(false);
    if (!showTouchHud) {
      setTouchHudPref('show');
    }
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

  const applyClusterPatch = (
    id: HudClusterId,
    patch: Partial<{ offsetX: number; offsetY: number; scale: number; opacity: number }>,
  ) => {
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
      // Ignore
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

  // Cumulative ±540° multi-turn steering wheel drag (DRV-041 / UX-P0-01)
  const handleWheelPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (customiseMode) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const currentSteer = hubRef.current?.getWheelSteer() ?? 0;
    const update = wheelTrackerRef.current.beginDrag(
      e.pointerId,
      e.clientX,
      e.clientY,
      centerX,
      centerY,
      currentSteer,
    );
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    void audioRef.current?.unlock();
    hubRef.current?.setWheelSteer(update.normalizedSteer, true);
  };

  const handleWheelPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const update = wheelTrackerRef.current.moveDrag(e.pointerId, e.clientX, e.clientY);
    if (!update) {
      return;
    }
    hubRef.current?.setWheelSteer(update.normalizedSteer, true);
  };

  const handleWheelPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (wheelTrackerRef.current.endDrag(e.pointerId)) {
      hubRef.current?.releaseWheel();
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleWheelPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    wheelTrackerRef.current.endDrag(e.pointerId);
    hubRef.current?.releaseWheel();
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

  // Continuous drag-to-turn head + quick swipe opposite direction back to 0° (DRV-043)
  const handleHeadPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (customiseMode || isSimPaused) {
      return;
    }
    headDragRef.current.onPointerDown(e.pointerId, e.clientX, performance.now());
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };
  const handleHeadPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const yawDeg = headDragRef.current.onPointerMove(e.pointerId, e.clientX, performance.now());
    if (yawDeg !== null) {
      sceneHandleRef.current?.setHeadLookYawDeg(yawDeg);
    }
  };
  const handleHeadPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const res = headDragRef.current.onPointerUp(e.pointerId, e.clientX, performance.now());
    if (res) {
      sceneHandleRef.current?.setHeadLookYawDeg(res.targetYawDeg);
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };
  const handleHeadPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    headDragRef.current.onPointerCancel(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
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
    showClutchCluster && guidedOverlaysEnabled && areGuidedOverlaysAllowed(examMode);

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
      transform: `translate(${cfg.offsetX.toFixed(1)}px, ${cfg.offsetY.toFixed(
        1,
      )}px) scale(${cfg.scale.toFixed(2)})`,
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
  const microStation = spawnPresetToStation(spawnId);
  const microStats = getStationStats(microDrillState, microStation);
  const activeStationKey: PartBSpawnPresetId | 'full_part_b' =
    examMode === 'mock_part_b' || examMode === 'mock_combined' ? 'full_part_b' : spawnId;
  const guidedCoach = computeGuidedStepCoach({
    examMode,
    spawnId,
    isManual,
    handbrake: uiHandbrake,
    gear: uiGear,
    signal: uiSignal,
    runStatus: examHudSummary.status,
  });
  const nextStationId = getNextPartBStation(spawnId, examMode);
  const totalFaults = examHudSummary.minorCount + examHudSummary.seriousCount;
  const workerHasError = workerStatus.startsWith('Physics');

  return (
    <div
      className="sim-shell"
      data-hud-mode={showTouchHud ? 'touch' : 'desktop'}
      data-sim-paused={isSimPaused ? '1' : '0'}
    >
      <div
        ref={canvasHostRef}
        className="sim-canvas-host"
        onPointerDown={handleHeadPointerDown}
        onPointerMove={handleHeadPointerMove}
        onPointerUp={handleHeadPointerUp}
        onPointerCancel={handleHeadPointerCancel}
      />

      {/* Minimal split topbar: brand/mode on left, 3 clean buttons (Retry · Yellow Sheet · ⚙) on right */}
      <div className="sim-topbar">
        <div className="sim-topbar-pill sim-topbar-left">
          <span className="sim-brand">{pickText(HK_UI_DICTIONARY.brandTitle, locale)}</span>
          <span className="sim-topbar-mode">{pickText(HK_UI_DICTIONARY.examModes[examMode], locale)}</span>
          {guidedOverlaysEnabled ? (
            <span className="sim-topbar-badge">
              {pickText(HK_UI_DICTIONARY.topbar.guided, locale)}
            </span>
          ) : null}
          {debugMode || workerHasError ? (
            <span className={workerHasError ? 'sim-topbar-error' : 'sim-topbar-status'}>
              {workerStatus}
            </span>
          ) : null}
          {renderError ? <span className="sim-topbar-error">{renderError}</span> : null}
          {debugMode ? (
            <span className="sim-topbar-badge sim-topbar-haptic" title="Active haptic tier">
              {hapticTier}
            </span>
          ) : null}
        </div>

        <div className="sim-topbar-pill sim-topbar-right">
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            data-header-action="retry"
            onClick={(e) => {
              e.currentTarget.blur();
              handleInstantRetry();
            }}
          >
            {pickText(HK_UI_DICTIONARY.topbar.retry, locale)}
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-slim sim-ys-trigger"
            data-header-action="yellow-sheet"
            onClick={(e) => {
              e.currentTarget.blur();
              handleOpenYellowSheet();
            }}
          >
            {pickText(HK_UI_DICTIONARY.topbar.yellowSheet, locale)}
            {totalFaults > 0 ? (
              <span
                className={`sim-ys-dot${examHudSummary.seriousCount > 0 ? ' sim-ys-dot-serious' : ''}`}
              >
                {totalFaults}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-slim"
            data-header-action="setup"
            aria-label={pickText(HK_UI_DICTIONARY.topbar.setup, locale)}
            data-active={showSetup}
            onClick={(e) => {
              e.currentTarget.blur();
              setShowSetup((prev) => !prev);
            }}
          >
            ⚙
          </button>
        </div>
      </div>

      {/* DRV-047: Compact Active Drill Objective Pill + 1-Line Guided Step Coach (hidden in Mock Exam) */}
      <div className="sim-objective-stack">
        <div className="sim-objective-pill">
          <span className="sim-objective-station">
            {pickText(HK_UI_DICTIONARY.stations[activeStationKey], locale)}
          </span>
          <span className="sim-objective-sep" aria-hidden="true">·</span>
          <span
            className={`sim-exam-minor${examHudSummary.minorCount > 0 ? ' sim-exam-active' : ''}`}
          >
            {pickText(HK_UI_DICTIONARY.topbar.minorShort, locale)} {examHudSummary.minorCount}
          </span>
          <span
            className={`sim-exam-serious${examHudSummary.seriousCount > 0 ? ' sim-exam-active' : ''}`}
          >
            {pickText(HK_UI_DICTIONARY.topbar.seriousShort, locale)} {examHudSummary.seriousCount}
          </span>
          <span className="sim-objective-sep" aria-hidden="true">·</span>
          <span ref={drillTimerRef} className="sim-objective-timer">00:00</span>
          {examMode === 'micro_drill' && microStats.totalAttempts > 0 ? (
            <span className="sim-micro-pill">
              {microStats.currentStreak}·{Math.round(microStats.passRatePct)}%
            </span>
          ) : null}
        </div>

        {guidedCoach ? (
          <div className="sim-coach-bar" data-coach-step={guidedCoach.stepKey}>
            <span className="sim-coach-dot" aria-hidden="true" />
            <span className="sim-coach-text">{pickText(guidedCoach.text, locale)}</span>
          </div>
        ) : null}
      </div>

      {debugMode ? (
        <div className="sim-perf" style={{ display: showPerfHud ? 'flex' : 'none' }}>
          <div ref={perfRef}>Render: -- FPS</div>
          <div ref={soakSummaryRef} className="sim-perf-soak-line">
            {pickText(HK_UI_DICTIONARY.hud.soakIdle, locale)}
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
              {pickText(
                soakRunning ? HK_UI_DICTIONARY.hud.stopSoak : HK_UI_DICTIONARY.hud.startSoak,
                locale,
              )}
            </button>
            <button
              type="button"
              className="sim-btn sim-btn-slim"
              onClick={(e) => {
                e.currentTarget.blur();
                void handleExportSoakJson();
              }}
            >
              {pickText(HK_UI_DICTIONARY.hud.exportJson, locale)}
            </button>
            {soakExportStatus ? <span className="sim-topbar-badge">{soakExportStatus}</span> : null}
          </div>
        </div>
      ) : null}

      {/* DRV-046: Adaptive Desktop Telemetry/Keycap Bar vs. Sculpted Translucent Touch Controls */}
      {!showTouchHud ? (
        <DesktopHudBar
          locale={locale}
          isManual={isManual}
          uiHandbrake={uiHandbrake}
          uiSignal={uiSignal}
          speedRef={speedRef}
          rpmFillRef={rpmFillRef}
          gearStallRef={gearStallRef}
          clutchFillRef={desktopClutchFillRef}
          onToggleHandbrake={() => hubRef.current?.toggleHandbrake()}
          onToggleSignal={(sig) => hubRef.current?.toggleSignal(sig)}
          onPulseStarter={() => hubRef.current?.pulseIgnitionStarter()}
        />
      ) : (
        <>
          {/* Steering cluster (cumulative ±540° wheel / gyro / buttons + compact instrument) */}
          <div
            className={clusterClass('steering')}
            style={clusterStyle('steering')}
            {...clusterDragHandlers('steering')}
          >
            <div className="hud-cluster-body hud-steering-body">
              <div className="hud-instrument">
                <span className="hud-speed">
                  <span ref={speedRef}>0.0</span>{' '}
                  <span className="hud-speed-unit">
                    {pickText(HK_UI_DICTIONARY.hud.speedUnit, locale)}
                  </span>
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
                  data-wheel-deg="0.0"
                  onPointerDown={handleWheelPointerDown}
                  onPointerMove={handleWheelPointerMove}
                  onPointerUp={handleWheelPointerUp}
                  onPointerCancel={handleWheelPointerCancel}
                >
                  <svg
                    className="hud-wheel-lock-ring"
                    viewBox="0 0 120 120"
                    aria-hidden="true"
                  >
                    <circle
                      cx="60"
                      cy="60"
                      r="56"
                      fill="none"
                      stroke="rgba(148, 163, 184, 0.24)"
                      strokeWidth="4"
                    />
                    <circle
                      ref={steeringLockArcRef}
                      cx="60"
                      cy="60"
                      r="56"
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="4"
                      strokeLinecap="round"
                      strokeDasharray={`0 ${STEERING_LOCK_RING_CIRCUMFERENCE.toFixed(2)}`}
                      strokeDashoffset="0"
                      transform="rotate(-90 60 60)"
                    />
                  </svg>
                  <div ref={steeringWheelVisualRef} className="hud-wheel-visual">
                    <span className="hud-wheel-top" />
                    <span className="hud-wheel-hub" />
                    <span className="hud-wheel-spoke hud-wheel-spoke-left" />
                    <span className="hud-wheel-spoke hud-wheel-spoke-right" />
                    <span className="hud-wheel-spoke hud-wheel-spoke-bottom" />
                  </div>
                  <span ref={steeringDegRef} className="hud-wheel-deg">0°</span>
                </div>
              ) : null}

              {steeringMode === 'gyro' ? (
                <div className="hud-gyro">
                  <div className="hud-gyro-track">
                    <div ref={gyroIndicatorRef} className="hud-gyro-dot" />
                  </div>
                  <span className="hud-gyro-label">
                    {pickText(HK_UI_DICTIONARY.hud.gyroTilt, locale)}
                  </span>
                  <button
                    type="button"
                    className="sim-btn"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      void handleGyroRecalibrate();
                    }}
                  >
                    {pickText(HK_UI_DICTIONARY.hud.recalibrate, locale)}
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

          {/* Borderless translucent SVG sculpted brake (wide coral) & throttle (tall emerald) pedals */}
          <div
            className={clusterClass('pedals')}
            style={clusterStyle('pedals')}
            {...clusterDragHandlers('pedals')}
          >
            <div className="hud-pedals-sculpted">
              <div
                className="hud-pedal hud-pedal-brake"
                role="slider"
                aria-label={pickText(HK_UI_DICTIONARY.hud.brake, locale)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                onPointerDown={handleBrakePointerDown}
                onPointerMove={handleBrakePointerMove}
                onPointerUp={handleBrakePointerUp}
                onPointerCancel={handleBrakePointerCancel}
              >
                <div ref={brakeFillRef} className="hud-pedal-fill hud-pedal-fill-brake" />
                <svg
                  className="hud-pedal-svg"
                  viewBox="0 0 72 96"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M10 6 H62 Q68 6 68 14 L64 84 Q63 92 55 92 H17 Q9 92 8 84 L4 14 Q4 6 10 6 Z"
                    fill="none"
                    stroke="rgba(251, 113, 133, 0.72)"
                    strokeWidth="2"
                  />
                  <line x1="16" y1="26" x2="56" y2="26" stroke="rgba(251, 113, 133, 0.38)" strokeWidth="2.5" strokeLinecap="round" />
                  <line x1="16" y1="40" x2="56" y2="40" stroke="rgba(251, 113, 133, 0.38)" strokeWidth="2.5" strokeLinecap="round" />
                  <line x1="17" y1="54" x2="55" y2="54" stroke="rgba(251, 113, 133, 0.38)" strokeWidth="2.5" strokeLinecap="round" />
                  <line x1="18" y1="68" x2="54" y2="68" stroke="rgba(251, 113, 133, 0.38)" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
                <span className="hud-pedal-label">
                  {pickText(HK_UI_DICTIONARY.hud.brake, locale)}
                </span>
              </div>

              <div
                className="hud-pedal hud-pedal-throttle"
                role="slider"
                aria-label={pickText(HK_UI_DICTIONARY.hud.throttle, locale)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                onPointerDown={handleThrottlePointerDown}
                onPointerMove={handleThrottlePointerMove}
                onPointerUp={handleThrottlePointerUp}
                onPointerCancel={handleThrottlePointerCancel}
              >
                <div ref={throttleFillRef} className="hud-pedal-fill hud-pedal-fill-throttle" />
                <svg
                  className="hud-pedal-svg"
                  viewBox="0 0 56 132"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M12 5 H44 Q51 5 51 14 L49 120 Q49 127 42 127 H14 Q7 127 7 120 L5 14 Q5 5 12 5 Z"
                    fill="none"
                    stroke="rgba(52, 211, 153, 0.72)"
                    strokeWidth="2"
                  />
                  <line x1="20" y1="26" x2="20" y2="108" stroke="rgba(52, 211, 153, 0.36)" strokeWidth="2.2" strokeLinecap="round" />
                  <line x1="28" y1="22" x2="28" y2="112" stroke="rgba(52, 211, 153, 0.36)" strokeWidth="2.2" strokeLinecap="round" />
                  <line x1="36" y1="26" x2="36" y2="108" stroke="rgba(52, 211, 153, 0.36)" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
                <span className="hud-pedal-label">
                  {pickText(HK_UI_DICTIONARY.hud.throttle, locale)}
                </span>
              </div>
            </div>
          </div>

          {/* Manual clutch cluster (amber bite-zone gauge, hidden in 1A / 2A) */}
          {showClutchCluster ? (
            <div
              className={clusterClass('clutch')}
              style={clusterStyle('clutch')}
              {...clusterDragHandlers('clutch')}
            >
              <div className="hud-cluster-body hud-clutch-body">
                {showBiteMeter ? (
                  <div className="hud-bite-meter">
                    <svg
                      viewBox="0 0 80 80"
                      className="hud-bite-svg"
                      aria-label="Clutch bite-point arc meter"
                    >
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
                        strokeDasharray={`${(0.4 * CLUTCH_ARC_CIRCUMFERENCE).toFixed(
                          2,
                        )} ${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)}`}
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
                        strokeDasharray={`${CLUTCH_ARC_CIRCUMFERENCE.toFixed(
                          2,
                        )} ${CLUTCH_ARC_CIRCUMFERENCE.toFixed(2)}`}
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
                      {pickText(HK_UI_DICTIONARY.hud.clutch, locale)}{' '}
                      <span ref={clutchLabelValRef}>1.00</span>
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
                    {pickText(HK_UI_DICTIONARY.hud.starter, locale)}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Clean Vertical P/R/N/D (or Manual H-Gate) Gear Stalk + (P) Handbrake */}
          <div
            className={clusterClass('gears')}
            style={clusterStyle('gears')}
            {...clusterDragHandlers('gears')}
          >
            <div className="hud-cluster-body hud-gear-stalk-body">
              <div className={`hud-gear-stalk${isManual ? ' hud-gear-stalk-manual' : ''}`}>
                {(isManual ? MANUAL_GEARS : AUTO_GEARS).map((g) => (
                  <button
                    key={g}
                    type="button"
                    className="sim-btn hud-gear-btn"
                    data-active={uiGear === g}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      hubRef.current?.setGear(g);
                    }}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="sim-btn hud-hb-btn"
                aria-label={pickText(HK_UI_DICTIONARY.hud.handbrake, locale)}
                data-active={uiHandbrake}
                onClick={(e) => {
                  e.currentTarget.blur();
                  hubRef.current?.toggleHandbrake();
                }}
              >
                (P)
              </button>
            </div>
          </div>

          {/* Stalks & horn cluster */}
          <div
            className={clusterClass('stalks')}
            style={clusterStyle('stalks')}
            {...clusterDragHandlers('stalks')}
          >
            <div className="hud-cluster-body hud-stalks-body">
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
        </>
      )}

      {customiseMode ? (
        <div className="sim-customizer-toolbar">
          {selectedCluster && selectedCfg ? (
            <>
              <span className="sim-customizer-title">
                {pickText(HK_UI_DICTIONARY.hud.customiserSelected, locale)}: {selectedCluster}
              </span>
              <label className="sim-customizer-slider">
                <span>
                  {pickText(HK_UI_DICTIONARY.hud.customiserScale, locale)}{' '}
                  {Math.round(selectedCfg.scale * 100)}%
                </span>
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
                <span>
                  {pickText(HK_UI_DICTIONARY.hud.customiserOpacity, locale)}{' '}
                  {Math.round(selectedCfg.opacity * 100)}%
                </span>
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
            <span className="sim-customizer-title">
              {pickText(HK_UI_DICTIONARY.hud.customiserSelectHint, locale)}
            </span>
          )}
          <button
            type="button"
            className="sim-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              handleResetCustomiser();
            }}
          >
            {pickText(HK_UI_DICTIONARY.hud.reset, locale)}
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
            {pickText(HK_UI_DICTIONARY.hud.done, locale)}
          </button>
        </div>
      ) : null}

      {toast ? <div className="sim-toast">{toast}</div> : null}

      {showSetup ? (
        <SetupModal
          locale={locale}
          vehicleId={vehicleId}
          spawnId={spawnId}
          examMode={examMode}
          cameraMode={cameraMode}
          steeringMode={steeringMode}
          touchHudPref={touchHudPref}
          audioMuted={audioMuted}
          guidedOverlaysEnabled={guidedOverlaysEnabled}
          customiseMode={customiseMode}
          debugMode={debugMode}
          showPerfHud={showPerfHud}
          onSelectVehicle={handleSelectVehicle}
          onSelectSpawn={handleSelectSpawn}
          onSelectExamMode={handleSelectExamMode}
          onSelectCamera={handleSelectCamera}
          onSelectSteeringMode={handleSelectSteeringMode}
          onSelectTouchHudPref={setTouchHudPref}
          onToggleAudioMute={handleToggleAudioMute}
          onToggleGuidedOverlays={handleToggleGuidedOverlays}
          onEnterCustomise={handleEnterCustomiseFromSetup}
          onSelectLocale={handleSelectLocale}
          onTogglePerfHud={() => setShowPerfHud((prev) => !prev)}
          onClose={() => setShowSetup(false)}
        />
      ) : null}

      {yellowSheetReport ? (
        <YellowSheetModal
          report={yellowSheetReport}
          locale={locale}
          nextStationId={nextStationId}
          onNextStation={(nextId) => {
            handleSelectSpawn(nextId);
          }}
          onClose={() => {
            setYellowSheetReport(null);
          }}
          onRetry={() => {
            handleInstantRetry();
          }}
        />
      ) : null}

      {portraitGuardActive ? (
        <PortraitGuardOverlay
          locale={locale}
          onContinuePortrait={() => setPortraitDismissed(true)}
        />
      ) : null}
    </div>
  );
}
