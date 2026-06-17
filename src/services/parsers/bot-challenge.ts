/** Bot-challenge detection (Akamai/Imperva/Cloudflare/Turnstile). Orchestrator
 *  branches on `BOT_CHALLENGE_SENTINEL` to fall back to letting Workers AI
 *  fetch the URL via web search. */

export const BOT_CHALLENGE_SENTINEL = "__BOT_CHALLENGE__";

const RE =
	/<title>\s*(?:Page Title|Access Denied|Just a moment\.\.\.|Forbidden|Blocked)\s*<\/title>|akamai|incapsula|imperva|_Incapsula_Resource|cf-challenge|cf_challenge|cf-chl|cf_clearance|bot.?detect|turnstile|captcha/i;

export const isBotChallenge = (html: string) => RE.test(html);
