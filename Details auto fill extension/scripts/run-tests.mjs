import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const rootDir = path.resolve(import.meta.dirname, '..');
const shimUrl = pathToFileURL(path.join(import.meta.dirname, 'vitest-node-shim.mjs')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'vitest') {
      return { url: shimUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.test.js')) {
      const filePath = new URL(url);
      const fsPath = path.resolve(filePath.pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      const source = fs.readFileSync(filePath, 'utf8');
      const preamble = `import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(${JSON.stringify(url)}); const __filename = ${JSON.stringify(fsPath)}; const __dirname = ${JSON.stringify(path.dirname(fsPath))};\n`;
      return {
        format: 'module',
        source: preamble + source,
        shortCircuit: true
      };
    }
    return nextLoad(url, context);
  }
});

const testsDir = path.join(rootDir, 'tests');
const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => path.join(testsDir, f));

for (const file of testFiles) {
  await import(pathToFileURL(file).href);
}
