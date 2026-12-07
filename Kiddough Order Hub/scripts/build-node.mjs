// Bundles the Node.js server (src/node/server.ts + the whole Worker app) into dist/node/server.mjs,
// and the SQLite → MySQL copy tool into dist/node/copy-db.mjs.
// Everything is bundled, so the server needs no `npm install`: only Node ≥ 22.13 and the client build.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const rawText = {
  name: 'raw-text',
  setup(b) {
    // `import sql from '…/x.sql?raw'` → the file's text (same as Vite).
    b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')), namespace: 'raw-text' }));
    b.onLoad({ filter: /.*/, namespace: 'raw-text' }, async (args) => ({ contents: await readFile(args.path, 'utf8'), loader: 'text' }));
  },
};

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  legalComments: 'none',
  plugins: [rawText],
  // Some bundled CommonJS code may call require(); give ESM output a real one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
};
await build({ ...common, entryPoints: ['src/node/server.ts'], outfile: 'dist/node/server.mjs' });
// One-off tool: copy a SQLite Order Hub database into MySQL (npm run db:copy-to-mysql).
await build({ ...common, entryPoints: ['src/node/copy-db-cli.ts'], outfile: 'dist/node/copy-db.mjs', sourcemap: false });
