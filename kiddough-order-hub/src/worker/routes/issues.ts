// Issues / Tickets (NEXT_STEPS Decision 10, Amazon track A1). Marketplaces have no API for seller-support cases,
// so each case is recorded here, linked to an order or channel account, with the channel's case id and a notes timeline.
import { type Context, Hono } from 'hono';
import type { AppEnv } from '../env';
import { requirePerm } from '../auth';
import { auditStmt, badRequest, intParam, notFound, nowIso, readBody } from '../lib/util';

export const ISSUE_CATEGORIES = ['order', 'shipment', 'return', 'payment', 'listing', 'inventory', 'account', 'other'] as const;
export const ISSUE_STATUSES = ['open', 'waiting_channel', 'waiting_us', 'resolved', 'closed'] as const;
export const ACTIVE_ISSUE_STATUSES = ['open', 'waiting_channel', 'waiting_us'] as const;
export const ISSUE_PRIORITIES = ['low', 'normal', 'high'] as const;

type Status = (typeof ISSUE_STATUSES)[number];

interface IssueInput {
  title?: unknown;
  category?: unknown;
  priority?: unknown;
  status?: unknown;
  orderId?: unknown;
  accountId?: unknown;
  masterSku?: unknown;
  externalCaseId?: unknown;
  followUpAt?: unknown;
  assignedTo?: unknown;
  note?: unknown;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], what: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw badRequest(`${what} must be one of: ${allowed.join(', ')}`);
  return v as T;
}

function text(v: unknown, what: string, max: number, required = false): string | null {
  if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
    if (required) throw badRequest(`${what} is required`);
    return null;
  }
  if (typeof v !== 'string') throw badRequest(`${what} must be text`);
  const s = v.trim();
  if (s.length > max) throw badRequest(`${what} is longer than ${max} characters`);
  return s;
}

function id(v: unknown, what: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${what} must be an id`);
  return n;
}

/** "2026-12-09" (end of that day, IST) or a full ISO time → ISO UTC; empty → null. */
export function followUpIso(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw badRequest('Follow-up date must be a date');
  const s = v.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59+05:30`) : new Date(s);
  if (Number.isNaN(d.getTime())) throw badRequest(`"${s}" is not a date`);
  return d.toISOString();
}

const SELECT_ISSUE = `
  SELECT i.*, ca.display_name AS account_name, ca.platform, o.channel_order_id,
         cu.name AS created_by_name, au.name AS assigned_to_name,
         (SELECT COUNT(*) FROM issue_notes n WHERE n.issue_id = i.id AND n.kind = 'note') AS note_count
    FROM issues i
    LEFT JOIN channel_accounts ca ON ca.id = i.channel_account_id
    LEFT JOIN orders o ON o.id = i.order_id
    LEFT JOIN users cu ON cu.id = i.created_by
    LEFT JOIN users au ON au.id = i.assigned_to`;

export const issueRoutes = new Hono<AppEnv>();
issueRoutes.use('*', requirePerm('issues.view'));

