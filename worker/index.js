/*
  KidDough reorder desk: the Cloudflare Worker.

  Serves the website (the files in public/) only to people who are signed in, plus:
    GET  /login       the sign-in page          POST /login   checks the name and password
    GET  /logout      signs out
    GET  /api/sheet   reads the Google Sheet through the Apps Script web app
    POST /api/write   sends an approved change to the sheet, with the signed-in person's name
    GET  /api/drive   what is in a supplier's or an order's folder in Google Drive (read only)
    GET  /api/me      who is signed in (for the top bar)

  Secrets (Settings → Variables and Secrets, type Secret), never in the browser or in git:
    SHEET_URL     the Apps Script web app URL, ending in /exec
    SHEET_TOKEN   the same text as TOKEN in the script properties
    DESK_USERS    who may sign in, as name:password, several separated by commas:
                    anubhav:first-password, priya:second-password
                  A password can't contain a comma. Changing someone's password signs them out.
    SESSION_SECRET  optional: signs the sign-in cookie. Without it, SHEET_TOKEN is used.

  Optional, instead of or as well as passwords: Cloudflare Access with the full check
  (Zero Trust → Access → Applications → this app):
    ACCESS_TEAM_DOMAIN   for example kiddough.cloudflareaccess.com
    ACCESS_AUD           the application's Audience (AUD) tag
  The Access email header on its own is never trusted, because anyone can send that header.
*/

const SESSION_COOKIE = 'kd_session';
const SESSION_DAYS = 30;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/login') {
      if (request.method === 'POST') return logIn(request, env);
      if (await whoIs(request, env)) return redirect('/');
      return loginPage(env, '', '', 200);
    }
    if (path === '/logout') return signOut();

    const who = await whoIs(request, env);

    if (!path.startsWith('/api/')) {
      if (!who) return redirect('/login');
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'private, no-cache');   // signed-in pages stay out of shared caches
      return out;
    }

    if (!who) return json({ ok: false, error: 'You are signed out. Reload the page to sign in again.' }, 401);

    try {
      if (path === '/api/me' && request.method === 'GET') {
        return json({ ok: true, email: who, name: who });
      }
      if (!env.SHEET_URL || !env.SHEET_TOKEN) {
        return json({ ok: false, error: 'The Worker has no SHEET_URL or SHEET_TOKEN yet. Add both under Settings → Variables and Secrets.' }, 500);
      }

      if (path === '/api/sheet' && request.method === 'GET') {
        const target = env.SHEET_URL + '?token=' + encodeURIComponent(env.SHEET_TOKEN) + '&t=' + Date.now();
        return relay(await fetch(target, { redirect: 'follow' }));
      }

      // what is in a supplier's or an order's folder in Google Drive (read only; the sheet script checks the folder)
      if (path === '/api/drive' && request.method === 'GET') {
        const what = url.searchParams.get('what') || '', id = url.searchParams.get('id') || '';
        if (!/^(folder|folders|files)$/.test(what) || !/^[A-Za-z0-9_-]{10,100}$/.test(id)) return json({ ok: false, error: 'Ask for folder, folders or files, with a folder id.' }, 400);
        const target = env.SHEET_URL + '?token=' + encodeURIComponent(env.SHEET_TOKEN) + '&only=drive&what=' + what + '&id=' + encodeURIComponent(id);
        return relay(await fetch(target, { redirect: 'follow' }));
      }

      if (path === '/api/write' && request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'The change was not sent as JSON.' }, 400); }
        body.token = env.SHEET_TOKEN;
        body.by = who;
        // Apps Script runs doPost, then answers with a redirect to the result, which fetch follows as a GET.
        return relay(await fetch(env.SHEET_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'follow'
        }));
      }

      return json({ ok: false, error: 'No such address: ' + path }, 404);
    } catch (e) {
      return json({ ok: false, error: 'The Worker could not reach the sheet script: ' + (e && e.message || e) }, 502);
    }
  }
};

