import type { Context } from 'hono';
import type { AppEnv } from '../env';

export const nowIso = () => new Date().toISOString();

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const forbidden = (msg = 'You do not have permission to do this') => new HttpError(403, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/** Append an audit_log row. Never put secrets or full PII in `details`. */
export async function audit(
  db: D1Database,
  userId: number | null,
  action: string,
  entity: string | null,
  entityId: string | number | null,
  details?: unknown,
) {
  await auditStmt(db, userId, action, entity, entityId, details).run();
}

export function auditStmt(
  db: D1Database,
  userId: number | null,
  action: string,
  entity: string | null,
  entityId: string | number | null,
  details?: unknown,
) {
  return db
    .prepare('INSERT INTO audit_log (user_id, action, entity, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(userId, action, entity, entityId === null ? null : String(entityId), details === undefined ? null : JSON.stringify(details), nowIso());
}

export async function readBody<T = Record<string, unknown>>(c: Context<AppEnv>): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    throw badRequest('Request body must be JSON');
  }
}

/** Run statements in D1 batches (each batch is atomic). */
export async function runBatches(db: D1Database, stmts: D1PreparedStatement[], size = 100) {
  for (let i = 0; i < stmts.length; i += size) await db.batch(stmts.slice(i, i + size));
}

export function intParam(v: string | undefined, def: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

const IST_MS = 5.5 * 3_600_000;
/** Start of the IST day `offsetDays` from today, as a UTC ISO string. */
export function istDayStart(offsetDays: number, now = Date.now()): string {
  const istMidnight = Math.floor((now + IST_MS) / 86_400_000) * 86_400_000;
  return new Date(istMidnight - IST_MS + offsetDays * 86_400_000).toISOString();
}
