import type { KVNamespace } from "@cloudflare/workers-types";
import debugTemplate from "./debug-template.txt?raw";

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
	constructor(
		private kv: KVNamespace,
		private userId?: string,
	) {}

	/** Stores the page for a day and returns its URL, or "" if it could not be stored. */
	async save(info: DebugInfo, baseUrl?: string): Promise<string> {
		try {
			const filename = this.buildFilename(info.url);
			const html = this.buildHtml(info);
			await this.kv.put(this.kvKey(filename), html, { expirationTtl: 86400 });

			const path = this.buildPath(filename);
			const finalUrl = baseUrl ? this.join(baseUrl, path) : path;
			DebugLogger.log(finalUrl);
			return finalUrl;
		} catch (err) {
			console.warn("DebugLogger.save failed:", err);
			return "";
		}
	}

	private buildFilename(url: string): string {
		const hash = btoa(url).replace(/[/+=]/g, "_").slice(0, 24);
		return `debug-${hash}-${Date.now()}.html`;
	}

	private kvKey(filename: string) {
		return `debug:${this.userId ?? "anonymous"}:${filename}`;
	}

	/** Read a debug page, scoped to the owner so other users can't retrieve it. */
	async getContent(filename: string): Promise<string | null> {
		try {
			return await this.kv.get(this.kvKey(filename));
		} catch (error) {
			console.error("Failed to retrieve debug content:", error);
			return null;
		}
	}

	private buildPath(filename: string) {
		return `/api/debug/content/${filename}`;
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

	private buildPerfHtml(performance: DebugInfo["performance"]): string {
		if (!performance) return "";
		const row = (label: string, value?: number) =>
			`<span class="label">${label}</span><span>${value?.toFixed(0)}ms</span>`;
		const extras = Object.entries(performance)
			.filter(([k]) => !["total", "fetch", "process", "ai"].includes(k))
			.map(([k, v]) => row(k, v))
			.join("");
		return `<div class="meta" style="border-top:1px solid var(--border);background:var(--bg);">${row("Total", performance.total)}${performance.fetch ? row("Fetch", performance.fetch) : ""}${performance.process ? row("Process", performance.process) : ""}${performance.ai ? row("AI", performance.ai) : ""}${extras}</div>`;
	}

	private buildAiSection(aiResponse: string, parsedResponse: unknown): string {
		return `<details open>
			<summary><span>Raw Response</span><span class="badge">raw</span></summary>
			<pre>${this.esc(aiResponse)}</pre>
		</details>
		<details open>
			<summary><span>Parsed Response</span><span class="badge">parsed</span></summary>
			<pre>${this.prettyJson(parsedResponse)}</pre>
		</details>`;
	}

	private buildHtml(info: DebugInfo): string {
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

		const values: Record<string, string> = {
			URL: this.esc(url),
			NOW: new Date().toISOString(),
			PARSER: this.esc(parser || "—"),
			IMAGE: this.esc(image || "—"),
			ORIGINAL_SIZE: String(originalSize),
			PROCESSED_SIZE: String(processedSize),
			PERF: this.buildPerfHtml(performance),
			ORIGINAL_CONTENT:
				typeof originalContent === "string"
					? this.esc(originalContent)
					: this.prettyJson(originalContent),
			PROCESSED_CONTENT: this.esc(processedContent),
			AI_SECTION: aiResponse
				? this.buildAiSection(aiResponse, parsedResponse)
				: "",
		};

		// Single pass so escaped values can never be re-interpreted as placeholders.
		return debugTemplate.replace(
			/\{\{(\w+)\}\}/g,
			(_, key: string) => values[key] ?? "",
		);
	}

	static log(url: string) {
		if (url) console.log("🔍 Debug:", url);
	}
}
