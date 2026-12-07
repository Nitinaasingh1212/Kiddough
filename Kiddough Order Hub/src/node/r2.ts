// R2Bucket subset over a local folder (Hostinger disk). Objects live at <root>/<key>, metadata in <key>.meta.json.
// The app uses put() today; get/head/delete are here for the later phases (labels, invoices).
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

interface PutOptions {
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

function safePath(root: string, key: string): string {
  if (!key || key.includes('\0') || key.split(/[\/]/).some((p) => p === '..')) throw new Error(`Invalid storage key: ${key}`);
  const p = resolve(root, key);
  if (!p.startsWith(resolve(root) + sep)) throw new Error(`Invalid storage key: ${key}`);
  return p;
}

async function toBuffer(body: unknown): Promise<Uint8Array> {
  if (body == null) return new Uint8Array();
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (body instanceof ReadableStream) return new Uint8Array(await new Response(body).arrayBuffer());
  throw new Error('Unsupported body type for storage put()');
}

export function createFileBucket(root: string): R2Bucket {
  const bucket = {
    async put(key: string, body: unknown, opts: PutOptions = {}) {
      const p = safePath(root, key);
      const data = await toBuffer(body);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, data);
      const meta = { contentType: opts.httpMetadata?.contentType, customMetadata: opts.customMetadata ?? {}, uploaded: new Date().toISOString(), size: data.byteLength };
      await writeFile(`${p}.meta.json`, JSON.stringify(meta));
      return { key, size: data.byteLength, uploaded: new Date(meta.uploaded), httpMetadata: opts.httpMetadata ?? {}, customMetadata: meta.customMetadata };
    },
    async head(key: string) {
      const p = safePath(root, key);
      try {
        const s = await stat(p);
        const meta = JSON.parse(await readFile(`${p}.meta.json`, 'utf8').catch(() => '{}'));
        return { key, size: s.size, uploaded: s.mtime, httpMetadata: { contentType: meta.contentType }, customMetadata: meta.customMetadata ?? {} };
      } catch {
        return null;
      }
    },
    async get(key: string) {
      const head = await bucket.head(key);
      if (!head) return null;
      const data = await readFile(safePath(root, key));
      return {
        ...head,
        body: new Response(data).body,
        arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        text: async () => data.toString('utf8'),
        json: async () => JSON.parse(data.toString('utf8')),
      };
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        const p = safePath(root, key);
        await rm(p, { force: true });
        await rm(`${p}.meta.json`, { force: true });
      }
    },
  };
  return bucket as unknown as R2Bucket;
}
