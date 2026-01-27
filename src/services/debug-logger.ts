import type { KVNamespace } from "@cloudflare/workers-types";

export interface DebugInfo {
	url: string;
	parser?: string;
	image?: string;
	originalSize: number;
	processedSize: number;
	originalContent: string | Record<string, any>;
	processedContent: string;
	aiResponse?: string;
	parsedResponse?: unknown;
	performance?: {
		total?: number;
		fetch?: number;
		process?: number;
		ai?: number;
		[key: string]: number | undefined;
	};
}

export class DebugLogger {
	constructor(private kv: KVNamespace) {}

	async createDebugSession(
		info: Omit<DebugInfo, "aiResponse" | "parsedResponse">,
		baseUrl?: string,
	): Promise<string> {
		try {
			const filename = this.buildFilename(info.url);
			const html = this.buildHtml({ ...info }, "processing");
			await this.kv.put(this.kvKey(filename), html, { expirationTtl: 86400 });

			const path = this.buildPath(filename);
			const finalUrl = baseUrl ? this.join(baseUrl, path) : path;
			DebugLogger.log(finalUrl);
			return finalUrl;
		} catch (err) {
			console.warn("DebugLogger.createDebugSession failed:", err);
			return "";
		}
	}

	async updateDebugSession(debugUrl: string, info: DebugInfo): Promise<void> {
		if (!debugUrl) return;
		const filename = this.extractFilename(debugUrl);
		if (!filename) return;
		try {
			const html = this.buildHtml(info, "complete");
			await this.kv.put(this.kvKey(filename), html, { expirationTtl: 86400 });
		} catch (err) {
			console.warn("DebugLogger.updateDebugSession failed:", err);
		}
	}

	private buildFilename(url: string): string {
		const hash = btoa(url).replace(/[/+=]/g, "_").slice(0, 24);
		return `debug-${hash}-${Date.now()}.html`;
	}

	private kvKey(filename: string) {
		return `debug:${filename}`;
	}

	private buildPath(filename: string) {
		return `/api/debug/content/${filename}`;
	}

	private extractFilename(u: string): string | null {
		try {
			const part = u.split("/").pop();
			return part ? part.split("?")[0] : null;
		} catch {
			return null;
		}
	}

