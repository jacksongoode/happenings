import { afterEach, describe, expect, it, vi } from "vitest";
import { instagram } from "../src/services/sources/instagram";

const NO_POSTS = "<html>login wall</html>";
const POSTS = `<script type="application/json">${JSON.stringify({
	data: {
		polaris_ordered_timeline_connection: {
			edges: [
				{
					node: {
						code: "ABC",
						pk: "4042740289068223972",
						caption: { text: "Show on Friday" },
					},
				},
			],
		},
	},
})}</script>`;

/** Instagram itself never shows posts; the relay answers in turn with `relays`. */
const mockFetch = (...relays: string[]) => {
	const relay = vi.fn(async () => new Response(relays.shift() ?? NO_POSTS));
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			String(url).includes("scrapingant") ? relay() : new Response(NO_POSTS),
		),
	);
	return relay;
};

const poll = () =>
	instagram.poll("https://instagram.com/someone/", {
		SCRAPINGANT_API_KEY: "key",
	} as Env);

describe("instagram source", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("follows profiles, not posts", () => {
		const resolve = (url: string) => instagram.resolve(url, {} as Env);
		expect(resolve("https://www.instagram.com/Someone/?hl=en")).toBe(
			"https://instagram.com/someone/",
		);
		expect(resolve("https://instagram.com/p/ABC/")).toBeNull();
	});

	it("relays once more when the first relay has no posts", async () => {
		const relay = mockFetch(NO_POSTS, POSTS);
		const { items } = await poll();
		expect(relay).toHaveBeenCalledTimes(2);
		expect(items.map((i) => i.url)).toEqual(["https://instagram.com/p/ABC/"]);
	});

	it("relays only once when that has the posts", async () => {
		const relay = mockFetch(POSTS);
		await poll();
		expect(relay).toHaveBeenCalledTimes(1);
	});

	it("fails after two relays without posts", async () => {
		const relay = mockFetch();
		await expect(poll()).rejects.toThrow("Could not read posts from @someone");
		expect(relay).toHaveBeenCalledTimes(2);
	});
});
