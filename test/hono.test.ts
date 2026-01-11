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
});