	private join(base: string, path: string): string {
		return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}`;
	}

	private esc(v: unknown): string {
		if (v == null) return "";
		return String(v)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;");
	}

	private prettyJson(v: unknown): string {
		try {
			return this.esc(JSON.stringify(v, null, 2));
		} catch {
			return this.esc(String(v));
		}
	}

	private buildHtml(info: DebugInfo, state: "processing" | "complete"): string {
		const {
			url,
			parser,
			image,
			originalSize,
			processedSize,
			originalContent,
			processedContent,
			aiResponse,
			parsedResponse,
			performance,
		} = info;

		const showAI = state === "complete" && aiResponse;
		const now = new Date().toISOString();

		const perfHtml = performance
			? `<div class="meta" style="border-top: 1px solid var(--border); background: var(--bg);">
				<span class="label">Total</span><span>${performance.total?.toFixed(0)}ms</span>
				${performance.fetch ? `<span class="label">Fetch</span><span>${performance.fetch.toFixed(0)}ms</span>` : ""}
				${performance.process ? `<span class="label">Process</span><span>${performance.process.toFixed(0)}ms</span>` : ""}
				${performance.ai ? `<span class="label">AI</span><span>${performance.ai.toFixed(0)}ms</span>` : ""}
				${Object.entries(performance)
					.filter(([k]) => !["total", "fetch", "process", "ai"].includes(k))
					.map(
						([k, v]) =>
							`<span class="label">${k}</span><span>${v?.toFixed(0)}ms</span>`,
					)
					.join("")}
			</div>`
			: "";

		return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="debug-status" content="${state}" />
<title>Debug: ${this.esc(url)}</title>
<style>
:root {
	--bg: #fafafa;
	--bg-alt: #ffffff;
	--fg: #1f1f1f;
	--fg-muted: #555;
	--border: #e2e2e2;
	--accent: #2563eb;
	--code-bg: #f4f4f5;
	--pending: #d97706;
	--ok: #15803d;
	--radius: 6px;
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", Roboto, sans-serif;
	font-size: 16px;
	line-height: 1.5;
}
@media (prefers-color-scheme: dark) {
	:root {
		--bg: #111;
		--bg-alt: #1c1c1c;
		--fg: #f2f2f2;
		--fg-muted: #bbb;
		--border: #333;
		--code-bg: #1e1e1e;
		--accent: #3b82f6;
	}
}
body {
	margin: 0;
	background: var(--bg);
	color: var(--fg);
	-webkit-font-smoothing: antialiased;
}
header {
	padding: 1rem 1.25rem;
	background: var(--bg-alt);
	border-bottom: 1px solid var(--border);
	display: flex;
	flex-direction: column;
	gap: .25rem;
}
h1 {
	margin: 0;
	font-size: 1rem;
	font-weight: 600;
}
small { color: var(--fg-muted); }
main {
	padding: 1rem clamp(.75rem, 2vw, 1.25rem) 2rem;
	max-width: 960px;
	margin: 0 auto;
}
section {
	margin: 1rem 0;
	border: 1px solid var(--border);
	background: var(--bg-alt);
	border-radius: var(--radius);
	overflow: hidden;
}
section > h2 {
	margin: 0;
	padding: .65rem .9rem;
	font-size: 0.9rem;
	letter-spacing: .05em;
	font-weight: 600;
	text-transform: uppercase;
	color: var(--fg-muted);
	border-bottom: 1px solid var(--border);
	display: flex;
	align-items: center;
	gap: .5rem;
}
.meta {
	display: grid;
	grid-template-columns: max-content 1fr;
	gap: .4rem .75rem;
	padding: .85rem .9rem;
	font-size: 1rem;
}
.meta span.label { font-weight: 500; color: var(--fg-muted); }
pre {
	margin: 0;
	padding: .75rem .9rem;
	overflow-x: auto;
	white-space: pre-wrap;
	word-break: break-word;
	background: var(--code-bg);
	font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
	font-size: 0.8rem;
	line-height: 1.3;
}
.status-pill {
	font-size: .6rem;
	padding: .25rem .5rem;
	border-radius: 999px;
	background: var(--code-bg);
	color: var(--fg-muted);
}
.status-pill.pending { color: var(--pending); }
.status-pill.complete { color: var(--ok); }
details {
	border-top: 1px solid var(--border);
}
details summary {
	cursor: pointer;
	list-style: none;
	padding: .55rem .9rem;
	font-size: .7rem;
	font-weight: 500;
	letter-spacing: .03em;
	text-transform: uppercase;
	color: var(--fg-muted);
	background: var(--bg-alt);
	display: flex;
	align-items: center;
	gap: .5rem;
}
details[open] summary { background: var(--bg); }
details summary::-webkit-details-marker { display: none; }
.badge {
	display: inline-block;
	padding: .15rem .4rem;
	border-radius: 4px;
	background: var(--code-bg);
	font-size: .55rem;
	font-weight: 500;
	letter-spacing: .05em;
	text-transform: uppercase;
	color: var(--fg-muted);
}
.flex { display: inline-flex; align-items: center; gap: .4rem; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
summary, h1, h2 {
	filter: grayscale(1);
}
</style>
<header data-debug-state="${state}">
	<h1>🛠 Debug ${state === "processing" ? "(processing)" : ""} — <span class="url">${this.esc(url)}</span></h1>
	<small class="flex">
		<span class="status-pill ${state}">${state}</span>
		<span>${now}</span>
	</small>
</header>
<main>
	<section>
		<details open>
			<summary>ℹ️ Info</summary>
			<div class="meta">
				<span class="label">URL</span><span>${this.esc(url)}</span>
				<span class="label">Parser</span><span>${this.esc(parser || "—")}</span>
				<span class="label">Image</span><span>${this.esc(image || "—")}</span>
				<span class="label">Original Size</span><span>${originalSize} chars</span>
				<span class="label">Processed Size</span><span>${processedSize} chars</span>
			</div>
			${perfHtml}
		</details>
	</section>
	<section>
		<details>
			<summary>📄 Original Raw Content</summary>
			<pre>${
				typeof originalContent === "string"
					? this.esc(originalContent)
					: this.prettyJson(originalContent)
			}</pre>
		</details>
	</section>
	<section>
		<details open>
			<summary>🧪 Processed Content</summary>
			<pre>${this.esc(processedContent)}</pre>
		</details>
	</section>
	<section>
		<h2>🤖 AI</h2>
		${
			showAI
				? `<details open>
			<summary><span>Raw Response</span><span class="badge">raw</span></summary>
			<pre>${this.esc(aiResponse || "")}</pre>
		</details>
		<details open>
			<summary><span>Parsed Response</span><span class="badge">parsed</span></summary>
			<pre>${this.prettyJson(parsedResponse)}</pre>
		</details>`
				: `<pre>Waiting for AI response...</pre>`
		}
	</section>
</main>
</html>`;
	}

	static log(url: string) {
		if (url) console.log("🔍 Debug:", url);
	}
}
