import { useEffect, useState } from 'react';
import { api, rupeesToPaise } from '../api';
import { useApi } from '../hooks';
import { Alert, Button, Card, Field, Input, Modal, PageHeader, Spinner, Textarea, Toggle } from '../components/ui';
import type { SettingDef } from '../../shared/settings';

type Values = Record<string, unknown>;

function toForm(def: SettingDef, v: unknown): unknown {
  if (def.type === 'money') return typeof v === 'number' ? (v / 100).toFixed(2) : '';
  if (def.type === 'list') return Array.isArray(v) ? v.join('\n') : '';
  if (def.type === 'number') return v === null || v === undefined ? '' : String(v);
  return v;
}

export function SettingsPage() {
  const { data, error, loading, reload } = useApi<{ schema: SettingDef[]; values: Values }>('/api/settings');
  const [form, setForm] = useState<Values>({});
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [killConfirm, setKillConfirm] = useState<boolean | null>(null);

  useEffect(() => {
    if (data) setForm(Object.fromEntries(data.schema.map((d) => [d.key, toForm(d, data.values[d.key])])));
  }, [data]);

  async function save(only?: Values) {
    if (!data) return;
    setBusy(true);
    setMsg(null);
    try {
      const body: Values = {};
      for (const d of data.schema) {
        if (only && !(d.key in only)) continue;
        const v = only ? only[d.key] : form[d.key];
        if (d.type === 'money') {
          const p = rupeesToPaise(String(v ?? ''));
          if (p === null || Number.isNaN(p)) throw new Error(`${d.label}: enter a rupee amount`);
          body[d.key] = p;
        } else body[d.key] = v;
      }
      const r = await api<{ changed: string[] }>('/api/settings', { method: 'PUT', body });
      setMsg({ kind: 'success', text: r.changed.length ? `Saved ${r.changed.length} change(s)` : 'No changes' });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
      setKillConfirm(null);
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;
  const groups = [...new Set(data.schema.map((s) => s.group))];
  const kill = !!data.values['safety.kill_switch'];

  return (
    <div className="space-y-4">
      <PageHeader title="Settings" subtitle="Tax and legal values must be confirmed by the accountant before go-live." actions={<Button busy={busy} onClick={() => void save()}>Save all</Button>} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Card title="Safety">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <b>Global kill switch</b> is <b className={kill ? 'text-red-600' : 'text-emerald-700'}>{kill ? 'ON' : 'off'}</b>. When on, every outbound write and auto-approval is paused.
          </div>
          <Button variant={kill ? 'secondary' : 'danger'} onClick={() => setKillConfirm(!kill)}>{kill ? 'Turn kill switch off' : 'Turn kill switch ON'}</Button>
        </div>
      </Card>
      {groups
        .filter((g) => g !== 'Safety')
        .map((g) => (
          <Card key={g} title={g}>
            <div className="grid gap-3 sm:grid-cols-2">
              {data.schema
                .filter((s) => s.group === g)
                .map((s) =>
                  s.type === 'boolean' ? (
                    <div key={s.key} className="sm:col-span-2">
                      <Toggle checked={!!form[s.key]} onChange={(v) => setForm({ ...form, [s.key]: v })} label={s.label} />
                      {s.help && <p className="ml-13 text-xs text-slate-500">{s.help}</p>}
                    </div>
                  ) : (
                    <Field key={s.key} label={s.label} help={s.help}>
                      {s.type === 'textarea' || s.type === 'list' ? (
                        <Textarea rows={3} value={String(form[s.key] ?? '')} onChange={(e) => setForm({ ...form, [s.key]: e.target.value })} />
                      ) : (
                        <Input
                          type={s.type === 'time' ? 'time' : 'text'}
                          inputMode={s.type === 'number' || s.type === 'money' ? 'decimal' : undefined}
                          value={String(form[s.key] ?? '')}
                          onChange={(e) => setForm({ ...form, [s.key]: e.target.value })}
                        />
                      )}
                    </Field>
                  ),
                )}
            </div>
          </Card>
        ))}
      <Modal
        open={killConfirm !== null}
        onClose={() => setKillConfirm(null)}
        title={killConfirm ? 'Turn the kill switch ON?' : 'Turn the kill switch off?'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setKillConfirm(null)}>Cancel</Button>
            <Button variant={killConfirm ? 'danger' : 'primary'} busy={busy} onClick={() => void save({ 'safety.kill_switch': killConfirm })}>Confirm</Button>
          </>
        }
      >
        <p className="text-sm">{killConfirm ? 'All outbound writes (approvals, labels, cancels, stock pushes) and auto-approval stop immediately. Syncing (read-only) continues.' : 'Outbound writes resume for accounts that are not in dry run.'}</p>
      </Modal>
    </div>
  );
}
