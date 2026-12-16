import { instagramProfile } from "../../../common/utils/url";
import { networkRequest, relayFetch } from "../../utils/network";
import { findValueByKey, getOgData } from "../parsers/utils";
import type { Source } from "./index";

// Logged-out desktop navigations get the latest 12 posts inlined in the page.
const PROFILE_HEADERS = {
	"User-Agent":
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	Accept: "text/html",
	"Sec-Fetch-Mode": "navigate",
};
const TIMELINE = "polaris_ordered_timeline_connection";
// Media ids are milliseconds since this epoch, shifted left 23 bits.
const IG_EPOCH = 1314220021721n;

/**
 * A profile's latest posts, with their captions, so post pages are never fetched.
 * The profile picture (`og:image`, 150px) is its events' icon.
 */
export const instagram: Source = {
	resolve(url) {
		const handle = instagramProfile(url);
		return handle && `https://instagram.com/${handle}/`;
	},

	async poll(url, env) {
		const handle = instagramProfile(url)!;
		const page = `https://www.instagram.com/${handle}/`;
		const res = await networkRequest(page, { headers: PROFILE_HEADERS }).catch(
			() => null,
		);
		let html = res?.ok ? await res.text() : "";
		// Workers egress is rate-limited by Instagram; relay through ScrapingAnt,
		// once more if it returns the page without posts.
		for (let i = 0; i < 2 && !html.includes(TIMELINE); i++)
			html = await relayFetch(page, env.SCRAPINGANT_API_KEY, PROFILE_HEADERS);
		for (const [, json] of html.matchAll(
			/<script type="application\/json"[^>]*>(.*?)<\/script>/g,
		)) {
			if (!json.includes(TIMELINE)) continue;
			const edges = findValueByKey(JSON.parse(json), TIMELINE)?.edges ?? [];
			return {
				label: `@${handle}`,
				icon: getOgData(html).image,
				items: edges.map(({ node }: any) => ({
					url: `https://instagram.com/p/${node.code}/`,
					at: Number((BigInt(node.pk) >> 23n) + IG_EPOCH),
					text: node.caption?.text ?? "",
					image: node.display_uri,
				})),
			};
		}
		throw new Error(`Could not read posts from @${handle}`);
	},
};
