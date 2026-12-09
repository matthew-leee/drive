import {
  PHASE1_VEHICLE_SPECS,
  type BilingualText,
  type ExamPart,
  type FaultSectionId,
  type PartGradingSummary,
  type VehicleClassCode,
  type YellowSheetReport,
} from '@hk-drive/contracts';
import { getFaultsForVehicleClass } from '@hk-drive/rule-pack-hk-td';
import type { PartBSpawnPresetId } from '@hk-drive/world-hk/spec';
import { useEffect, useRef } from 'react';
import { HK_UI_DICTIONARY, pickText, type AppLocale } from '../i18n/dictionary.js';

export interface YellowSheetSectionItemRow {
  readonly itemId: string;
  readonly tdFormCode: string;
  readonly label: BilingualText;
  readonly colloquialHint: BilingualText;
  readonly minorCount: number;
  readonly seriousCount: number;
  readonly escalated: boolean;
}

export interface YellowSheetSectionRow {
  readonly section: FaultSectionId;
  readonly items: readonly YellowSheetSectionItemRow[];
}

export function buildYellowSheetSectionRows(
  partSummary: PartGradingSummary | undefined,
  vehicleClass: VehicleClassCode,
  part: ExamPart,
): readonly YellowSheetSectionRow[] {
  const definitions = getFaultsForVehicleClass(vehicleClass, part);
  const bySection = new Map<FaultSectionId, YellowSheetSectionItemRow[]>();
  for (const def of definitions) {
    const minorCount = partSummary?.minorCountByItemId[def.itemId] ?? 0;
    let seriousCount = 0;
    if (partSummary) {
      for (const event of partSummary.events) {
        if (event.itemId === def.itemId && event.severity === 'serious') {
          seriousCount += 1;
        }
      }
    }
    const escalated = partSummary?.escalatedItemIds.includes(def.itemId) ?? false;
    const itemRow: YellowSheetSectionItemRow = {
      itemId: def.itemId,
      tdFormCode: def.tdFormCode,
      label: def.label,
      colloquialHint: def.colloquialHint,
      minorCount,
      seriousCount,
      escalated,
    };
    const existing = bySection.get(def.section);
    if (existing) {
      existing.push(itemRow);
    } else {
      bySection.set(def.section, [itemRow]);
    }
  }
  const rows: YellowSheetSectionRow[] = [];
  for (const [section, items] of bySection) {
    rows.push({ section, items });
  }
  return rows;
}

