// Approval desk UI (SPEC 6.7): pre-check summary → confirm → per-order results; hold / release / undo on one order.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Badge, Button, Card, Field, Input, Modal, Spinner } from '../components/ui';

interface CheckResult {
  orderId: number;
  channelOrderId: string;
  accountName: string | null;
  fulfillment: string | null;
  outcome: 'approve' | 'hold' | 'skip';
  reasons: string[];
  warnings: string[];
  nextStep: string;
  applied?: boolean;
}

const OUTCOME: Record<CheckResult['outcome'], { label: string; color: 'green' | 'amber' | 'slate' }> = {
  approve: { label: 'Will be approved', color: 'green' },
  hold: { label: 'Goes on hold', color: 'amber' },
  skip: { label: 'Left as is', color: 'slate' },
};

export function ApproveModal({ orderIds, onClose, onDone }: { orderIds: number[]; onClose: () => void; onDone: (text: string) => void }) {
  const [check, setCheck] = useState<{ results: CheckResult[]; summary: Record<string, number> } | null>(null);
  const [done, setDone] = useState<{ approved: number; held: number; skipped: number; results: CheckResult[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<{ results: CheckResult[]; summary: Record<string, number> }>('/api/orders/approve/precheck', { body: { orderIds } })
      .then((r) => live && setCheck(r))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [orderIds]);

  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ approved: number; held: number; skipped: number; results: CheckResult[] }>('/api/orders/approve', { body: { orderIds } });
      setDone(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const rows = done?.results ?? check?.results ?? [];
  const s = check?.summary;
  return (
    <Modal
      open
      wide
      title={done ? 'Approval done' : `Approve ${orderIds.length} order(s)`}
      onClose={done ? () => onDone(`${done.approved} approved, ${done.held} on hold, ${done.skipped} left as is.`) : onClose}
      footer={
        done ? (
          <Button onClick={() => onDone(`${done.approved} approved, ${done.held} on hold, ${done.skipped} left as is.`)}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button busy={busy} disabled={!s || s.approve + s.hold === 0} onClick={() => void confirm()}>
              {s ? `Approve ${s.approve}${s.hold ? `, hold ${s.hold}` : ''}` : 'Approve'}
            </Button>
          </>
        )
      }
    >
      {err && <Alert>{err}</Alert>}
      {!check && !err && <Spinner label="Checking orders…" />}
      {check && (
        <div className="space-y-3 text-sm">
          {done ? (
            <Alert kind="success">{done.approved} approved, {done.held} put on hold, {done.skipped} left as is.</Alert>
          ) : (
            <p>
              <b>{s!.approve}</b> will be approved, <b>{s!.hold}</b> go on hold (with the reason), <b>{s!.skip}</b> are left as they are.
            </p>
          )}
          <Alert kind="info">
            This approves the orders <b>in Order Hub</b> (they move to In progress). Nothing is sent to Amazon or Flipkart yet: the channel step
            (Easy Ship pickup + label, courier AWB) is shown per order and comes in the next step, starting in dry run.
          </Alert>
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-left uppercase text-slate-500">
                <tr><th className="px-2 py-1.5">Order</th><th className="px-2 py-1.5">Result</th><th className="px-2 py-1.5">Why / next step</th></tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.orderId} className="align-top">
                    <td className="px-2 py-1.5"><Link to={`/orders/${r.orderId}`} className="font-mono text-brand-700 hover:underline">{r.channelOrderId}</Link></td>
                    <td className="px-2 py-1.5">
                      <Badge color={OUTCOME[r.outcome].color}>{done ? (r.outcome === 'approve' ? 'Approved' : r.outcome === 'hold' ? 'On hold' : 'Left as is') : OUTCOME[r.outcome].label}</Badge>
                    </td>
                    <td className="px-2 py-1.5">
                      {r.reasons.map((x) => <div key={x} className={r.outcome === 'hold' ? 'text-amber-700' : 'text-slate-500'}>{x}</div>)}
                      {r.warnings.map((x) => <div key={x} className="text-red-600">⚠ {x}</div>)}
                      {r.outcome === 'approve' && <div className="text-slate-500">Next: {r.nextStep}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Approve / hold / release / undo on the order page. */
export function OrderApprovalCard({ order, onChanged }: { order: { id: number; status: string; fulfillment_type: string | null; hold_reasons: string[]; approved_at?: string | null }; onChanged: () => void }) {
  const { can } = useAuth();
  const [approving, setApproving] = useState(false);
  const [mode, setMode] = useState<'hold' | 'release' | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (order.fulfillment_type === 'AMAZON_FBA') return null;
  const st = order.status;
  if (!['NEW', 'ON_HOLD', 'APPROVED'].includes(st)) return null;

  async function act(action: 'hold' | 'release' | 'unapprove', n = '') {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/orders/${order.id}/${action}`, { body: { note: n } });
      setMode(null);
      setNote('');
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Approval">
      {err && <Alert>{err}</Alert>}
      {st === 'ON_HOLD' && (
        <div className="mb-2 space-y-1 text-sm">
          <div className="font-medium text-amber-700">On hold because:</div>
          <ul className="list-inside list-disc text-amber-800">{order.hold_reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      {st === 'APPROVED' && <p className="mb-2 text-sm text-slate-600">Approved in Order Hub. The channel step (pickup / label / AWB) is not sent yet.</p>}
      <div className="flex flex-wrap gap-2">
        {st === 'NEW' && can('orders.approve') && <Button size="sm" onClick={() => setApproving(true)}>Approve</Button>}
        {['NEW', 'APPROVED'].includes(st) && can('orders.hold') && <Button size="sm" variant="secondary" onClick={() => setMode('hold')}>Put on hold</Button>}
        {st === 'ON_HOLD' && can('orders.hold') && <Button size="sm" onClick={() => setMode('release')}>Release hold</Button>}
        {st === 'APPROVED' && can('orders.approve') && <Button size="sm" variant="secondary" busy={busy} onClick={() => void act('unapprove')}>Undo approval</Button>}
      </div>
      {mode && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => (e.preventDefault(), void act(mode, note))}>
          <Field label={mode === 'hold' ? 'Reason for the hold' : 'Note: why is it OK now?'} required>
            <Input value={note} onChange={(e) => setNote(e.target.value)} className="w-72" autoFocus />
          </Field>
          <Button type="submit" size="sm" busy={busy} disabled={!note.trim()}>{mode === 'hold' ? 'Hold' : 'Release'}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
        </form>
      )}
      {approving && <ApproveModal orderIds={[order.id]} onClose={() => setApproving(false)} onDone={() => (setApproving(false), onChanged())} />}
    </Card>
  );
}
