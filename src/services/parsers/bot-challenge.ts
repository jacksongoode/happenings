/** Bot-challenge detection (Akamai/Imperva/Cloudflare/Turnstile). Orchestrator
 *  branches on `BOT_CHALLENGE_SENTINEL` to fall back to letting Workers AI
 *  fetch the URL via web search. */

export const BOT_CHALLENGE_SENTINEL = "__BOT_CHALLENGE__";

const RE =
	/<title>\s*(?:Page Title|Access Denied|Just a moment\.\.\.|Forbidden|Blocked|Attention Required!)\s*<\/title>|_abck|_Incapsula_Resource|cf-challenge|cf_challenge|cf-chl|cf_clearance|challenge-container|h-captcha|sgcaptcha/i;

export const isBotChallenge = (html: string) => RE.test(html);
