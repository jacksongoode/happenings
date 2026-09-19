/**
 * Bundle the client and inject <link rel="modulepreload"> for eager chunks
 * into dist/client/index.html (fetches start during HTML parsing; the module
 * script sits at the bottom of <body>). Eager = not reachable exclusively via
 * dynamic imports in the metafile. Runs after copy:client.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = "dist/client";
const build = await Bun.build({
	entrypoints: ["client/js/app.ts"],
	outdir: dir,
	splitting: true,
	format: "esm",
	minify: true,
	metafile: true,
});
if (!build.success) {
	console.error(build.logs);
	process.exit(1);
}

// Lazy modules = those reached only through dynamic-import edges (walk into
// lazy chunks too: emoji-picker is imported from auth).
const meta = build.metafile!;
const lazy = new Set<string>();
const queue = ["client/js/app.ts"];
while (queue.length) {
	for (const imp of meta.inputs[queue.shift()!]?.imports ?? []) {
		if (imp.kind !== "dynamic-import" || lazy.has(imp.path)) continue;
		lazy.add(imp.path);
		if (!imp.path.startsWith("./chunk-")) continue;
		for (const m of Object.keys(meta.outputs[imp.path]?.inputs ?? {})) {
			if (!lazy.has(m)) {
				lazy.add(m);
				queue.push(m);
			}
		}
	}
}

const preloads = Object.keys(meta.outputs)
	.filter(
		(out) =>
			out === "./app.js" ||
			Object.keys(meta.outputs[out].inputs).some((m) => !lazy.has(m)),
	)
	.sort();
const html = readFileSync(join(dir, "index.html"), "utf8");
const links = preloads
	.map(
		(name) => `\t\t<link rel="modulepreload" href="/${name.split("/").pop()}">`,
	)
	.join("\n");
writeFileSync(
	join(dir, "index.html"),
	html.replace("</head>", `${links}\n\t</head>`),
);
console.log(
	`Preloading ${preloads.length}: ${preloads.map((p) => p.split("/").pop()).join(", ")}`,
);
