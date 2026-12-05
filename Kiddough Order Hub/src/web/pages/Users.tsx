import { useState } from 'react';
import { api, fmtDateTime } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Spinner } from '../components/ui';

interface U {
  id: number;
  name: string;
  role: string;
  active: number;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
}
const ROLE_HELP: Record<string, string> = {
  admin: 'Everything: integrations, credentials, settings, dry run, kill switch, users',
  manager: 'Orders (approve, release holds), shipping, returns, inward, purchase, B2B, reports',
  packer: 'Pick, pack, handover, return receiving, putaway; read-only orders',
  accounts: 'Invoices, GST exports, reconciliation, disputes; read-only orders',
};

export function UsersPage() {
  const { user: me } = useAuth();
  const { data, error, loading, reload } = useApi<{ users: U[]; roles: string[] }>('/api/users');
  const [edit, setEdit] = useState<Partial<U> & { pin?: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!edit) return;
    setBusy(true);
    setMsg(null);
    try {
      if (edit.id) {
        const body: Record<string, unknown> = { name: edit.name, role: edit.role };
        if (edit.pin) body.pin = edit.pin;
        await api(`/api/users/${edit.id}`, { method: 'PATCH', body });
      } else {
        await api('/api/users', { body: { name: edit.name, role: edit.role, pin: edit.pin } });
      }
      setEdit(null);
      await reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function quick(u: U, body: Record<string, unknown>) {
    try {
      await api(`/api/users/${u.id}`, { method: 'PATCH', body });
      await reload();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  const locked = (u: U) => !!u.locked_until && Date.parse(u.locked_until) > Date.now();
  return (
    <div className="space-y-4">
      <PageHeader title="Users & roles" subtitle="Staff log in with name + 4–6 digit PIN. 5 wrong PINs lock the user for 15 minutes." actions={<Button onClick={() => setEdit({ role: 'packer', name: '', pin: '' })}>Add user</Button>} />
      <Card>
        <ul className="divide-y">
          {data?.users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div>
                <div className="font-medium">
                  {u.name} {u.id === me?.id && <span className="text-xs text-slate-400">(you)</span>}
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  <Badge color={u.role === 'admin' ? 'purple' : 'slate'}>{u.role}</Badge>
                  {!u.active && <Badge color="red">deactivated</Badge>}
                  {locked(u) && <Badge color="amber">locked until {fmtDateTime(u.locked_until)}</Badge>}
                </div>
              </div>
              <div className="flex gap-2">
                {locked(u) && <Button size="sm" variant="secondary" onClick={() => void quick(u, { unlock: true })}>Unlock</Button>}
                <Button size="sm" variant="secondary" onClick={() => setEdit({ ...u, pin: '' })}>Edit / reset PIN</Button>
                {u.id !== me?.id && (
                  <Button size="sm" variant={u.active ? 'ghost' : 'secondary'} onClick={() => void quick(u, { active: !u.active })}>{u.active ? 'Deactivate' : 'Reactivate'}</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Roles">
        <ul className="space-y-1 text-sm">
          {Object.entries(ROLE_HELP).map(([r, h]) => (
            <li key={r}><b className="capitalize">{r}</b>: {h}</li>
          ))}
        </ul>
      </Card>
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? `Edit ${edit.name}` : 'Add user'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>
            <Button busy={busy} onClick={() => void save()}>Save</Button>
          </>
        }
      >
        {edit && (
          <div className="space-y-3">
            {msg && <Alert>{msg}</Alert>}
            <Field label="Name" required>
              <Input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Role" help={ROLE_HELP[edit.role ?? '']}>
              <Select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>
                {data?.roles.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </Select>
            </Field>
            <Field label={edit.id ? 'New PIN (leave blank to keep)' : 'PIN (4–6 digits)'} required={!edit.id} help={edit.id ? 'Resetting the PIN logs the user out everywhere.' : undefined}>
              <Input inputMode="numeric" maxLength={6} value={edit.pin ?? ''} onChange={(e) => setEdit({ ...edit, pin: e.target.value.replace(/\D/g, '') })} autoComplete="off" />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
