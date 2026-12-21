// Live-model check of src/services/prompts/event.txt; run by hand before shipping
// a prompt change or model swap: `bun scripts/eval-prompt.ts [runs]`. Not part of CI.
const root = import.meta.dir + "/..";
const runs = Number(process.argv[2] ?? 10);
const read = (f: string) => Bun.file(`${root}/${f}`).text();

const [prompt, vars, toml] = await Promise.all([
	read("src/services/prompts/event.txt"),
	read(".dev.vars"),
	read("wrangler.toml"),
]);
const key = vars.match(/^OPENROUTER_API_KEY=(.*)$/m)?.[1].trim();
const model = toml.match(/^TEXT_MODEL = "(.*)"/m)?.[1];

// Tuesday 2026-12-15 anchors the relative dates below.
const system =
	prompt
		.replace("{{TODAY}}", "Tuesday, December 15, 2026")
		.replace("{{TIMEZONE}}", "America/Los_Angeles")
		.replace("{{BROWSER_LANGUAGE}}", "en") +
	"\n\nThe 7 days after 2026-12-15: Wednesday 2026-12-16, Thursday 2026-12-17, Friday 2026-12-18, Saturday 2026-12-19, Sunday 2026-12-20, Monday 2026-12-21, Tuesday 2026-12-22.";

// The app falls back to the visitor's zone when the model gives none.
const visitor = "America/Los_Angeles";
const alias: Record<string, string> = { PST: visitor, CET: "Europe/Berlin" };
const zone = (z?: string | null) => alias[z ?? ""] ?? z ?? visitor;

// [input, expected start time (null = none given), expected zone (default: the visitor's)]
const cases: [string, string | null, string?][] = [
	["5:45 on thursday 17th, climbing at aisle 19 sf", "5:45 PM"],
	["6:15 happy hour thursday at the Alley", "6:15 PM"],
	["10:30 brunch saturday at Plum", "10:30 AM"],
	["4:00 saturday, sunrise yoga", "4:00 AM"],
	["standup tomorrow 9:15", "9:15 AM"],
	["dinner with vicki wed 8:30", "8:30 PM"],
	["book club friday at Moe's Books", null],
	["jazz night friday 8pm PST at Yoshi's", "8:00 PM"],
	["jazz night friday 8pm at Yoshi's, Oakland", "8:00 PM"],
	[
		"gallery opening thursday 7pm at teamLab Planets, Toyosu, Tokyo",
		"7:00 PM",
		"Asia/Tokyo",
	],
	[
		"pub quiz friday 8pm at The Crown, Camden, London",
		"8:00 PM",
		"Europe/London",
	],
	["concert friday 9pm CET at Berghain, Berlin", "9:00 PM", "Europe/Berlin"],
];

// [input, expected repeating]: a stated date makes one event, a bare schedule repeats.
const repeats: [string, boolean][] = [
	[
		'{"title":"AMBIENT BIRD / ARI BROWN","description":"west oakland sound series: a weekly new music and experimental sound series every sunday","startDate":"2026-12-20","endDate":"2026-12-20","time":"19:30 - 21:30"}',
		false,
	],
	["Lake Merritt Run Club, every Tuesday at 7pm at the Pergola, Oakland", true],
	[
		"Beginner pottery wheel class at Clay Space Berkeley, Thursdays 6:30-8:30pm",
		true,
	],
];

const ask = async (text: string) => {
	const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
		method: "POST",
		headers: { Authorization: `Bearer ${key}` },
		body: JSON.stringify({
			model,
			max_tokens: 2048,
			messages: [
				{ role: "system", content: system },
				{ role: "user", content: text },
			],
		}),
	});
	const out = (await res.json()).choices?.[0]?.message?.content ?? "";
	try {
		return JSON.parse(out.replace(/^```(?:json)?|```$/gm, "").trim());
	} catch {
		return null;
	}
};

// Hours may come back zero-padded ("04:00 AM").
const norm = (t?: string | null) => t?.replace(/^0/, "") ?? null;

console.log(`${model} x${runs}`);
let failed = 0;
for (const [text, time, tz = visitor] of cases) {
	const got = await Promise.all(Array.from({ length: runs }, () => ask(text)));
	const ok = got.filter(
		(d) => d && norm(d.time?.start) === time && zone(d.timezone) === tz,
	).length;
	if (ok < runs) failed++;
	console.log(
		`${ok === runs ? "ok  " : "FAIL"} ${ok}/${runs}  ${text} -> ${time ?? "no time"}`,
	);
}
for (const [text, repeating] of repeats) {
	const got = await Promise.all(Array.from({ length: runs }, () => ask(text)));
	// As in ai-parser: a stated date overrides is_repeating.
	const ok = got.filter(
		(d) =>
			d && (d.is_repeating === true && d.date_stated !== true) === repeating,
	).length;
	if (ok < runs) failed++;
	console.log(
		`${ok === runs ? "ok  " : "FAIL"} ${ok}/${runs}  ${text.slice(0, 60)} -> ${repeating ? "repeating" : "one event"}`,
	);
}
process.exit(failed ? 1 : 0);
