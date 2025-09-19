/**
 * In-memory KV mock compatible with the subset of Cloudflare KVNamespace used in tests.
 *
 * Features:
 * - get/put/delete/list methods
 * - list supports optional { prefix }
 * - put accepts and ignores options like { expirationTtl } for API-compat
 *
 * Usage:
 *   import { createMockKV } from "../helpers/mock-kv";
 *   const kv = createMockKV({ "user:john": "{}", "debug:foo.html": "<html/>" });
 */

import type { KVNamespace } from "@cloudflare/workers-types";

type InitialEntries = Record<string, string>;

export function createMockKV(initial: InitialEntries = {}): KVNamespace {
  const store = new Map<string, string>(Object.entries(initial));

  const kv: Partial<KVNamespace> = {
    async get(key: string): Promise<string | null> {
      return store.get(key) ?? null;
    },

    // Accept and ignore KV put options for compatibility (e.g., { expirationTtl })
    async put(key: string, value: string, _options?: any): Promise<void> {
      store.set(key, value);
    },

    async delete(key: string): Promise<void> {
      store.delete(key);
    },

    async list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
      keys: Array<{ name: string }>;
      list_complete: boolean;
      cursor: string;
    }> {
      const prefix = options?.prefix ?? "";
      const keys = Array.from(store.keys())
        .filter((k) => (prefix ? k.startsWith(prefix) : true))
        // Cloudflare KV returns objects with { name }
        .map((name) => ({ name }));

      // Simple implementation always returns all keys in one shot.
      return {
        keys,
        list_complete: true,
        cursor: "",
      };
    },
  };

  // Cast to KVNamespace as our Partial implements the subset used in tests.
  return kv as KVNamespace;
}

export default createMockKV;