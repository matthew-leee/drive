import {
  PHASE1_VEHICLE_SPECS,
  type CameraMode,
  type ExamMode,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import type { TouchSteeringMode } from '@hk-drive/input-hub';
import {
  PART_B_SPAWN_PRESETS,
  isCameraModeAllowed,
  type PartBSpawnPresetId,
} from '@hk-drive/world-hk';
import { useEffect, useRef, useState } from 'react';
import {
  areGuidedOverlaysAllowed,
  isSingleStationSpawnAllowed,
} from '../hud/hudLayoutStore.js';
import type { TouchHudPreference } from '../hud/viewportPolicy.js';
import { HK_UI_DICTIONARY, pickText, type AppLocale } from '../i18n/dictionary.js';

export type SetupModalTabId = 'vehicle' | 'practice' | 'controls';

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

const CAMERA_OPTIONS: readonly CameraMode[] = ['cockpit', 'chase', 'topDown'];

const EXAM_OPTIONS: readonly ExamMode[] = [
  'guided',
  'micro_drill',
  'mock_part_b',
  'mock_part_c',
  'mock_combined',
  'free_drive',
];

const STEERING_MODE_OPTIONS: readonly TouchSteeringMode[] = ['wheel', 'gyro', 'buttons'];
const TOUCH_HUD_OPTIONS: readonly TouchHudPreference[] = ['auto', 'show', 'hide'];

export interface SetupModalProps {
  readonly locale: AppLocale;
  readonly vehicleId: VehicleArchetypeId;
  readonly spawnId: PartBSpawnPresetId;
  readonly examMode: ExamMode;
  readonly cameraMode: CameraMode;
  readonly steeringMode: TouchSteeringMode;
  readonly touchHudPref: TouchHudPreference;
  readonly audioMuted: boolean;
  readonly guidedOverlaysEnabled: boolean;
  readonly customiseMode: boolean;
  readonly debugMode: boolean;
  readonly showPerfHud: boolean;
  readonly onSelectVehicle: (id: VehicleArchetypeId) => void;
  readonly onSelectSpawn: (id: PartBSpawnPresetId) => void;
  readonly onSelectExamMode: (mode: ExamMode) => void;
  readonly onSelectCamera: (mode: CameraMode) => void;
  readonly onSelectSteeringMode: (mode: TouchSteeringMode) => void;
  readonly onSelectTouchHudPref: (pref: TouchHudPreference) => void;
  readonly onToggleAudioMute: () => void;
  readonly onToggleGuidedOverlays: () => void;
  readonly onEnterCustomise: () => void;
  readonly onSelectLocale: (locale: AppLocale) => void;
  readonly onTogglePerfHud: () => void;
  readonly onClose: () => void;
}

/**
 * DRV-045 / UX-P0-05: Centered, simulation-pausing 3-tab Setup Modal (`車輛 · 練習 · 操控`)
 * designed to fit cleanly inside 844x390 landscape iPhone & 390x844 portrait viewports
 * with zero clipped text or buttons.
 */
export function SetupModal({
  locale,
  vehicleId,
  spawnId,
  examMode,
  cameraMode,
  steeringMode,
  touchHudPref,
  audioMuted,
  guidedOverlaysEnabled,
  customiseMode,
  debugMode,
  showPerfHud,
  onSelectVehicle,
  onSelectSpawn,
  onSelectExamMode,
  onSelectCamera,
  onSelectSteeringMode,
  onSelectTouchHudPref,
  onToggleAudioMute,
  onToggleGuidedOverlays,
  onEnterCustomise,
  onSelectLocale,
  onTogglePerfHud,
  onClose,
}: SetupModalProps) {
  const [activeTab, setActiveTab] = useState<SetupModalTabId>('practice');
  const cardRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    cardRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const activeSpec = PHASE1_VEHICLE_SPECS[vehicleId];
  const disclaimerText = pickText(HK_UI_DICTIONARY.disclaimer, locale);

  const tabs: readonly { readonly id: SetupModalTabId; readonly label: string }[] = [
    { id: 'vehicle', label: pickText(HK_UI_DICTIONARY.setup.tabVehicle, locale) },
    { id: 'practice', label: pickText(HK_UI_DICTIONARY.setup.tabPractice, locale) },
    { id: 'controls', label: pickText(HK_UI_DICTIONARY.setup.tabControls, locale) },
  ];

  const touchHudLabel = (pref: TouchHudPreference): string => {
    if (pref === 'auto') return pickText(HK_UI_DICTIONARY.setup.touchHudAuto, locale);
    if (pref === 'show') return pickText(HK_UI_DICTIONARY.setup.touchHudShow, locale);
    return pickText(HK_UI_DICTIONARY.setup.touchHudHide, locale);
  };

  return (
    <div
      className="sim-setup-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="sim-setup-modal"
        role="dialog"
        aria-modal="true"
        aria-label={pickText(HK_UI_DICTIONARY.setup.modalTitle, locale)}
      >
        <div className="sim-setup-header">
          <div className="sim-setup-title-group">
            <h2 className="sim-setup-title">
              {pickText(HK_UI_DICTIONARY.setup.modalTitle, locale)}
            </h2>
            <span className="sim-setup-paused-badge">
              {pickText(HK_UI_DICTIONARY.setup.pausedBadge, locale)}
            </span>
          </div>
          <div className="sim-setup-tabs" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className="sim-setup-tab"
                data-active={activeTab === tab.id}
                data-setup-tab={tab.id}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setActiveTab(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sim-setup-body">
          {activeTab === 'vehicle' ? (
            <>
              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.vehicle, locale)}
                </span>
                <div className="sim-badge-row">
                  {VEHICLE_OPTIONS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="sim-btn"
                      data-active={id === vehicleId}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectVehicle(id);
                      }}
                    >
                      {pickText(PHASE1_VEHICLE_SPECS[id].label, locale)}
                    </button>
                  ))}
                </div>
                <div className="sim-setup-spec-strip">
                  <span>
                    {pickText(
                      activeSpec.transmission === 'manual'
                        ? HK_UI_DICTIONARY.setup.transmissionManual
                        : HK_UI_DICTIONARY.setup.transmissionAuto,
                      locale,
                    )}
                  </span>
                  <span>·</span>
                  <span>
                    {pickText(HK_UI_DICTIONARY.setup.turningCircle, locale)}{' '}
                    {(activeSpec.turningRadiusM * 2).toFixed(1)} m
                  </span>
                </div>
              </div>

              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.camera, locale)}
                </span>
                <div className="sim-badge-row">
                  {CAMERA_OPTIONS.map((id) => {
                    const allowed = isCameraModeAllowed(id, examMode);
                    return (
                      <button
                        key={id}
                        type="button"
                        className="sim-btn"
                        disabled={!allowed}
                        data-active={cameraMode === id}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onSelectCamera(id);
                        }}
                      >
                        {pickText(HK_UI_DICTIONARY.cameras[id], locale)}
                        {!allowed ? ' 🔒' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          {activeTab === 'practice' ? (
            <>
              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.examMode, locale)}
                </span>
                <div className="sim-badge-row">
                  {EXAM_OPTIONS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="sim-btn"
                      data-active={examMode === id}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectExamMode(id);
                      }}
                    >
                      {pickText(HK_UI_DICTIONARY.examModes[id], locale)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.spawn, locale)}
                </span>
                <div className="sim-badge-row">
                  {SPAWN_OPTIONS.map((id) => {
                    const spawnAllowed = id === 'free_yard' || isSingleStationSpawnAllowed(examMode);
                    return (
                      <button
                        key={id}
                        type="button"
                        className="sim-btn"
                        disabled={!spawnAllowed}
                        data-active={id === spawnId}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          onSelectSpawn(id);
                        }}
                      >
                        {pickText(PART_B_SPAWN_PRESETS[id].label, locale)}
                        {!spawnAllowed ? ' 🔒' : ''}
                      </button>
                    );
                  })}
                </div>
                <div className="sim-setup-hint">
                  {pickText(HK_UI_DICTIONARY.stationHints[spawnId], locale)}
                </div>
              </div>

              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.guidedOverlays, locale)}
                </span>
                <div className="sim-badge-row">
                  <button
                    type="button"
                    className="sim-btn"
                    data-active={guidedOverlaysEnabled}
                    disabled={!areGuidedOverlaysAllowed(examMode)}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onToggleGuidedOverlays();
                    }}
                  >
                    {pickText(HK_UI_DICTIONARY.setup.guidedOverlays, locale)}
                    {!areGuidedOverlaysAllowed(examMode) ? ' 🔒' : ''}
                  </button>
                </div>
              </div>
            </>
          ) : null}

          {activeTab === 'controls' ? (
            <>
              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.touchHud, locale)}
                </span>
                <div className="sim-badge-row">
                  {TOUCH_HUD_OPTIONS.map((pref) => (
                    <button
                      key={pref}
                      type="button"
                      className="sim-btn"
                      data-active={touchHudPref === pref}
                      data-touch-hud-pref={pref}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectTouchHudPref(pref);
                      }}
                    >
                      {touchHudLabel(pref)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="sim-btn"
                    data-active={customiseMode}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onEnterCustomise();
                    }}
                  >
                    {pickText(HK_UI_DICTIONARY.setup.customiseHudBtn, locale)}
                  </button>
                </div>
              </div>

              <div className="sim-setup-row">
                <span className="sim-setup-label">
                  {pickText(HK_UI_DICTIONARY.setup.steeringMode, locale)}
                </span>
                <div className="sim-badge-row">
                  {STEERING_MODE_OPTIONS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="sim-btn"
                      data-active={steeringMode === id}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectSteeringMode(id);
                      }}
                    >
                      {pickText(HK_UI_DICTIONARY.steeringModes[id], locale)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sim-setup-split-row">
                <div className="sim-setup-row">
                  <span className="sim-setup-label">
                    {pickText(HK_UI_DICTIONARY.setup.language, locale)}
                  </span>
                  <div className="sim-badge-row">
                    <button
                      type="button"
                      className="sim-btn"
                      data-active={locale === 'zhHK'}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectLocale('zhHK');
                      }}
                    >
                      {HK_UI_DICTIONARY.localeNames.zhHK}
                    </button>
                    <button
                      type="button"
                      className="sim-btn"
                      data-active={locale === 'en'}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectLocale('en');
                      }}
                    >
                      {HK_UI_DICTIONARY.localeNames.en}
                    </button>
                  </div>
                </div>

                <div className="sim-setup-row">
                  <span className="sim-setup-label">
                    {pickText(HK_UI_DICTIONARY.setup.audio, locale)}
                  </span>
                  <div className="sim-badge-row">
                    <button
                      type="button"
                      className="sim-btn"
                      data-active={audioMuted}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onToggleAudioMute();
                      }}
                    >
                      {pickText(
                        audioMuted ? HK_UI_DICTIONARY.setup.unmute : HK_UI_DICTIONARY.setup.mute,
                        locale,
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {debugMode ? (
                <div className="sim-setup-row">
                  <span className="sim-setup-label">
                    {pickText(HK_UI_DICTIONARY.setup.perfHud, locale)}
                  </span>
                  <div className="sim-badge-row">
                    <button
                      type="button"
                      className="sim-btn"
                      data-active={showPerfHud}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onTogglePerfHud();
                      }}
                    >
                      {pickText(
                        showPerfHud ? HK_UI_DICTIONARY.setup.hidePerf : HK_UI_DICTIONARY.setup.showPerf,
                        locale,
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="sim-setup-footer">
          <div className="sim-setup-disclaimer" title={disclaimerText}>
            {disclaimerText}
          </div>
          <button
            type="button"
            className="sim-setup-resume-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onClose();
            }}
          >
            {pickText(HK_UI_DICTIONARY.setup.resumeBtn, locale)}
          </button>
        </div>
      </div>
    </div>
  );
}
