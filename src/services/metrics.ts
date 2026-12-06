import { AsyncLocalStorage } from "node:async_hooks";

/** Any SQL client with D1's prepare/bind/run shape (D1, libsql, a thin pg wrapper). */
type Db = {
	prepare(sql: string): {
		bind(...values: unknown[]): { run(): Promise<unknown> };
	};
};
type Scope = { db: Db; defer: (p: Promise<unknown>) => void; userId?: string };

export interface Metric {
	ok: boolean;
	ms?: number;
	detail?: Record<string, unknown>;
}

const RETENTION_MS = 90 * 24 * 3600 * 1000;
const scope = new AsyncLocalStorage<Scope>();

/** Runs `fn` with a store for `track`; the host supplies its db and how to outlive the response. */
export const withMetrics = <T>(s: Scope, fn: () => T): T => scope.run(s, fn);

/** Records an action as a JSON log line and an `events` row. Never throws. */
export const track = (action: string, m: Metric) => {
	const s = scope.getStore();
	const at = Date.now();
	const userId = s?.userId ?? null;
	(m.ok ? console.log : console.warn)(
		JSON.stringify({ metric: action, at, ...m, userId }),
	);
	if (!s) return;
	const write = s.db
		.prepare(
			"INSERT INTO events (at, action, user_id, ok, ms, detail) VALUES (?, ?, ?, ?, ?, ?)",
		)
		.bind(
			at,
			action,
			userId,
			m.ok ? 1 : 0,
			m.ms ?? null,
			m.detail ? JSON.stringify(m.detail) : null,
		)
		.run()
		.catch((err) => console.warn("track failed:", err));
	try {
		s.defer(write);
	} catch {} // No execution context (tests): the write still runs.
};

export const errorMessage = (err: unknown) =>
	String((err as Error)?.message ?? err);

export const pruneEvents = (db: Db) =>
	db
		.prepare("DELETE FROM events WHERE at < ?")
		.bind(Date.now() - RETENTION_MS)
		.run();
