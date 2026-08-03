'use client';

/**
 * Filter progress / error overlay, shared by MapCanvas and CityscapeMap.
 *
 * Filtering happens in a Web Worker, so its progress is real: the worker reports
 * completed row batches. This replaces an indefinite spinner with a percentage,
 * and makes a worker failure visible rather than an indefinitely stuck load.
 */
export function TerrainFilterStatus({
  progress,
  error,
}: {
  progress: number | null;
  error: string | null;
}) {
  if (error) {
    return (
      <div
        role="alert"
        className="absolute left-1/2 top-4 z-40 -translate-x-1/2 rounded-lg border border-red-500/40 bg-red-950/80 px-4 py-2 text-sm text-red-100 shadow-2xl"
      >
        Terrain filtering failed: {error}
      </div>
    );
  }

  if (progress === null) return null;

  const percent = Math.round(progress * 100);

  return (
    <div className="absolute left-1/2 top-4 z-40 -translate-x-1/2 rounded-lg glass px-4 py-2 shadow-2xl min-w-[220px]">
      <div className="mb-1.5 flex items-center justify-between text-xs text-white/90">
        <span>Filtering terrain…</span>
        <span className="font-medium tabular-nums">{percent}%</span>
      </div>
      <div
        className="h-1.5 w-full overflow-hidden rounded bg-white/15"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full bg-gradient-to-r from-yellow-500 to-amber-500 transition-[width] duration-150"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