issueRoutes.get('/', async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const binds: unknown[] = [];
  const status = q.status ?? 'active';
  const add = (cond: string, ...v: unknown[]) => {
    where.push(cond);
    binds.push(...v);
  };
  if (status === 'active') add(`i.status IN (${ACTIVE_ISSUE_STATUSES.map(() => '?').join(',')})`, ...ACTIVE_ISSUE_STATUSES);
  else if (status !== 'all') add('i.status = ?', oneOf(status, ISSUE_STATUSES, 'status'));
  if (q.due === '1') add('i.follow_up_at IS NOT NULL AND i.follow_up_at <= ?', nowIso());
  if (q.orderId) add('i.order_id = ?', id(q.orderId, 'orderId'));
  if (q.accountId) add('i.channel_account_id = ?', id(q.accountId, 'accountId'));
  if (q.category) add('i.category = ?', oneOf(q.category, ISSUE_CATEGORIES, 'category'));
  if (q.q?.trim()) {
    const like = `%${q.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push("(i.title LIKE ? ESCAPE '\\' OR i.external_case_id LIKE ? ESCAPE '\\' OR o.channel_order_id LIKE ? ESCAPE '\\' OR i.master_sku LIKE ? ESCAPE '\\')");
    binds.push(like, like, like, like);
  }
  const limit = intParam(q.limit, 50, 1, 200);
  const offset = intParam(q.offset, 0, 0);
  const sql = `${SELECT_ISSUE} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY CASE i.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, COALESCE(i.follow_up_at, '9999') , i.id DESC
    LIMIT ? OFFSET ?`;
  const [rows, counts, users] = await c.env.DB.batch([
    c.env.DB.prepare(sql).bind(...binds, limit, offset),
    c.env.DB.prepare(
      `SELECT status, COUNT(*) AS n, COALESCE(SUM(CASE WHEN follow_up_at IS NOT NULL AND follow_up_at <= ? THEN 1 ELSE 0 END), 0) AS due
         FROM issues GROUP BY status ORDER BY status`,
    ).bind(nowIso()),
    c.env.DB.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name, id'),
  ]);
  return c.json({ issues: rows.results, counts: counts.results, users: users.results });
});

issueRoutes.get('/:id', async (c) => {
  const issueId = id(c.req.param('id'), 'id');
  const issue = await c.env.DB.prepare(`${SELECT_ISSUE} WHERE i.id = ?`).bind(issueId).first();
  if (!issue) throw notFound('Issue not found');
  const notes = await c.env.DB.prepare(
    'SELECT n.id, n.kind, n.body, n.created_at, u.name AS user_name FROM issue_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.issue_id = ? ORDER BY n.id',
  )
    .bind(issueId)
    .all();
  const users = await c.env.DB.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name, id').all();
  return c.json({ issue, notes: notes.results, users: users.results });
});

async function checkLinks(c: Context<AppEnv>, b: IssueInput) {
  const orderId = id(b.orderId, 'orderId');
  let accountId = id(b.accountId, 'accountId');
  if (orderId) {
    const o = await c.env.DB.prepare('SELECT channel_account_id FROM orders WHERE id = ?').bind(orderId).first<{ channel_account_id: number }>();
    if (!o) throw badRequest('Order not found');
    accountId ??= o.channel_account_id;
  }
  if (accountId && !(await c.env.DB.prepare('SELECT id FROM channel_accounts WHERE id = ?').bind(accountId).first())) throw badRequest('Channel account not found');
  const assignedTo = id(b.assignedTo, 'assignedTo');
  if (assignedTo && !(await c.env.DB.prepare('SELECT id FROM users WHERE id = ? AND active = 1').bind(assignedTo).first())) throw badRequest('Assigned user not found');
  return { orderId, accountId, assignedTo };
}

issueRoutes.post('/', requirePerm('issues.manage'), async (c) => {
  const b = await readBody<IssueInput>(c);
  const user = c.get('user');
  const title = text(b.title, 'Title', 200, true)!;
  const category = b.category === undefined ? 'other' : oneOf(b.category, ISSUE_CATEGORIES, 'category');
  const priority = b.priority === undefined ? 'normal' : oneOf(b.priority, ISSUE_PRIORITIES, 'priority');
  const { orderId, accountId, assignedTo } = await checkLinks(c, b);
  const now = nowIso();
  const res = await c.env.DB.prepare(
    `INSERT INTO issues (title, category, priority, channel_account_id, order_id, master_sku, external_case_id, follow_up_at, assigned_to, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(title, category, priority, accountId, orderId, text(b.masterSku, 'Master SKU', 100), text(b.externalCaseId, 'Case id', 100), followUpIso(b.followUpAt), assignedTo, user.id, now, now)
    .run();
  const issueId = Number(res.meta.last_row_id);
  const note = text(b.note, 'Note', 5000);
  await c.env.DB.batch([
    ...(note ? [c.env.DB.prepare("INSERT INTO issue_notes (issue_id, user_id, kind, body, created_at) VALUES (?, ?, 'note', ?, ?)").bind(issueId, user.id, note, now)] : []),
    auditStmt(c.env.DB, user.id, 'issue.create', 'issue', issueId, { category, orderId, accountId }),
  ]);
  return c.json({ id: issueId }, 201);
});

const LABEL: Record<string, string> = {
  title: 'Title',
  category: 'Category',
  priority: 'Priority',
  external_case_id: 'Case id',
  follow_up_at: 'Follow-up',
  assigned_to: 'Assigned to',
  master_sku: 'Master SKU',
};

issueRoutes.patch('/:id', requirePerm('issues.manage'), async (c) => {
  const issueId = id(c.req.param('id'), 'id');
  const b = await readBody<IssueInput>(c);
  const user = c.get('user');
  const cur = await c.env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(issueId).first<Record<string, unknown>>();
  if (!cur) throw notFound('Issue not found');

  const next: Record<string, unknown> = {};
  if (b.title !== undefined) next.title = text(b.title, 'Title', 200, true);
  if (b.category !== undefined) next.category = oneOf(b.category, ISSUE_CATEGORIES, 'category');
  if (b.priority !== undefined) next.priority = oneOf(b.priority, ISSUE_PRIORITIES, 'priority');
  if (b.externalCaseId !== undefined) next.external_case_id = text(b.externalCaseId, 'Case id', 100);
  if (b.followUpAt !== undefined) next.follow_up_at = followUpIso(b.followUpAt);
  if (b.masterSku !== undefined) next.master_sku = text(b.masterSku, 'Master SKU', 100);
  if (b.assignedTo !== undefined) next.assigned_to = (await checkLinks(c, { assignedTo: b.assignedTo })).assignedTo;
  let status: Status | undefined;
  if (b.status !== undefined) status = oneOf(b.status, ISSUE_STATUSES, 'status');

  const changed = Object.keys(next).filter((k) => (next[k] ?? null) !== (cur[k] ?? null));
  const statusChanged = status !== undefined && status !== cur.status;
  const note = text(b.note, 'Note', 5000);
  if (!changed.length && !statusChanged && !note) return c.json({ ok: true, changed: [] });

  const now = nowIso();
  const sets = changed.map((k) => `${k} = ?`);
  const vals: unknown[] = changed.map((k) => next[k] ?? null);
  if (statusChanged) {
    sets.push('status = ?', 'resolved_at = ?');
    vals.push(status, status ==='resolved' || status === 'closed' ? now : null);
  }
  sets.push('updated_at = ?');
  vals.push(now);
  const stmts = [c.env.DB.prepare(`UPDATE issues SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, issueId)];
  const add = (kind: string, body: string) => stmts.push(c.env.DB.prepare('INSERT INTO issue_notes (issue_id, user_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?)').bind(issueId, user.id, kind, body, now));
  if (statusChanged) add('status', `${cur.status} → ${status}`);
  if (changed.length) add('change', changed.map((k) => LABEL[k] ?? k).join(', ') + ' changed');
  if (note) add('note', note);
  stmts.push(auditStmt(c.env.DB, user.id, 'issue.update', 'issue', issueId, { changed, status: statusChanged ? status : undefined }));
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, changed: statusChanged ? [...changed, 'status'] : changed });
});

issueRoutes.post('/:id/notes', requirePerm('issues.manage'), async (c) => {
  const issueId = id(c.req.param('id'), 'id');
  const b = await readBody<{ body?: unknown }>(c);
  const body = text(b.body, 'Note', 5000, true)!;
  if (!(await c.env.DB.prepare('SELECT id FROM issues WHERE id = ?').bind(issueId).first())) throw notFound('Issue not found');
  const user = c.get('user');
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO issue_notes (issue_id, user_id, kind, body, created_at) VALUES (?, ?, 'note', ?, ?)").bind(issueId, user.id, body, now),
    c.env.DB.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').bind(now, issueId),
  ]);
  return c.json({ ok: true }, 201);
});

/** Banner count for the alerts bar: active issues whose follow-up time has passed. */
export async function dueIssueCount(db: D1Database): Promise<number> {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM issues WHERE status IN (${ACTIVE_ISSUE_STATUSES.map(() => '?').join(',')}) AND follow_up_at IS NOT NULL AND follow_up_at <= ?`)
    .bind(...ACTIVE_ISSUE_STATUSES, nowIso())
    .first<{ n: number }>();
  return r?.n ?? 0;
}
