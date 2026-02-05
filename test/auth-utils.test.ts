import { describe, expect, it } from "vitest";
import {
	isValidEmojiPassword,
	isValidUsername,
	verifySessionValue,
} from "../src/utils/auth-utils";
import { createMockD1 } from "./helpers/mock-d1";

describe("unit/utils/auth-utils: isValidUsername", () => {
	it("accepts valid usernames", () => {
		expect(isValidUsername("abc")).toBe(true);
		expect(isValidUsername("john-doe")).toBe(true);
		expect(isValidUsername("a1b2c3")).toBe(true);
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
