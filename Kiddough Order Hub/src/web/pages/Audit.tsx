import { useState } from 'react';
import { fmtDateTime } from '../api';
import { useApi } from '../hooks';
import { Alert, Button, Card, Input, PageHeader, Spinner } from '../components/ui';

interface Row {
  id: number;
  user_name: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  details_json: string | null;
  created_at: string;
}

export function AuditPage() {
  const [action, setAction] = useState('');
  const [before, setBefore] = useState<number | null>(null);
  const qs = new URLSearchParams({ limit: '100' });
  if (action) qs.set('action', action);
  if (before) qs.set('before', String(before));
  const { data, error, loading } = useApi<{ rows: Row[] }>(`/api/audit?${qs}`);
  return (
    <div className="space-y-4">
      <PageHeader title="Audit log" subtitle="Every user and system action, newest first" />
      <Card>
        <div className="mb-3 flex gap-2">
          <Input value={action} onChange={(e) => (setAction(e.target.value), setBefore(null))} placeholder="Filter by action prefix, e.g. integration. or sku." className="max-w-sm" />
        </div>
        {error && <Alert>{error}</Alert>}
        {loading && !data ? (
          <Spinner />
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">When (IST)</th>
                  <th className="px-2 py-2">Who</th>
                  <th className="px-2 py-2">Action</th>
                  <th className="px-2 py-2">Entity</th>
                  <th className="px-2 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {data?.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-1.5 text-xs">{fmtDateTime(r.created_at)}</td>
                    <td className="px-2 py-1.5">{r.user_name ?? <span className="text-slate-400">system</span>}</td>
                    <td className="px-2 py-1.5 font-mono text-xs">{r.action}</td>
                    <td className="px-2 py-1.5 text-xs">{r.entity}{r.entity_id ? ` #${r.entity_id}` : ''}</td>
                    <td className="max-w-md truncate px-2 py-1.5 font-mono text-xs text-slate-500" title={r.details_json ?? ''}>{r.details_json}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.rows.length === 100 && (
          <div className="mt-3 text-right">
            <Button size="sm" variant="secondary" onClick={() => setBefore(data.rows[data.rows.length - 1].id)}>Older →</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
