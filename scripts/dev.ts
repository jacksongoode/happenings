import { spawn, write, file } from "bun";
import { watch } from "node:fs";

const root = import.meta.dir + "/..";
const srcDir = `${root}/client`;
const distDir = `${root}/dist/client`;
const filesToWatch = ["index.html", "manifest.json"];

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

await syncAssets();

watch(srcDir, (event, filename) => {
	if (filename && filesToWatch.includes(filename)) {
		syncAssets();
	}
});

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
let shuttingDown = false;
const cleanup = async () => {
	if (shuttingDown) return;
	shuttingDown = true;

	for (const proc of processes) {
		proc.kill("SIGINT");
	}

	// Force exit after a short timeout in case child processes hang
	setTimeout(() => {
		process.exit(0);
	}, 2000).unref?.();

	try {
		await Promise.all(processes.map((p) => p.exited));
		process.exit(0);
	} catch {
		process.exit(1);
	}
};

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
