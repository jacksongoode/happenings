import { describe, expect, it } from "vitest";
import { isBotChallenge } from "../src/services/parsers/bot-challenge";

describe("isBotChallenge", () => {
	it.each([
		["<title>Page Title</title>"],
		["<title>Access Denied</title>"],
		["<title>Just a moment...</title>"],
		["<title>Forbidden</title>"],
		["<title>  Blocked  </title>"],
		["<title>Attention Required!</title>"],
		["_Incapsula_Resource"],
		["cf-challenge-running"],
		["cf_clearance=xyz"],
		["cf-chl-bypass"],
		["challenge-container"],
		["h-captcha"],
		["sgcaptcha"], // SiteGround meta-refresh challenge
		["_abck"], // Akamai bot manager marker
	])("detects %s as bot challenge", (snippet) => {
		expect(isBotChallenge(`<html><body>${snippet}</body></html>`)).toBe(true);
	});

	it.each([
		["<title>Chanel Beads - Eventim</title>"],
		["Buy tickets to great concert"],
		["akami guitars"], // close but not "akamai"
		["Add a reCAPTCHA field to your contact form"], // widget, not a challenge
	])("does not flag %s as bot challenge", (snippet) => {
		expect(isBotChallenge(`<html><body>${snippet}</body></html>`)).toBe(false);
	});
});