// The Apps Script answer, checked: it must be JSON. A Google sign-in or error page means the deployment is wrong.
async function relay(res) {
  const text = await res.text();
  try {
    const data = JSON.parse(text);
    return json(data, 200);
  } catch (e) {
    const hint = /doPost/.test(text)
      ? 'The sheet script has no doPost yet. Paste the new Code.gs and deploy it as a new version.'
      : 'The sheet script sent a web page instead of data (status ' + res.status + '). Check that the deployment has "Who has access: Anyone" and that SHEET_URL ends in /exec.';
    return json({ ok: false, error: hint }, 502);
  }
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function redirect(to, extra) {
  return new Response(null, { status: 303, headers: Object.assign({ Location: to, 'Cache-Control': 'no-store' }, extra || {}) });
}

// ---------- who is signed in ----------
async function whoIs(request, env) {
  const name = await sessionUser(request, env);
  if (name) return name;
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) {
    const token = request.headers.get('Cf-Access-Jwt-Assertion') || cookie(request, 'CF_Authorization');
    if (!token) return null;
    try {
      const claims = await verifyAccessJwt(token, env);
      return claims.email || null;
    } catch (e) {
      return null;
    }
  }
  return null;
}

// DESK_USERS "anubhav:pw1, priya:pw2" → Map name → password. Names are not case-sensitive.
function deskUsers(env) {
  const users = new Map();
  String(env.DESK_USERS || '').split(/[,\n]/).forEach(function (pair) {
    const at = pair.indexOf(':');
    if (at < 1) return;
    const name = pair.slice(0, at).trim().toLowerCase();
    const password = pair.slice(at + 1).trim();
    if (name && password) users.set(name, password);
  });
  return users;
}

async function logIn(request, env) {
  let name = '', password = '';
  try {
    const form = await request.formData();
    name = String(form.get('name') || '').trim().toLowerCase();
    password = String(form.get('password') || '');
  } catch (e) { /* empty or broken form: treated as a wrong password */ }

  const users = deskUsers(env);
  const stored = users.get(name);
  // always compare, so the time taken doesn't tell which names exist
  const match = await sameText(env, password, stored == null ? '\u0000' + Math.random() : stored);
  if (!match || stored == null || !sessionKeyText(env)) {
    await new Promise(function (r) { setTimeout(r, 800); });   // slows down guessing
    const why = users.size ? 'That name and password don\'t match.' : 'Sign-in isn\'t set up yet. Add DESK_USERS to the Worker\'s secrets.';
    return loginPage(env, why, name, 401);
  }
  return redirect('/', { 'Set-Cookie': await sessionCookie(env, name, stored) });
}

