import { describe, expect, it } from "vitest";
import {
	createSessionValue,
	isValidEmojiPassword,
	isValidUsername,
	type ServerUser,
	verifySessionValue,
} from "../src/utils/auth-utils";
import { createMockKV } from "./helpers/mock-kv";

// Using shared test/helpers/mock-kv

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
		// Some composite emojis (skin tone, ZWJ) might fail this simplified regex; test just a basic one.
	});

	it("rejects multiple emojis or non-emoji", () => {
		expect(isValidEmojiPassword("😀😀")).toBe(false);
		expect(isValidEmojiPassword("A")).toBe(false);
		expect(isValidEmojiPassword("emoji")).toBe(false);
		expect(isValidEmojiPassword("😀A")).toBe(false);
	});
});

describe("unit/utils/auth-utils: createSessionValue", () => {
	it("returns username from both ServerUser / CommonUser shapes", () => {
		const userA: ServerUser = {
			id: "john-doe",
			username: "john-doe",
			isAuthenticated: true,
		};
		// Casting to mimic common user shape minimal
		const userB = { username: "alice" } as any;
		expect(createSessionValue(userA)).toBe("john-doe");
		expect(createSessionValue(userB)).toBe("alice");
	});
});

describe("unit/utils/auth-utils: verifySessionValue", () => {
	it("rejects null / undefined / invalid format", async () => {
		const kv = createMockKV({ "user:john-doe": "{}" });
		expect(await verifySessionValue(null, kv)).toBeNull();
		expect(await verifySessionValue(undefined, kv)).toBeNull();
		expect(await verifySessionValue("BAD_USER!", kv)).toBeNull();
	});

	it("rejects non-existent user", async () => {
		const kv = createMockKV({ "user:john-doe": "{}" });
		expect(await verifySessionValue("alice", kv)).toBeNull();
	});

	it("returns authenticated user when present", async () => {
		const kv = createMockKV({ "user:john-doe": "{}" });
		const result = await verifySessionValue("john-doe", kv);
		expect(result).toBeTruthy();
		expect(result?.username).toBe("john-doe");
		expect(result?.isAuthenticated).toBe(true);
	});
});
