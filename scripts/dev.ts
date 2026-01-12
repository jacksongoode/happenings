import { spawn, write, file } from "bun";
import { watch } from "node:fs";

console.log("🚀 Starting Happenings Dev Environment...");

const root = import.meta.dir + "/..";
const srcDir = `${root}/client`;
const distDir = `${root}/dist/client`;
const filesToWatch = ["index.html", "manifest.json"];

/**
 * High-performance asset sync using Bun.file and Bun.write.
 */
async function syncAssets() {
	for (const fileName of filesToWatch) {
		try {
			await write(`${distDir}/${fileName}`, file(`${srcDir}/${fileName}`));
		} catch (e) {
			console.error(`Failed to copy ${fileName}:`, e);
		}
	}
	console.log(`[${new Date().toLocaleTimeString()}] ✅ Client assets synced`);
}

// Initial sync
await syncAssets();

/**
 * Watch for changes in the client directory.
 * Bun's node:fs watch implementation is highly optimized and uses native OS events.
 */
watch(srcDir, (event, filename) => {
	if (filename && filesToWatch.includes(filename)) {
		syncAssets();
	}
});

/**
 * Spawn long-running processes.
 * We use Bun.spawn for native performance and better process management.
 */
const processes = [
	spawn(
		[
			"bunx",
			"@tailwindcss/cli",
			"-i",
			"./client/styles/main.css",
			"-o",
			"./dist/client/styles.css",
			"--watch",
		],
		{
			stdout: "inherit",
			stderr: "inherit",
		},
	),
	spawn(
		[
			"bun",
			"build",
			"./client/js/app.ts",
			"--watch",
			"--splitting",
			"--outdir=./dist/client",
			"--format=esm",
		],
		{
			stdout: "inherit",
			stderr: "inherit",
		},
	),
	spawn(["wrangler", "dev", "--show-interactive-dev-session=false"], {
		stdout: "inherit",
		stderr: "inherit",
	}),
];

// Handle termination
process.on("SIGINT", () => {
	for (const proc of processes) proc.kill();
});
