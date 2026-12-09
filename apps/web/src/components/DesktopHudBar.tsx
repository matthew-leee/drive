import type { TurnSignalState } from '@hk-drive/contracts';
import type { RefObject } from 'react';
import { HK_UI_DICTIONARY, pickText, type AppLocale } from '../i18n/dictionary.js';

export interface DesktopHudBarProps {
  readonly locale: AppLocale;
  readonly isManual: boolean;
  readonly uiHandbrake: boolean;
  readonly uiSignal: TurnSignalState;
  readonly speedRef: RefObject<HTMLSpanElement | null>;
  readonly rpmFillRef: RefObject<HTMLDivElement | null>;
  readonly gearStallRef: RefObject<HTMLSpanElement | null>;
  readonly clutchFillRef: RefObject<HTMLDivElement | null>;
  readonly onToggleHandbrake: () => void;
  readonly onToggleSignal: (signal: Exclude<TurnSignalState, 'off'>) => void;
  readonly onPulseStarter: () => void;
}

/**
 * DRV-046 / UX-P1-01: Slim, high-contrast translucent bottom telemetry & keyboard/drag keycap
 * bar rendered on fine-pointer desktop viewports when touch overlays are auto-hidden.
 * All 60 Hz telemetry nodes (`speedRef`, `rpmFillRef`, `gearStallRef`, `clutchFillRef`) use
 * static initial text and imperative DOM updates for zero 60 Hz React re-renders.
 */
export function DesktopHudBar({
  locale,
  isManual,
  uiHandbrake,
  uiSignal,
  speedRef,
  rpmFillRef,
  gearStallRef,
  clutchFillRef,
  onToggleHandbrake,
  onToggleSignal,
  onPulseStarter,
}: DesktopHudBarProps) {
  return (
    <div className="desktop-hud-bar" data-hud-mode="desktop">
      <div className="desktop-hud-telemetry">
        <span className="desktop-hud-speed">
          <span ref={speedRef}>0.0</span>{' '}
          <span className="desktop-hud-unit">
            {pickText(HK_UI_DICTIONARY.hud.speedUnit, locale)}
          </span>
        </span>

        <div className="desktop-hud-rpm-track" aria-hidden="true">
          <div ref={rpmFillRef} className="desktop-hud-rpm-fill" />
        </div>

        <span ref={gearStallRef} className="desktop-hud-gear">D</span>

        <button
          type="button"
          className="desktop-hud-pill-btn"
          data-active={uiHandbrake}
          data-tone="handbrake"
          aria-label={pickText(HK_UI_DICTIONARY.hud.handbrake, locale)}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleHandbrake();
          }}
        >
          (P) {pickText(HK_UI_DICTIONARY.desktopHud.handbrakeShort, locale)}
        </button>

        <div className="desktop-hud-signals">
          <button
            type="button"
            className="desktop-hud-icon-btn"
            data-active={uiSignal === 'left'}
            aria-label="Left Turn Signal"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleSignal('left');
            }}
          >
            ◀
          </button>
          <button
            type="button"
            className="desktop-hud-icon-btn"
            data-active={uiSignal === 'right'}
            aria-label="Right Turn Signal"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleSignal('right');
            }}
          >
            ▶
          </button>
        </div>

        {isManual ? (
          <div className="desktop-hud-clutch-wrap" title={pickText(HK_UI_DICTIONARY.hud.clutch, locale)}>
            <span className="desktop-hud-clutch-label">
              {pickText(HK_UI_DICTIONARY.desktopHud.clutchShort, locale)}
            </span>
            <div className="desktop-hud-clutch-track">
              <div className="desktop-hud-clutch-bite" aria-hidden="true" />
              <div ref={clutchFillRef} className="desktop-hud-clutch-fill" />
            </div>
            <button
              type="button"
              className="desktop-hud-pill-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onPulseStarter();
              }}
            >
              {pickText(HK_UI_DICTIONARY.hud.starter, locale)}
            </button>
          </div>
        ) : null}
      </div>

      <span className="desktop-hud-divider" aria-hidden="true" />

      <div className="desktop-hud-keycaps" aria-label="Controls">
        <span className="desktop-keycap-item">
          <kbd>{pickText(HK_UI_DICTIONARY.desktopHud.dragKey, locale)}</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.dragLook, locale)}</span>
        </span>
        <span className="desktop-keycap-item">
          <kbd>W/S</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.gasBrake, locale)}</span>
        </span>
        <span className="desktop-keycap-item">
          <kbd>A/D</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.steer, locale)}</span>
        </span>
        <span className="desktop-keycap-item">
          <kbd>Space</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.handbrakeShort, locale)}</span>
        </span>
        <span className="desktop-keycap-item">
          <kbd>{isManual ? 'R/N/1-5' : 'P/R/N/G'}</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.gearShort, locale)}</span>
        </span>
        {isManual ? (
          <span className="desktop-keycap-item">
            <kbd>C/V</kbd>
            <span>{pickText(HK_UI_DICTIONARY.desktopHud.clutchShort, locale)}</span>
          </span>
        ) : null}
        <span className="desktop-keycap-item">
          <kbd>Q/E</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.glanceShort, locale)}</span>
        </span>
        <span className="desktop-keycap-item">
          <kbd>Z/X</kbd>
          <span>{pickText(HK_UI_DICTIONARY.desktopHud.signalShort, locale)}</span>
        </span>
      </div>
    </div>
  );
}
