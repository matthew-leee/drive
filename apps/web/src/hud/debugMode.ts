/**
 * Returns true strictly when developer debug telemetry is explicitly requested via `?debug=1`
 * (or `?debug=true`). Keeps `Rapier3D 60 Hz Ready`, `web_vibration`, and perf counters out of
 * the learner-facing header by default (DRV-044 / UX-P0-06).
 */
export function isDebugModeEnabled(search?: string): boolean {
  const raw =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!raw) {
    return false;
  }
  const params = new URLSearchParams(raw);
  const flag = params.get('debug');
  return flag === '1' || flag === 'true';
}
