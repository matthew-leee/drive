import { HK_UI_DICTIONARY, pickText, type AppLocale } from '../i18n/dictionary.js';

export interface PortraitGuardOverlayProps {
  readonly locale: AppLocale;
  readonly onContinuePortrait: () => void;
}

/**
 * DRV-045 / UX-P0-05: Animated Rotate-to-Landscape orientation guard shown on narrow
 * portrait viewports (`width < 520 && height > width`), with a clean "Continue in Portrait"
 * escape hatch (preserving Session 2's drag-to-look real 3D mirrors without synthetic PIPs).
 */
export function PortraitGuardOverlay({
  locale,
  onContinuePortrait,
}: PortraitGuardOverlayProps) {
  return (
    <div
      className="sim-portrait-guard"
      role="dialog"
      aria-modal="true"
      aria-label={pickText(HK_UI_DICTIONARY.portraitGuard.title, locale)}
    >
      <div className="sim-portrait-card">
        <div className="sim-portrait-icon-wrap" aria-hidden="true">
          <svg
            className="sim-portrait-phone-svg"
            viewBox="0 0 96 96"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <g className="sim-portrait-phone-body">
              <rect
                x="30"
                y="14"
                width="36"
                height="68"
                rx="8"
                stroke="#facc15"
                strokeWidth="3.5"
                fill="rgba(15, 23, 42, 0.78)"
              />
              <line
                x1="43"
                y1="21"
                x2="53"
                y2="21"
                stroke="#94a3b8"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <rect
                x="35"
                y="27"
                width="26"
                height="42"
                rx="3"
                fill="rgba(56, 189, 248, 0.22)"
                stroke="rgba(56, 189, 248, 0.5)"
                strokeWidth="1.5"
              />
              <circle cx="48" cy="75" r="2.2" fill="#94a3b8" />
            </g>
            <path
              className="sim-portrait-arrow"
              d="M72 24 C82 32 85 45 81 58"
              stroke="#38bdf8"
              strokeWidth="2.8"
              strokeLinecap="round"
              fill="none"
            />
            <path
              className="sim-portrait-arrow"
              d="M76 54 L81 60 L87 55"
              stroke="#38bdf8"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>
        </div>

        <h2 className="sim-portrait-title">
          {pickText(HK_UI_DICTIONARY.portraitGuard.title, locale)}
        </h2>
        <p className="sim-portrait-subtitle">
          {pickText(HK_UI_DICTIONARY.portraitGuard.subtitle, locale)}
        </p>
        <p className="sim-portrait-tip">
          {pickText(HK_UI_DICTIONARY.portraitGuard.dragTip, locale)}
        </p>

        <button
          type="button"
          className="sim-portrait-continue-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onContinuePortrait();
          }}
        >
          {pickText(HK_UI_DICTIONARY.portraitGuard.continuePortrait, locale)}
        </button>
      </div>
    </div>
  );
}
