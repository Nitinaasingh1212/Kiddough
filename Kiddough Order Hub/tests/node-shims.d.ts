// Minimal Node typings for the migration test. tsconfig.worker.json loads only the Workers types
// (tests run under Node via Vitest, but the worker code must not see Node globals).
declare module 'node:sqlite' {
  interface StatementSync {
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  }
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare module 'node:vm' {
  const vm: { createContext(o: object): object; runInContext(code: string, ctx: object): unknown };
  export default vm;
}
