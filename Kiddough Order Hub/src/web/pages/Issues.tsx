// Issues / Tickets (NEXT_STEPS Decision 10, Amazon track A1). The marketplaces have no API for seller-support
// cases, so the team raises the case on the panel and tracks it here (case id, status, follow-up, notes).
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../components/ui';
import { PlatformBadge } from './Orders';

export interface Issue {
  id: number;
  title: string;
  category: string;
  status: string;
  priority: string;
  channel_account_id: number | null;
  order_id: number | null;
  master_sku: string | null;
  external_case_id: string | null;
  follow_up_at: string | null;
  assigned_to: number | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  account_name: string | null;
  platform: string | null;
  channel_order_id: string | null;
  created_by_name: string | null;
  assigned_to_name: string | null;
  note_count: number;
}
interface User { id: number; name: string }
interface Note { id: number; kind: string; body: string; created_at: string; user_name: string | null }

export const CATEGORY_LABEL: Record<string, string> = {
  order: 'Order', shipment: 'Shipment', return: 'Return', payment: 'Payment / settlement', listing: 'Listing / product', inventory: 'Inventory / FBA', account: 'Account health', other: 'Other',
};
export const ISSUE_STATUS_LABEL: Record<string, string> = {
  open: 'Open', waiting_channel: 'Waiting on marketplace', waiting_us: 'Waiting on us', resolved: 'Resolved', closed: 'Closed',
};
const STATUS_COLOR: Record<string, 'red' | 'amber' | 'blue' | 'green' | 'slate'> = { open: 'red', waiting_channel: 'amber', waiting_us: 'blue', resolved: 'green', closed: 'slate' };
const PRIORITY_COLOR: Record<string, 'red' | 'slate' | 'blue'> = { high: 'red', normal: 'slate', low: 'blue' };

/** Seller-panel pages for support cases (no API exists to open or read them). */
export function caseLinks(platform: string | null, caseId: string | null): { open?: string; newCase?: string } {
  if (platform === 'amazon') {
    return {
      open: caseId ? `https://sellercentral.amazon.in/cu/case-dashboard/view-case?caseID=${encodeURIComponent(caseId)}` : 'https://sellercentral.amazon.in/cu/case-dashboard',
      newCase: 'https://sellercentral.amazon.in/cu/contact-us',
    };
  }
  if (platform === 'flipkart') return { open: 'https://seller.flipkart.com/', newCase: 'https://seller.flipkart.com/' };
  return {};
}

function isDue(i: Pick<Issue, 'follow_up_at' | 'status'>) {
  return !!i.follow_up_at && ['open', 'waiting_channel', 'waiting_us'].includes(i.status) && i.follow_up_at <= new Date().toISOString();
}

export function IssueStatusBadge({ status }: { status: string }) {
  return <Badge color={STATUS_COLOR[status] ?? 'slate'}>{ISSUE_STATUS_LABEL[status] ?? status}</Badge>;
}

// ───────────────────────── list ─────────────────────────

