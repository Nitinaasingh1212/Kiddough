/*
  KidDough reorder desk: the Cloudflare Worker.

  Serves the website (the files in public/) and two addresses the website calls:
    GET  /api/sheet   reads the Google Sheet through the Apps Script web app
    POST /api/write   sends an approved change to the sheet, with the signed-in person's email
    GET  /api/me      who is signed in (for the top bar)

  The sheet's address and token live here as secrets, never in the browser:
    SHEET_URL     the Apps Script web app URL, ending in /exec
    SHEET_TOKEN   the same text as TOKEN in the script properties

  Who is signed in comes from Cloudflare Access, which must be on for this Worker.
  For the full check, also set (Zero Trust → Access → Applications → this app):
    ACCESS_TEAM_DOMAIN   for example kiddough.cloudflareaccess.com
    ACCESS_AUD           the application's Audience (AUD) tag
  With both set, every request must carry a valid Access token. Without them, writes trust the
  email header that Access adds, which is only safe while Access is on for every address of this Worker.
*/

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      if (!env.SHEET_URL || !env.SHEET_TOKEN) {
        return json({ ok: false, error: 'The Worker has no SHEET_URL or SHEET_TOKEN yet. Add both under Settings → Variables and Secrets.' }, 500);
      }
      const strict = !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
      const who = await signedInEmail(request, env, strict);
      if (strict && !who) return json({ ok: false, error: 'Sign in again: your Cloudflare Access session is missing or has expired.' }, 401);

      if (url.pathname === '/api/me' && request.method === 'GET') {
        return json({ ok: true, email: who, strict: strict });
      }

      if (url.pathname === '/api/sheet' && request.method === 'GET') {
        const target = env.SHEET_URL + '?token=' + encodeURIComponent(env.SHEET_TOKEN) + '&t=' + Date.now();
        return relay(await fetch(target, { redirect: 'follow' }));
      }

      if (url.pathname === '/api/write' && request.method === 'POST') {
        if (!who) {
          return json({ ok: false, error: 'Changes need a signed-in person. Turn on Cloudflare Access for this Worker, then reload the page.' }, 401);
        }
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

      return json({ ok: false, error: 'No such address: ' + url.pathname }, 404);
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

// ---------- who is signed in ----------
async function signedInEmail(request, env, strict) {
  if (!strict) return request.headers.get('Cf-Access-Authenticated-User-Email') || null;
  const token = request.headers.get('Cf-Access-Jwt-Assertion') || cookie(request, 'CF_Authorization');
  if (!token) return null;
  try {
    const claims = await verifyAccessJwt(token, env);
    return claims.email || null;
  } catch (e) {
    return null;
  }
}

function cookie(request, name) {
  const all = request.headers.get('Cookie') || '';
  const hit = all.split(/;\s*/).filter(function (c) { return c.indexOf(name + '=') === 0; })[0];
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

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

function b64bytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function b64text(s) { return new TextDecoder().decode(b64bytes(s)); }
