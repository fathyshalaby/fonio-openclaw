// Minimal type declarations for the built-in node:sqlite module (Node.js 22.5+)
// Full types are available in @types/node 22+; this shim covers what we need.
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string, options?: { open?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }

  export interface StatementSync {
    run(...params: unknown[]): { changes: number; lastInsertRowid: bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  }
}
