import { describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { track, withMetrics } from "../src/services/metrics";
import { createMockKV } from "./helpers/mock-kv";

/** A db that keeps every events row it is given. */
const eventsDb = (session: unknown = null) => {
	const rows: unknown[][] = [];
	const db = {
		prepare: (sql: string) => ({
			bind: (...values: unknown[]) => ({
				run: async () => (
					sql.startsWith("INSERT INTO events") && rows.push(values),
					{}
				),
				first: async () => session,
				all: async () => ({ results: [] }),
			}),
		}),
	};
	return { db, rows };
};

describe("metrics", () => {
	const request = async (
		path: string,
		init: RequestInit = {},
		session?: unknown,
	) => {
		const { db, rows } = eventsDb(session);
		const pending: Promise<unknown>[] = [];
		const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p) } as any;
		const env = { DB: db, HAPPENINGS: createMockKV() } as any;
		const res = await app.request(path, init, env, ctx);
		await Promise.all(pending);
		return { res, rows };
	};

	it("records writes by route with the error, outliving the response", async () => {
		const { res, rows } = await request("/api/happenings/analyze", {
			method: "POST",
		});
		expect(res.status).toBe(401);
		const [at, action, userId, ok, , detail] = rows[0];
		expect(typeof at).toBe("number");
		expect(action).toBe("POST /api/happenings/analyze");
		expect([userId, ok]).toEqual([null, 0]);
		expect(JSON.parse(detail as string)).toEqual({ status: 401 });
	});

	it("records calendar feeds by pattern, never the secret token", async () => {
		const { res, rows } = await request("/api/calendar/secret-token.ics");
		expect(res.status).toBe(404);
		expect(rows).toHaveLength(1);
		expect(rows[0][1]).toMatch(/^GET \/api\/calendar\/:token/);
		expect(JSON.stringify(rows)).not.toContain("secret-token");
	});

	it("records thrown errors with the signed-in user", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const session = {
			id: "s1",
			user_id: "u1",
			username: "u",
			expires_at: "2999-01-01",
		};
		const { res, rows } = await request(
			"/api/happenings/analyze",
			{
				method: "POST",
				headers: { Cookie: "happenings_session=s1" },
				body: "not json",
			},
			session,
		);
		expect(res.status).toBe(500);
		const [, action, userId, ok, , detail] = rows[0];
		expect([action, userId, ok]).toEqual([
			"POST /api/happenings/analyze",
			"u1",
			0,
		]);
		expect(JSON.parse(detail as string).error).toMatch(/JSON/);
	});

	it("skips plain reads", async () => {
		const { rows } = await request("/api/me");
		expect(rows).toHaveLength(0);
	});

	it("attaches the scope's user to deep calls and never throws", async () => {
		const { db, rows } = eventsDb();
		const broken = {
			prepare: () => ({
				bind: () => ({ run: () => Promise.reject(new Error("x")) }),
			}),
		};
		const pending: Promise<unknown>[] = [];
		const defer = (p: Promise<unknown>) => pending.push(p);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		withMetrics({ db, defer, userId: "u1" }, () =>
			track("relay", { ok: true, ms: 5 }),
		);
		withMetrics({ db: broken, defer }, () => track("relay", { ok: false }));
		track("relay", { ok: true }); // Outside any scope: only logged.
		await Promise.all(pending);
		expect(rows).toEqual([[expect.any(Number), "relay", "u1", 1, 5, null]]);
	});
});
