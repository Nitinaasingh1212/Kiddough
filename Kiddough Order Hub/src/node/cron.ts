// Minimal 5-field cron matcher (minute hour day-of-month month day-of-week), UTC like Cloudflare Cron Triggers.
// Supports *, */n, n, a-b and comma lists: enough for the schedules in wrangler.jsonc.
function fieldMatches(field: string, value: number, min: number): boolean {
  return field.split(',').some((part) => {
    const [range, stepStr] = part.split('/');
    const step = stepStr ? Number(stepStr) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad cron step: ${part}`);
    let lo: number;
    let hi: number;
    if (range === '*') (lo = min), (hi = Number.MAX_SAFE_INTEGER);
    else if (range.includes('-')) [lo, hi] = range.split('-').map(Number);
    else (lo = Number(range)), (hi = stepStr ? Number.MAX_SAFE_INTEGER : lo);
    if (Number.isNaN(lo) || Number.isNaN(hi)) throw new Error(`Bad cron field: ${part}`);
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

export function cronMatches(expr: string, d: Date): boolean {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`Cron needs 5 fields: ${expr}`);
  return (
    fieldMatches(f[0], d.getUTCMinutes(), 0) &&
    fieldMatches(f[1], d.getUTCHours(), 0) &&
    fieldMatches(f[2], d.getUTCDate(), 1) &&
    fieldMatches(f[3], d.getUTCMonth() + 1, 1) &&
    fieldMatches(f[4], d.getUTCDay(), 0)
  );
}

/** The jobs Cloudflare runs from wrangler.jsonc "triggers.crons", by name for the /internal/cron URL. */
export const CRON_JOBS = {
  sync: '*/10 * * * *', // channel order sync
  tracking: '*/30 * * * *', // tracking sync (Phase 7)
  daily: '30 3 * * *', // 09:00 IST health check (+ database backup on Node)
} as const;
export type CronJob = keyof typeof CRON_JOBS;

/** One run per job per schedule slot, so the internal timer and an external cron URL never double-run. */
export function slotOf(job: CronJob, d: Date): string {
  const day = d.toISOString().slice(0, 10);
  if (job === 'daily') return day;
  const every = job === 'sync' ? 10 : 30;
  return `${day}T${d.getUTCHours()}:${Math.floor(d.getUTCMinutes() / every)}`;
}