export function formatDurationMs(durationMs: number): string {
  const safeMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  const totalSec = Math.floor(safeMs / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function chronologicalEvents(summary: PartGradingSummary | undefined) {
  if (!summary) {
    return [];
  }
  return [...summary.events].sort((a, b) => {
    if (a.timestampMs !== b.timestampMs) {
      return a.timestampMs - b.timestampMs;
    }
    if (a.simTick !== b.simTick) {
      return a.simTick - b.simTick;
    }
    return a.eventId.localeCompare(b.eventId);
  });
}

export type YellowSheetBadgeTone = 'in_progress' | 'pass' | 'fail';

/**
 * Computes semantic status badge tone for the Digital Yellow Sheet (DRV-044 / UX-P0-06):
 * - `in_progress` (sky blue #0284c7): active drill/exam preview with no serious faults yet
 * - `pass` (emerald #059669): passed Part B, Part C, or Combined test
 * - `fail` (crimson #b91c1c): any serious fault or failed part
 */
export function getYellowSheetBadgeTone(report: YellowSheetReport): YellowSheetBadgeTone {
  const hasSeriousFault =
    (report.partB?.seriousCount ?? 0) > 0 || (report.partC?.seriousCount ?? 0) > 0;
  if (report.evaluationComplete === false && !hasSeriousFault) {
    return 'in_progress';
  }
  if (
    report.resultState === 'COMBINED_PASS' ||
    report.resultState === 'PART_B_PASS' ||
    report.resultState === 'PART_C_PASS'
  ) {
    return 'pass';
  }
  return 'fail';
}

export interface YellowSheetModalProps {
  readonly report: YellowSheetReport;
  readonly locale: AppLocale;
  readonly nextStationId?: PartBSpawnPresetId | null;
  readonly onNextStation?: (stationId: PartBSpawnPresetId) => void;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}

export function YellowSheetModal({
  report,
  locale,
  nextStationId = null,
  onNextStation,
  onClose,
  onRetry,
}: YellowSheetModalProps) {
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

  const vehicleLabel = pickText(PHASE1_VEHICLE_SPECS[report.vehicleSpecId].label, locale);
  const examModeLabel = pickText(HK_UI_DICTIONARY.examModes[report.examMode], locale);
  const durationLabel = pickText(HK_UI_DICTIONARY.yellowSheet.durationLabel, locale);
  const candidateVehicleLabel = pickText(HK_UI_DICTIONARY.yellowSheet.candidateVehicle, locale);
  const examModeFieldLabel = pickText(HK_UI_DICTIONARY.yellowSheet.examModeLabel, locale);
  const resultCopy = HK_UI_DICTIONARY.examResults[report.resultState];
  const badgeTone = getYellowSheetBadgeTone(report);
  const isInProgressPreview = badgeTone === 'in_progress';
  const notEvaluatedText = pickText(HK_UI_DICTIONARY.yellowSheet.notEvaluated, locale);
  const resultBadge = isInProgressPreview
    ? pickText(HK_UI_DICTIONARY.topbar.inProgressBadge, locale)
    : pickText(resultCopy.badge, locale);
  const resultSummary = isInProgressPreview
    ? `${pickText(HK_UI_DICTIONARY.yellowSheet.partBTitle, locale)}: ${notEvaluatedText}`
    : pickText(resultCopy.summary, locale);
  const showRetainedNote =
    !isInProgressPreview &&
    (report.resultState === 'PART_B_PASS_PART_C_FAIL' ||
      report.resultState === 'PART_B_FAIL_PART_C_PASS');
  const partBRows = report.partB
    ? buildYellowSheetSectionRows(report.partB, report.vehicleClass, 'partB')
    : [];
  const partCRows = report.partC
    ? buildYellowSheetSectionRows(report.partC, report.vehicleClass, 'partC')
    : [];
  const partBEvents = chronologicalEvents(report.partB);
  const partCEvents = chronologicalEvents(report.partC);
  const minorShort = pickText(HK_UI_DICTIONARY.topbar.minorShort, locale);
  const seriousShort = pickText(HK_UI_DICTIONARY.topbar.seriousShort, locale);
  const escalatedText = pickText(HK_UI_DICTIONARY.yellowSheet.escalatedBadge, locale);
  const noFaultsText = pickText(HK_UI_DICTIONARY.yellowSheet.noFaultsInPart, locale);
  const disclaimerText = pickText(report.disclaimer, locale);
  const instructorTipBadge = pickText(HK_UI_DICTIONARY.yellowSheet.instructorTipBadge, locale);

  // Collect deduplicated faulted items so we can surface immediate HK instructor coaching tips
  const faultedTips = [...partBRows, ...partCRows]
    .flatMap((section) => section.items)
    .filter((item) => item.minorCount > 0 || item.seriousCount > 0);

  const renderPartTable = (
    title: string,
    rows: readonly YellowSheetSectionRow[],
    summary: PartGradingSummary | undefined,
  ) => {
    if (!summary) {
      return (
        <section className="ys-part">
          <h3 className="ys-part-title">{title}</h3>
          <p className="ys-not-evaluated">{notEvaluatedText}</p>
        </section>
      );
    }
    return (
      <section className="ys-part">
        <h3 className="ys-part-title">{title}</h3>
        <div className="ys-table-wrap">
          <table className="ys-table">
            <thead>
              <tr>
                <th>{pickText(HK_UI_DICTIONARY.yellowSheet.codeColumn, locale)}</th>
                <th>{pickText(HK_UI_DICTIONARY.yellowSheet.itemColumn, locale)}</th>
                <th>{pickText(HK_UI_DICTIONARY.yellowSheet.minorColumn, locale)}</th>
                <th>{pickText(HK_UI_DICTIONARY.yellowSheet.seriousColumn, locale)}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const sectionLabel = pickText(HK_UI_DICTIONARY.faultSections[row.section], locale);
                const itemRows = row.items.map((item) => {
                  const hasFault = item.minorCount > 0 || item.seriousCount > 0;
                  return (
                    <tr key={item.itemId} className={hasFault ? 'ys-row-faulted' : undefined}>
                      <td className="ys-code">{item.tdFormCode}</td>
                      <td className="ys-item">
                        <div>
                          {pickText(item.label, locale)}
                          {item.escalated ? (
                            <span className="ys-escalated-badge">{escalatedText}</span>
                          ) : null}
                        </div>
                        {hasFault ? (
                          <div className="ys-instructor-tip">
                            <span className="ys-instructor-tip-badge">{instructorTipBadge}</span>
                            <span>{pickText(item.colloquialHint, locale)}</span>
                          </div>
                        ) : null}
                      </td>
                      <td className="ys-minor-cell">
                        {item.minorCount > 0
                          ? item.escalated
                            ? `${item.minorCount} →`
                            : `✗ ${item.minorCount}`
                          : '—'}
                      </td>
                      <td className="ys-serious-cell">
                        {item.seriousCount > 0 ? `✗ ${item.seriousCount}` : '—'}
                      </td>
                    </tr>
                  );
                });
                return [
                  <tr key={`section-${row.section}`} className="ys-section-row">
                    <td colSpan={4}>{sectionLabel}</td>
                  </tr>,
                  ...itemRows,
                ];
              })}
            </tbody>
          </table>
        </div>
        <div className="ys-summary-line">
          <span>
            {pickText(HK_UI_DICTIONARY.yellowSheet.summaryMinor, locale)}: {summary.minorCount}
          </span>
          <span>
            {pickText(HK_UI_DICTIONARY.yellowSheet.summarySerious, locale)}: {summary.seriousCount}
          </span>
        </div>
      </section>
    );
  };

  const renderEvents = (
    title: string,
    events: ReturnType<typeof chronologicalEvents>,
  ) => (
    <section className="ys-events">
      <h3 className="ys-part-title">{title}</h3>
      {events.length === 0 ? (
        <p className="ys-no-faults">{noFaultsText}</p>
      ) : (
        <ol className="ys-event-list">
          {events.map((event) => (
            <li key={event.eventId} className="ys-event">
              <span className="ys-event-time">{formatDurationMs(event.timestampMs)}</span>
              <span className="ys-event-code">{event.itemId}</span>
              <span
                className={
                  event.severity === 'serious' ? 'ys-badge ys-badge-serious' : 'ys-badge ys-badge-minor'
                }
              >
                {event.severity === 'serious' ? seriousShort : minorShort}
              </span>
              {event.escalatedFromMinor ? (
                <span className="ys-escalated-tag">{escalatedText}</span>
              ) : null}
              <span className="ys-event-detail">{pickText(event.detail, locale)}</span>
              {event.metricValue !== undefined ? (
                <span className="ys-event-metric">
                  {event.metricValue}
                  {event.metricUnit ? ` ${event.metricUnit}` : ''}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );

  return (
    <div
      className="ys-backdrop"
      style={{ pointerEvents: 'auto' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="ys-card"
        role="dialog"
        aria-modal="true"
        aria-label={pickText(HK_UI_DICTIONARY.yellowSheet.title, locale)}
        style={{ pointerEvents: 'auto' }}
      >
        <div className="ys-header">
          <h2 className="ys-title">{pickText(HK_UI_DICTIONARY.yellowSheet.title, locale)}</h2>
          <p className="ys-subtitle">{pickText(HK_UI_DICTIONARY.yellowSheet.subtitle, locale)}</p>
          <div className="ys-meta">
            <span>
              {candidateVehicleLabel}: {vehicleLabel}
            </span>
            <span>
              {examModeFieldLabel}: {examModeLabel}
            </span>
            <span>
              {durationLabel}: {formatDurationMs(report.durationMs)}
            </span>
          </div>
        </div>

        <div className="ys-result-banner">
          <span
            className={`ys-result-badge ys-result-badge-${badgeTone}`}
            data-status-tone={badgeTone}
          >
            {resultBadge}
          </span>
          <p className="ys-result-summary">{resultSummary}</p>
          {showRetainedNote ? (
            <p className="ys-retained-note">
              {pickText(HK_UI_DICTIONARY.yellowSheet.partPassRetainedNote, locale)}
            </p>
          ) : null}
        </div>

        <div className="ys-scroll">
          {faultedTips.length > 0 ? (
            <section className="ys-tips-summary" aria-label={pickText(HK_UI_DICTIONARY.yellowSheet.instructorSummaryTitle, locale)}>
              <h3 className="ys-tips-summary-title">
                {pickText(HK_UI_DICTIONARY.yellowSheet.instructorSummaryTitle, locale)}
              </h3>
              <ul className="ys-tips-summary-list">
                {faultedTips.map((item) => (
                  <li key={`tip-${item.itemId}`} className="ys-tips-summary-item">
                    <span className="ys-tips-code">{item.tdFormCode}</span>
                    <span>{pickText(item.colloquialHint, locale)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {renderPartTable(
            pickText(HK_UI_DICTIONARY.yellowSheet.partBTitle, locale),
            partBRows,
            report.partB,
          )}
          {report.partC !== undefined || report.examMode === 'mock_combined'
            ? renderPartTable(
                pickText(HK_UI_DICTIONARY.yellowSheet.partCTitle, locale),
                partCRows,
                report.partC,
              )
            : null}
          {renderEvents(
            pickText(HK_UI_DICTIONARY.yellowSheet.faultEventsTitle, locale),
            partBEvents,
          )}
          {report.partC ? renderEvents(pickText(HK_UI_DICTIONARY.yellowSheet.partCTitle, locale), partCEvents) : null}
        </div>

        <div className="ys-disclaimer" title={disclaimerText}>
          {disclaimerText}
        </div>

        <div className="ys-footer">
          <button type="button" className="ys-retry-btn" onClick={onRetry}>
            {pickText(HK_UI_DICTIONARY.yellowSheet.retryDrillBtn, locale)}
          </button>
          {nextStationId && onNextStation ? (
            <button
              type="button"
              className={`ys-next-btn${badgeTone === 'pass' ? ' ys-next-btn-primary' : ''}`}
              data-next-station={nextStationId}
              onClick={() => onNextStation(nextStationId)}
            >
              {pickText(HK_UI_DICTIONARY.yellowSheet.nextStationPrefix, locale)}
              {locale === 'zhHK' ? '：' : ': '}
              {pickText(HK_UI_DICTIONARY.stations[nextStationId], locale)} →
            </button>
          ) : null}
          <button type="button" className="ys-close-btn" onClick={onClose}>
            {pickText(HK_UI_DICTIONARY.yellowSheet.closeBtn, locale)}
          </button>
        </div>
      </div>
    </div>
  );
}
