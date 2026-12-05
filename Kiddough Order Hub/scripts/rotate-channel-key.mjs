// Rotate CHANNEL_SECRETS_KEY (the master key for channel credentials stored in D1).
// Usage: node scripts/rotate-channel-key.mjs <current-version>
// Prints a new key and the exact steps. The re-encryption itself runs inside the Worker
// (POST /api/integrations/secrets/rotate, admin only), so the keys never leave Cloudflare.
import { randomBytes } from 'node:crypto';

const current = Number(process.argv[2] ?? 1);
if (!Number.isInteger(current) || current < 1) {
  console.error('Usage: node scripts/rotate-channel-key.mjs <current-version>   (the value of CHANNEL_SECRETS_KEY_VERSION, default 1)');
  process.exit(1);
}
const next = current + 1;
const key = randomBytes(32).toString('base64');

console.log(`New key (version ${next}). Treat it like a password; it is shown only once:

  ${key}

1. Keep the old key readable under its version number:
     npx wrangler secret put CHANNEL_SECRETS_KEY_V${current}     (paste the CURRENT key)
2. Install the new key and its version:
     npx wrangler secret put CHANNEL_SECRETS_KEY                 (paste the NEW key above)
     set "CHANNEL_SECRETS_KEY_VERSION": "${next}" in wrangler.jsonc vars, then npm run deploy
3. Re-encrypt every stored credential (as an admin, logged in):
     POST /api/integrations/secrets/rotate   →  { rotated, current, version: ${next} }
   Run it again until "rotated" is 0.
4. Then remove the old key:
     npx wrangler secret delete CHANNEL_SECRETS_KEY_V${current}

Local dev: do the same in .dev.vars (CHANNEL_SECRETS_KEY_V${current}=old, CHANNEL_SECRETS_KEY=new, CHANNEL_SECRETS_KEY_VERSION=${next}).`);
