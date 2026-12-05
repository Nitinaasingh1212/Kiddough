import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Button, Field, Input } from '../components/ui';

// DEV ONLY: remember the local admin's name + PIN in localStorage for one-click login while testing.
// import.meta.env.DEV is false in `npm run build`, so production never stores a PIN.
const DEV_KEY = 'oh:devLogin';
type DevLogin = { name: string; pin: string };
// The local admin created for testing (see README). Seeded into localStorage on first dev visit.
const DEV_DEFAULT: DevLogin = { name: 'Admin', pin: '1234' };
function readDevLogin(): DevLogin | null {
  if (!import.meta.env.DEV) return null;
  if (localStorage.getItem(DEV_KEY) === null) localStorage.setItem(DEV_KEY, JSON.stringify(DEV_DEFAULT));
  try {
    const v = JSON.parse(localStorage.getItem(DEV_KEY) ?? 'null');
    return v && typeof v.name === 'string' && typeof v.pin === 'string' ? v : null;
  } catch {
    return null;
  }
}

export function LoginPage() {
  const { refresh } = useAuth();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [name, setName] = useState(() => localStorage.getItem('oh:lastName') ?? '');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devLogin, setDevLogin] = useState<DevLogin | null>(readDevLogin);

  useEffect(() => {
    api<{ needsSetup: boolean }>('/api/auth/setup-status').then((r) => setNeedsSetup(r.needsSetup), () => setNeedsSetup(false));
  }, []);

  async function devQuickLogin(d: DevLogin) {
    setError(null);
    setBusy(true);
    try {
      await api('/api/auth/login', { body: d });
      await refresh();
    } catch (err) {
      setError(`Saved dev login failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  function forgetDevLogin() {
    localStorage.removeItem(DEV_KEY);
    setDevLogin(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsSetup && pin !== pin2) return setError('The two PINs do not match');
    setBusy(true);
    try {
      if (needsSetup) await api('/api/auth/setup', { body: { setupToken, name, pin } });
      else await api('/api/auth/login', { body: { name, pin } });
      localStorage.setItem('oh:lastName', name.trim());
      if (import.meta.env.DEV) localStorage.setItem(DEV_KEY, JSON.stringify({ name: name.trim(), pin }));
      await refresh();
    } catch (err) {
      setError((err as Error).message);
      setPin('');
    } finally {
      setBusy(false);
    }
  }

  const pinProps = { inputMode: 'numeric' as const, pattern: '\\d{4,6}', maxLength: 6, autoComplete: 'off', type: 'password' };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-brand-50 to-slate-50 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <div className="text-lg font-bold text-brand-700">KidDough Order Hub</div>
          <p className="text-sm text-slate-500">{needsSetup ? 'First-time setup: create the admin account' : 'Log in with your name and PIN'}</p>
        </div>
        {error && <Alert>{error}</Alert>}
        {devLogin && !needsSetup && (
          <div className="space-y-2 rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3">
            <div className="text-xs font-medium text-amber-900">Dev mode: saved local login</div>
            <Button type="button" variant="secondary" className="w-full" busy={busy} onClick={() => devQuickLogin(devLogin)}>
              Log in as {devLogin.name}
            </Button>
            <button type="button" onClick={forgetDevLogin} className="text-xs text-amber-800 underline">
              Forget saved login
            </button>
          </div>
        )}
        {needsSetup && (
          <Field label="Setup token" help="The SETUP_TOKEN secret configured on the server." required>
            <Input value={setupToken} onChange={(e) => setSetupToken(e.target.value)} required autoComplete="off" />
          </Field>
        )}
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus={!name} autoComplete="username" autoCapitalize="words" />
        </Field>
        <Field label={needsSetup ? 'New PIN (4–6 digits)' : 'PIN'} required>
          <Input {...pinProps} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} required autoFocus={!!name} className="text-center text-xl tracking-[0.5em]" />
        </Field>
        {needsSetup && (
          <Field label="Repeat PIN" required>
            <Input {...pinProps} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} required className="text-center text-xl tracking-[0.5em]" />
          </Field>
        )}
        <Button type="submit" size="lg" className="w-full" busy={busy} disabled={needsSetup === null}>
          {needsSetup ? 'Create admin and log in' : 'Log in'}
        </Button>
      </form>
    </div>
  );
}
