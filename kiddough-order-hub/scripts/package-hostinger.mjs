// Builds the upload package for Hostinger Node.js hosting: hostinger-deploy/ (and hostinger-deploy.zip).
//   server.mjs (+ map) · client/ (web app) · package.json (start script) · .env.example
// Run `npm run package:hostinger`, then upload the zip (or the folder) as the Node.js app. No npm install needed.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = 'hostinger-deploy';
for (const f of ['dist/node/server.mjs', 'dist/client/index.html']) {
  if (!existsSync(f)) throw new Error(`${f} is missing: run npm run build:node first`);
}
rmSync(out, { recursive: true, force: true });
rmSync(`${out}.zip`, { force: true });
mkdirSync(out);
cpSync('dist/node/server.mjs', `${out}/server.mjs`);
cpSync('dist/node/server.mjs.map', `${out}/server.mjs.map`);
cpSync('dist/client', `${out}/client`, { recursive: true });
writeFileSync(
  `${out}/package.json`,
  JSON.stringify(
    { name: 'kiddough-order-hub', private: true, type: 'module', main: 'server.mjs', scripts: { start: 'node server.mjs' }, engines: { node: '>=22.13' }, dependencies: {} },
    null,
    2,
  ) + '\n',
);
writeFileSync(
  `${out}/.env.example`,
  `# Set these as environment variables in hPanel (Node.js app → Environment variables),
# or put them in a .env file inside DATA_DIR (default: ~/order-hub-data/.env). Never upload real values in this folder.
PIN_PEPPER=
SETUP_TOKEN=
CHANNEL_SECRETS_KEY=
CRON_SECRET=
# MySQL database (hPanel → Databases). Required: the app does not start without it.
DB_HOST=localhost
DB_PORT=3306
DB_NAME=
DB_USER=
DB_PASSWORD=
# DB_SSL=1
# DATA_DIR=/home/<user>/order-hub-data
# INTERNAL_CRON=0
`,
);
try {
  // Windows 10+ and most Linux/macOS tar builds can write zip files with -a.
  execFileSync('tar', ['-a', '-c', '-f', `${out}.zip`, '-C', out, '.'], { stdio: 'inherit' });
  console.log(`Created ${out}/ and ${out}.zip`);
} catch {
  console.log(`Created ${out}/ (zip it yourself; tar could not write a zip here)`);
}
