import { describe, expect, it } from "vitest";
import { isBotChallenge } from "../src/services/parsers/bot-challenge";

describe("isBotChallenge", () => {
	it.each([
		["<title>Page Title</title>"],
		["<title>Access Denied</title>"],
		["<title>Just a moment...</title>"],
		["<title>Forbidden</title>"],
		["<title>  Blocked  </title>"],
		["akamai bot manager"],
		["_Incapsula_Resource"],
		["cf-challenge-running"],
		["cf_clearance=xyz"],
		["cf-chl-bypass"],
		["turnstile challenge"],
		["captcha required"],
		["bot detected"],
	])("detects %s as bot challenge", (snippet) => {
		expect(isBotChallenge(`<html><body>${snippet}</body></html>`)).toBe(true);
	});

	it.each([
		["<title>Chanel Beads - Eventim</title>"],
		["Buy tickets to great concert"],
		["akami guitars"], // false positive check (close but not "akamai")
	])("does not flag %s as bot challenge", (snippet) => {
		expect(isBotChallenge(`<html><body>${snippet}</body></html>`)).toBe(false);
	});
});
