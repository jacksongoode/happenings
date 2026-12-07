import { describe, expect, it } from "vitest";
import {
	SESSION_MAX_AGE,
	isValidEmojiPassword,
	isValidUsername,
	shouldRefreshSession,
	verifySessionValue,
} from "../src/utils/auth";
import { createMockD1 } from "./helpers/mock-d1";

describe("unit/utils/auth-utils: isValidUsername", () => {
	it("accepts valid usernames", () => {
		expect(isValidUsername("abc")).toBe(true);
		expect(isValidUsername("john-doe")).toBe(true);
		expect(isValidUsername("a1b2c3")).toBe(true);
		expect(isValidUsername("john_doe")).toBe(true);
	});

	it("rejects too short / too long / invalid chars / uppercase", () => {
		expect(isValidUsername("ab")).toBe(false); // too short
		expect(isValidUsername("this-username-is-way-too-long")).toBe(false); // too long
		expect(isValidUsername("bad!")).toBe(false); // invalid char
		expect(isValidUsername("UPPER")).toBe(false); // uppercase not allowed
	});
});

describe("unit/utils/auth-utils: isValidEmojiPassword", () => {
	it("accepts exactly one emoji", () => {
		expect(isValidEmojiPassword("😀")).toBe(true);
		expect(isValidEmojiPassword("👍🏾")).toBe(true); // skin tone
		expect(isValidEmojiPassword("⚽")).toBe(true); // symbol
	});

	it("rejects multiple emojis or non-emoji", () => {
		expect(isValidEmojiPassword("😀😀")).toBe(false);
		expect(isValidEmojiPassword("A")).toBe(false);
		expect(isValidEmojiPassword("emoji")).toBe(false);
		expect(isValidEmojiPassword("😀A")).toBe(false);
	});
});

describe("unit/utils/auth-utils: verifySessionValue", () => {
	it("rejects null / undefined", async () => {
		const db = createMockD1([]);
		expect(await verifySessionValue(null, db)).toBeNull();
		expect(await verifySessionValue(undefined, db)).toBeNull();
	});

	it("rejects non-existent session", async () => {
		const db = createMockD1([]); // Returns null for first()
		expect(await verifySessionValue("session-id", db)).toBeNull();
	});

	it("returns authenticated user when session is valid", async () => {
		const mockSession = {
			user_id: "user-123",
			username: "john-doe",
		};
		const db = createMockD1([mockSession]);
		const result = await verifySessionValue("valid-session", db);

		expect(result).toBeTruthy();
		expect(result?.username).toBe("john-doe");
		expect(result?.id).toBe("user-123");
		expect(result?.isAuthenticated).toBe(true);
	});
});

describe("unit/utils/auth-utils: shouldRefreshSession", () => {
	const halfLifeMs = (SESSION_MAX_AGE * 1000) / 2;
	const formatStored = (epochMs: number) =>
		new Date(epochMs).toISOString().replace("T", " ").substring(0, 19);

	it("refreshes when session is missing or near expiry", () => {
		const now = Date.now();
		// Expires within the refresh window (e.g. 25% of lifetime left)
		const nearExpiry = formatStored(now + halfLifeMs / 2);
		expect(shouldRefreshSession(nearExpiry, now)).toBe(true);
		// Unknown expiry should be refreshed to be safe
		expect(shouldRefreshSession(undefined, now)).toBe(true);
	});

	it("skips refresh when plenty of lifetime remains", () => {
		const now = Date.now();
		const farOut = formatStored(now + SESSION_MAX_AGE * 1000 * 0.9);
		expect(shouldRefreshSession(farOut, now)).toBe(false);
	});

	it("treats exactly the refresh-window boundary as needing refresh", () => {
		const now = Date.now();
		const boundary = formatStored(now + halfLifeMs);
		expect(shouldRefreshSession(boundary, now)).toBe(true);
	});
});
