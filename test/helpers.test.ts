import { describe, expect, it } from "vitest";
import { resolveRequestOrigin } from "../src/api/helpers";

const makeCtx = (overrides: {
	url?: string;
	origin?: string;
	referer?: string;
	host?: string;
}) => {
	const {
		url = "https://happenings.example/api/happenings/analyze",
		origin,
		referer,
		host,
	} = overrides;
	const headers: Record<string, string> = {};
	if (origin !== undefined) headers.origin = origin;
	if (referer !== undefined) headers.referer = referer;
	if (host !== undefined) headers.host = host;
	return {
		req: {
			url,
			header: (name: string) => headers[name.toLowerCase()] ?? undefined,
		},
	};
};

describe("unit/api/helpers: resolveRequestOrigin", () => {
	it("falls back to the request URL origin when no headers are present", () => {
		expect(resolveRequestOrigin(makeCtx({}))).toBe(
			"https://happenings.example",
		);
	});

	it("prefers the Origin header over the request URL", () => {
		expect(
			resolveRequestOrigin(makeCtx({ origin: "https://client.example" })),
		).toBe("https://client.example");
	});

	it("uses the Referer origin when Origin is absent", () => {
		expect(
			resolveRequestOrigin(makeCtx({ referer: "https://client.example/path" })),
		).toBe("https://client.example");
	});

	it("uses Host header to build the origin when Origin/Referer are absent", () => {
		expect(resolveRequestOrigin(makeCtx({ host: "client.example" }))).toBe(
			"https://client.example",
		);
	});

	it("falls back to localhost when http and no localhost origin", () => {
		expect(
			resolveRequestOrigin(
				makeCtx({ url: "http://192.168.1.10/api/happenings/analyze" }),
			),
		).toBe("http://localhost:8787");
	});
});
