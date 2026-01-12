import { describe, expect, it, vi } from "vitest";
import app from "../src/index";

describe("R2 Image Serving", () => {
	const mockEnv = {
		IMAGE_BUCKET: {
			get: vi.fn(),
		},
		DB: {
			prepare: vi.fn().mockReturnValue({
				bind: vi.fn().mockReturnValue({
					first: vi.fn().mockResolvedValue(null),
				}),
			}),
		},
	};

	it("should correctly serve nested images (e.g. /images/uploads/key.jpg)", async () => {
		const mockObject = {
			body: "image-data",
			writeHttpMetadata: vi.fn(),
			httpEtag: "etag-123",
		};
		(mockEnv.IMAGE_BUCKET.get as any).mockResolvedValue(mockObject);

		const res = await app.request(
			"/images/uploads/nested-image.jpg",
			{},
			mockEnv as any,
		);

		expect(res.status).toBe(200);
		expect(await res.text()).toBe("image-data");
		// CRITICAL: Verify the key passed to R2 includes the "uploads/" prefix
		expect(mockEnv.IMAGE_BUCKET.get).toHaveBeenCalledWith(
			"uploads/nested-image.jpg",
		);
	});

	it("should handle deep nested paths", async () => {
		const mockObject = {
			body: "deep-data",
			writeHttpMetadata: vi.fn(),
			httpEtag: "etag-deep",
		};
		(mockEnv.IMAGE_BUCKET.get as any).mockResolvedValue(mockObject);

		const res = await app.request("/images/a/b/c/d.png", {}, mockEnv as any);

		expect(res.status).toBe(200);
		expect(mockEnv.IMAGE_BUCKET.get).toHaveBeenCalledWith("a/b/c/d.png");
	});
});