function signOut() {
  return redirect('/login', { 'Set-Cookie': SESSION_COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' });
}

// The cookie is name.expiry.signature. The signature covers the person's current password,
// so changing a password in DESK_USERS ends that person's sessions.
async function sessionCookie(env, name, password) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const body = b64url(new TextEncoder().encode(name)) + '.' + exp;
  const sig = await sign(env, body + '.' + password);
  return SESSION_COOKIE + '=' + body + '.' + sig + '; Path=/; Max-Age=' + SESSION_DAYS * 86400 + '; HttpOnly; Secure; SameSite=Lax';
}

async function sessionUser(request, env) {
  const raw = cookie(request, SESSION_COOKIE);
  if (!raw || !sessionKeyText(env)) return null;
  const parts = raw.split('.');
  if (parts.length !== 3 || !(Number(parts[1]) * 1000 > Date.now())) return null;
  let name;
  try { name = b64text(parts[0]); } catch (e) { return null; }
  const password = deskUsers(env).get(name);
  if (password == null) return null;
  const want = await sign(env, parts[0] + '.' + parts[1] + '.' + password);
  return (await sameText(env, want, parts[2])) ? name : null;
}

function sessionKeyText(env) { return env.SESSION_SECRET || env.SHEET_TOKEN || ''; }

let keyCache = { text: null, key: null };
async function sign(env, text) {
  const keyText = sessionKeyText(env);
  if (keyCache.text !== keyText) {
    keyCache = {
      text: keyText,
      key: await crypto.subtle.importKey('raw', new TextEncoder().encode('kd-session:' + keyText),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    };
  }
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', keyCache.key, new TextEncoder().encode(text))));
}

// Compares two texts in constant time by comparing their signatures.
async function sameText(env, a, b) {
  if (!sessionKeyText(env)) return false;
  const x = await sign(env, 'cmp:' + a), y = await sign(env, 'cmp:' + b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function cookie(request, name) {
  const all = request.headers.get('Cookie') || '';
  const hit = all.split(/;\s*/).filter(function (c) { return c.indexOf(name + '=') === 0; })[0];
  if (!hit) return null;
  try { return decodeURIComponent(hit.slice(name.length + 1)); } catch (e) { return null; }
}

// ---------- the sign-in page ----------
function loginPage(env, error, name, status) {
  const esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in · KidDough reorder desk</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600&family=Barlow+Semi+Condensed:wght@500;600&display=swap" rel="stylesheet">
<style>
  :root { --paper:#F5F6F8; --surface:#FFFFFF; --ink:#1D2433; --ink-2:#445066; --muted:#6A7387; --line:#DCE1E8;
          --kraft:#B98B5E; --red-soft:#F8DEDB; --red-ink:#8E2119; --focus:#2F6F9F; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: var(--paper); color: var(--ink);
         font: 400 15px/1.5 "Barlow", system-ui, -apple-system, "Segoe UI", sans-serif; }
  .topbar { display: flex; align-items: center; min-height: 60px; padding: 0 28px; background: var(--ink); color: #E9EDF3; }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 16px; }
  .brand b { font-weight: 600; color: #fff; }
  .mark { width: 22px; height: 22px; border-radius: 3px; background: var(--kraft);
          box-shadow: inset 0 9px 0 -6px #D9B98F, inset 0 -9px 0 -6px #D9B98F; }
  main { display: grid; place-items: start center; padding: 72px 16px; }
  form { width: 100%; max-width: 380px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 28px; }
  h1 { margin: 0 0 4px; font: 600 26px/1.15 "Barlow Semi Condensed", "Barlow", system-ui, sans-serif; }
  .sub { margin: 0 0 22px; color: var(--muted); }
  label { display: block; margin-bottom: 16px; font-weight: 500; color: var(--ink-2); }
  input { display: block; width: 100%; margin-top: 6px; padding: 10px 12px; font: inherit; color: var(--ink);
          border: 1px solid #C6CDD8; border-radius: 6px; background: #fff; }
  input:focus { outline: 2px solid var(--focus); outline-offset: 1px; border-color: var(--focus); }
  button { width: 100%; margin-top: 6px; padding: 11px 16px; font: inherit; font-size: 16px; font-weight: 600;
           color: #fff; background: var(--ink); border: 0; border-radius: 6px; cursor: pointer; }
  button:hover { background: #2A3347; }
  button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .error { margin: 0 0 18px; padding: 10px 12px; border-radius: 6px; background: var(--red-soft); color: var(--red-ink); }
  .note { margin: 16px 0 0; font-size: 13px; color: var(--muted); }
  @media (max-width: 640px) { .topbar { padding: 0 16px; } main { padding: 40px 16px; } form { padding: 22px; } }
</style>
</head>
<body>
<header class="topbar"><span class="brand"><span class="mark" aria-hidden="true"></span><span>KidDough <b>reorder desk</b></span></span></header>
<main>
  <form method="post" action="/login">
    <h1>Sign in</h1>
    <p class="sub">The order list and the sheet are for the desk team only.</p>
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
    <label>Name<input name="name" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(name || '')}"${name ? '' : ' autofocus'}></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required${name ? ' autofocus' : ''}></label>
    <button type="submit">Sign in</button>
    <p class="note">You stay signed in on this browser for ${SESSION_DAYS} days.</p>
  </form>
</main>
</body>
</html>`;
  return new Response(html, {
    status: status || 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    }
  });
}

// ---------- Cloudflare Access (optional full check) ----------
let certCache = { at: 0, keys: [] };

async function verifyAccessJwt(token, env) {
  const team = String(env.ACCESS_TEAM_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('not a JWT');
  const header = JSON.parse(b64text(parts[0]));
  const claims = JSON.parse(b64text(parts[1]));

  if (Date.now() - certCache.at > 3600 * 1000 || !certCache.keys.some(function (k) { return k.kid === header.kid; })) {
    const res = await fetch('https://' + team + '/cdn-cgi/access/certs');
    certCache = { at: Date.now(), keys: (await res.json()).keys || [] };
  }
  const jwk = certCache.keys.filter(function (k) { return k.kid === header.kid; })[0];
  if (!jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64bytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('bad signature');

  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (aud.indexOf(env.ACCESS_AUD) < 0) throw new Error('wrong audience');
  if (claims.iss !== 'https://' + team) throw new Error('wrong issuer');
  if (!claims.exp || claims.exp * 1000 < Date.now()) throw new Error('expired');
  return claims;
}

function b64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64bytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64text(s) { return new TextDecoder().decode(b64bytes(s)); }