export function IssuesPage() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? 'active';
  const due = sp.get('due') === '1';
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const qs = new URLSearchParams({ status });
  if (due) qs.set('due', '1');
  if (sp.get('q')) qs.set('q', sp.get('q')!);
  if (sp.get('category')) qs.set('category', sp.get('category')!);
  const { data, error, loading, reload } = useApi<{ issues: Issue[]; counts: { status: string; n: number; due: number }[]; users: User[] }>(`/api/issues?${qs}`);
  const count = (s: string) => data?.counts.find((c) => c.status === s)?.n ?? 0;
  const active = count('open') + count('waiting_channel') + count('waiting_us');
  const set = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Issues"
        subtitle="Seller-support cases and problems to follow up: raise the case on the panel, track it here."
        actions={can('issues.manage') && <Button onClick={() => setCreating(true)}>New issue</Button>}
      />
      <div className="flex flex-wrap gap-2 text-sm">
        {[
          ['active', `Active (${active})`],
          ['open', `Open (${count('open')})`],
          ['waiting_channel', `Waiting on marketplace (${count('waiting_channel')})`],
          ['waiting_us', `Waiting on us (${count('waiting_us')})`],
          ['resolved', `Resolved (${count('resolved')})`],
          ['all', 'All'],
        ].map(([v, label]) => (
          <Button key={v} size="sm" variant={status === v && !due ? 'primary' : 'secondary'} onClick={() => setSp(new URLSearchParams(v === 'active' ? {} : { status: v }))}>{label}</Button>
        ))}
        <Button size="sm" variant={due ? 'primary' : 'secondary'} onClick={() => setSp(new URLSearchParams(due ? {} : { due: '1' }))}>Follow-up due</Button>
      </div>
      <Card>
        <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), set('q', q.trim() || null))}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, case id, order id, SKU" className="max-w-sm" />
          <Select value={sp.get('category') ?? ''} onChange={(e) => set('category', e.target.value || null)} className="max-w-[14rem]">
            <option value="">All categories</option>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Button type="submit" variant="secondary">Search</Button>
        </form>
        {error && <Alert>{error}</Alert>}
        {loading && !data ? (
          <Spinner />
        ) : !data?.issues.length ? (
          <p className="text-sm text-slate-500">No issues here.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">Issue</th>
                  <th className="px-2 py-2">Channel / order</th>
                  <th className="px-2 py-2">Case id</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Follow-up</th>
                  <th className="px-2 py-2">Owner</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {data.issues.map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2">
                      <Link to={`/issues/${i.id}`} className="font-medium text-brand-800 hover:underline">{i.title}</Link>
                      <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                        #{i.id} · {CATEGORY_LABEL[i.category] ?? i.category}
                        {i.priority !== 'normal' && <Badge color={PRIORITY_COLOR[i.priority]}>{i.priority}</Badge>}
                        {i.note_count > 0 && <span>· {i.note_count} note(s)</span>}
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      {i.platform && <PlatformBadge platform={i.platform} />}
                      {i.order_id && <div><Link to={`/orders/${i.order_id}`} className="font-mono text-xs text-brand-700 hover:underline">{i.channel_order_id}</Link></div>}
                      {i.master_sku && <div className="font-mono text-xs">{i.master_sku}</div>}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs">{i.external_case_id ?? <span className="text-slate-400">—</span>}</td>
                    <td className="px-2 py-2"><IssueStatusBadge status={i.status} /></td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs">{i.follow_up_at ? <span className={isDue(i) ? 'font-medium text-red-700' : ''}>{fmtDateTime(i.follow_up_at)}</span> : '—'}</td>
                    <td className="px-2 py-2 text-xs">{i.assigned_to_name ?? <span className="text-slate-400">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <NewIssueModal open={creating} onClose={() => setCreating(false)} users={data?.users ?? []} onCreated={() => (setCreating(false), void reload())} />
    </div>
  );
}

// ───────────────────────── new issue ─────────────────────────

export function NewIssueModal({ open, onClose, onCreated, users, order }: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
  users: User[];
  order?: { id: number; channel_order_id: string; platform: string };
}) {
  const [f, setF] = useState({ title: '', category: order ? 'order' : 'other', priority: 'normal', externalCaseId: '', followUpAt: '', assignedTo: '', masterSku: '', note: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const links = caseLinks(order?.platform ?? null, null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ id: number }>('/api/issues', {
        body: { ...f, orderId: order?.id, assignedTo: f.assignedTo || undefined, followUpAt: f.followUpAt || undefined },
      });
      setF({ ...f, title: '', externalCaseId: '', note: '' });
      onCreated(r.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={order ? `New issue for ${order.channel_order_id}` : 'New issue'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={() => void save()} disabled={!f.title.trim()}>Save issue</Button></>}
    >
      <div className="space-y-3">
        {err && <Alert>{err}</Alert>}
        <Field label="What is the problem?" required><Input value={f.title} onChange={up('title')} maxLength={200} placeholder="e.g. Buyer received damaged item, refund pending" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category"><Select value={f.category} onChange={up('category')}>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Priority"><Select value={f.priority} onChange={up('priority')}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></Select></Field>
          <Field label="Marketplace case id" help={links.newCase && <a className="text-brand-700 hover:underline" href={links.newCase} target="_blank" rel="noreferrer">Raise a case on the seller panel ↗</a>}><Input value={f.externalCaseId} onChange={up('externalCaseId')} maxLength={100} placeholder="from the case confirmation" /></Field>
          <Field label="Follow up on"><Input type="date" value={f.followUpAt} onChange={up('followUpAt')} /></Field>
          <Field label="Owner"><Select value={f.assignedTo} onChange={up('assignedTo')}><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
          {!order && <Field label="Master SKU (optional)"><Input value={f.masterSku} onChange={up('masterSku')} maxLength={100} /></Field>}
        </div>
        <Field label="Notes"><Textarea value={f.note} onChange={up('note')} rows={3} placeholder="What happened, what was sent to the marketplace" /></Field>
      </div>
    </Modal>
  );
}

// ───────────────────────── detail ─────────────────────────

export function IssueDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const nav = useNavigate();
  const { data, error, loading, reload } = useApi<{ issue: Issue; notes: Note[]; users: User[] }>(`/api/issues/${id}`);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const i = data.issue;
  const links = caseLinks(i.platform, i.external_case_id);
  const edit = can('issues.manage');

  async function patch(body: Record<string, unknown>, what: string) {
    setBusy(what);
    setErr(null);
    setMsg(null);
    try {
      await api(`/api/issues/${i.id}`, { method: 'PATCH', body });
      setMsg('Saved');
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function addNote() {
    setBusy('note');
    setErr(null);
    try {
      await api(`/api/issues/${i.id}/notes`, { body: { body: note } });
      setNote('');
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => nav(-1)} className="text-sm text-brand-700 hover:underline">← Back</button>
      <PageHeader
        title={i.title}
        subtitle={<span className="flex flex-wrap items-center gap-2">#{i.id} · {CATEGORY_LABEL[i.category] ?? i.category} · raised by {i.created_by_name ?? 'system'} on {fmtDateTime(i.created_at)}</span>}
        actions={<><IssueStatusBadge status={i.status} />{links.open && <a href={links.open} target="_blank" rel="noreferrer" className="text-sm text-brand-700 hover:underline">{i.external_case_id ? 'Open case on seller panel ↗' : 'Case log ↗'}</a>}</>}
      />
      {msg && <Alert kind="success">{msg}</Alert>}
      {err && <Alert>{err}</Alert>}
      {isDue(i) && <Alert kind="warn">Follow-up was due on {fmtDateTime(i.follow_up_at)}. Check the case on the seller panel and add a note or a new follow-up date.</Alert>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Details" className="lg:col-span-1">
          <div className="space-y-3 text-sm">
            <Field label="Status">
              <Select value={i.status} disabled={!edit || !!busy} onChange={(e) => void patch({ status: e.target.value }, 'status')}>
                {Object.entries(ISSUE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={i.priority} disabled={!edit || !!busy} onChange={(e) => void patch({ priority: e.target.value }, 'priority')}>
                <option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
              </Select>
            </Field>
            <Field label="Owner">
              <Select value={i.assigned_to ?? ''} disabled={!edit || !!busy} onChange={(e) => void patch({ assignedTo: e.target.value || null }, 'owner')}>
                <option value="">—</option>
                {data.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
            <EditableText label="Marketplace case id" value={i.external_case_id} disabled={!edit} onSave={(v) => patch({ externalCaseId: v }, 'case')} />
            <EditableText label="Follow up on" type="date" value={i.follow_up_at ? new Date(new Date(i.follow_up_at).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : null} disabled={!edit} onSave={(v) => patch({ followUpAt: v }, 'follow')} />
            <div>
              <div className="text-xs font-medium text-slate-500">Linked to</div>
              <div className="mt-1 space-y-1">
                {i.platform && <div><PlatformBadge platform={i.platform} /> {i.account_name}</div>}
                {i.order_id && <div>Order <Link to={`/orders/${i.order_id}`} className="font-mono text-brand-700 hover:underline">{i.channel_order_id}</Link></div>}
                {i.master_sku && <div>SKU <Link to={`/catalog/sku?sku=${encodeURIComponent(i.master_sku)}`} className="font-mono text-brand-700 hover:underline">{i.master_sku}</Link></div>}
                {!i.platform && !i.order_id && !i.master_sku && <span className="text-slate-400">nothing</span>}
              </div>
            </div>
            {i.resolved_at && <div className="text-xs text-slate-500">Resolved {fmtDateTime(i.resolved_at)}</div>}
          </div>
        </Card>
        <Card title="Timeline" className="lg:col-span-2">
          <ul className="space-y-3 text-sm">
            {data.notes.length === 0 && <li className="text-slate-500">No notes yet.</li>}
            {data.notes.map((n) => (
              <li key={n.id} className={n.kind === 'note' ? '' : 'text-slate-500'}>
                <div className="text-xs text-slate-400">{fmtDateTime(n.created_at)} · {n.user_name ?? 'system'}</div>
                <div className="whitespace-pre-wrap">{n.kind === 'status' ? `Status: ${n.body.split(' → ').map((s) => ISSUE_STATUS_LABEL[s] ?? s).join(' → ')}` : n.body}</div>
              </li>
            ))}
          </ul>
          {edit && (
            <div className="mt-4 space-y-2">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Add a note: reply from the marketplace, what was done, next step" />
              <div className="text-right"><Button busy={busy === 'note'} disabled={!note.trim()} onClick={() => void addNote()}>Add note</Button></div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function EditableText({ label, value, onSave, disabled, type = 'text' }: { label: string; value: string | null; onSave: (v: string | null) => Promise<void>; disabled?: boolean; type?: string }) {
  const [v, setV] = useState(value ?? '');
  const [prev, setPrev] = useState(value);
  if (prev !== value) (setPrev(value), setV(value ?? ''));
  const dirty = (v.trim() || null) !== (value ?? null);
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input type={type} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} maxLength={100} />
        {dirty && <Button size="sm" variant="secondary" onClick={() => void onSave(v.trim() || null)}>Save</Button>}
      </div>
    </Field>
  );
}

// ───────────────────────── on the order page ─────────────────────────

export function OrderIssuesCard({ order }: { order: { id: number; channel_order_id: string; platform: string } }) {
  const { can } = useAuth();
  const { data, reload } = useApi<{ issues: Issue[]; users: User[] }>(can('issues.view') ? `/api/issues?status=all&orderId=${order.id}` : null);
  const [creating, setCreating] = useState(false);
  if (!can('issues.view')) return null;
  return (
    <Card title="Issues" actions={can('issues.manage') && <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>Raise issue</Button>}>
      {!data?.issues.length ? (
        <p className="text-sm text-slate-500">No issues for this order.</p>
      ) : (
        <ul className="divide-y text-sm">
          {data.issues.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link to={`/issues/${i.id}`} className="font-medium text-brand-800 hover:underline">{i.title}</Link>
              <span className="flex items-center gap-2 text-xs">{i.external_case_id && <code>{i.external_case_id}</code>}<IssueStatusBadge status={i.status} /></span>
            </li>
          ))}
        </ul>
      )}
      <NewIssueModal open={creating} order={order} users={data?.users ?? []} onClose={() => setCreating(false)} onCreated={() => (setCreating(false), void reload())} />
    </Card>
  );
}
