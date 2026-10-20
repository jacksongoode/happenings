import { describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { createMockD1 } from "./helpers/mock-d1";
import { createMockKV } from "./helpers/mock-kv";

describe("Hono Routing & Middleware", () => {
	const mockEnv = {
		DB: createMockD1(),
		HAPPENINGS: createMockKV(),
		IMAGE_BUCKET: {
			get: vi.fn(),
			put: vi.fn(),
		},
		ASSETS: {
			fetch: vi.fn().mockResolvedValue(new Response("static asset")),
		},
		AI_PROVIDER: "groq",
		GROQ_API_KEY: "mock-key",
		CEREBRAS_API_KEY: "mock-key",
		PUBLIC_WORKER_URL: "http://example.com",
		MAX_AI_CONTENT_LENGTH: 1000,
	};

	it("should return 401 for /api/me by default", async () => {
		const res = await app.request("/api/me", {}, mockEnv);
		expect(res.status).toBe(401);
		const body = (await res.json()) as any;
		expect(body.success).toBe(false);
		expect(body.message).toContain("Unauthorized");
	});

	it("should rate limit /api/register per IP", async () => {
		const env = { ...mockEnv, HAPPENINGS: createMockKV() };
		const register = (ip: string) =>
			app.request(
				"/api/register",
				{
					method: "POST",
					headers: { "CF-Connecting-IP": ip },
					body: JSON.stringify({}),
				},
				env,
			);

		for (let i = 0; i < 5; i++)
			expect((await register("1.1.1.1")).status).toBe(400);
		const limited = await register("1.1.1.1");
		expect(limited.status).toBe(429);
		expect(limited.headers.get("Retry-After")).toBeTruthy();
		expect((await register("2.2.2.2")).status).toBe(400);
	});

	it("should gate owner-scoped calendar export behind auth", async () => {
		const res = await app.request("/api/calendar/export/evt-1", {}, mockEnv);
		expect(res.status).toBe(401);
	});

	it("should identify authenticated users via cookie", async () => {
		// Mock D1 response for session verification
		const mockUser = { user_id: "user-123", username: "test-user" };
		const authEnv = {
			...mockEnv,
			DB: createMockD1([mockUser]),
		};

		const res = await app.request(
			"/api/me",
			{
				headers: {
					Cookie: "happenings_session=valid-session-id",
				},
			},
			authEnv,
		);

		expect(res.status).toBe(200);
		const body = (await res.json()) as any;
		expect(body.data.username).toBe("test-user");
		expect(body.data.isAuthenticated).toBe(true);
	});

	it("should fallback to static assets for non-API routes", async () => {
		const res = await app.request("/some-ui-route", {}, mockEnv);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("static asset");
		expect(mockEnv.ASSETS.fetch).toHaveBeenCalled();
	});

	it("should handle R2 image serving", async () => {
		const mockObject = {
			body: "image-data",
			writeHttpMetadata: vi.fn(),
			httpEtag: "etag-123",
		};
		(mockEnv.IMAGE_BUCKET.get as any).mockResolvedValue(mockObject);

		const res = await app.request("/images/my-photo.jpg", {}, mockEnv);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("image-data");
		expect(mockEnv.IMAGE_BUCKET.get).toHaveBeenCalledWith("my-photo.jpg");
	});

	it("should return 404 for missing R2 images", async () => {
		(mockEnv.IMAGE_BUCKET.get as any).mockResolvedValue(null);
		const res = await app.request("/images/missing.jpg", {}, mockEnv);
		expect(res.status).toBe(404);
	});

	it("should exclude recurring events from the calendar subscription feed", async () => {
		// The first row doubles as the calendar-token user AND a happening row
		// (mock D1 serves results[0] for .first() and all rows for .all()).
		const oneOffEvent = {
			id: "user-1",
			username: "test-user",
			url: "https://example.com/one-off",
			details_json: JSON.stringify({
				title: "One-Off Event",
				startDate: "2026-03-01",
				startTime: "10:00 AM",
			}),
			title: "One-Off Event",
			start_date: "2026-03-01",
			location_title: null,
			updated_at: "2026-03-01T00:00:00Z",
		};
		const recurringEvent = {
			id: "evt-2",
			url: "https://example.com/recurring",
			details_json: JSON.stringify({
				title: "Weekly Recurring",
				startDate: "2026-03-02",
				startTime: "06:00 PM",
				isRepeating: true,
				rrule: "FREQ=WEEKLY;BYDAY=MO",
			}),
			title: "Weekly Recurring",
			start_date: "2026-03-02",
			location_title: null,
			updated_at: "2026-03-02T00:00:00Z",
		};

		const env = {
			...mockEnv,
			DB: createMockD1([oneOffEvent, recurringEvent]),
		};

		const res = await app.request("/api/calendar/token-123.ics", {}, env);
		expect(res.status).toBe(200);
		const ics = await res.text();

		expect(ics).toContain("SUMMARY:One-Off Event");
		expect(ics).not.toContain("SUMMARY:Weekly Recurring");
		expect(ics).not.toContain("RRULE");
	});
});
