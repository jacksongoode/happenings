import type { KVNamespace } from "@cloudflare/workers-types";

export interface DebugInfo {
	url: string;
	parser?: string;
	image?: string | null;
	originalSize: number;
	processedSize: number;
	originalContent: string | Record<string, any>;
	processedContent: string;
	aiResponse?: string;
	parsedResponse?: any;
}

/**
 * Debug utility for AI parsing operations.
 * Provides clean logging and HTML debug page generation.
 */
export class DebugLogger {
	constructor(private kv: KVNamespace) {}

	/**
	 * Creates a debug session and returns the debug URL.
	 * Call this before AI processing to set up the initial debug page.
	 */
	async createDebugSession(
		info: Omit<DebugInfo, "aiResponse" | "parsedResponse">,
	): Promise<string> {
		const urlHash = btoa(info.url).replace(/[/+=]/g, "_").slice(0, 30);
		const timestamp = Date.now();
		const filename = `debug-${urlHash}-${timestamp}.html`;

		const debugContent = this.generateDebugHTML(info, filename, "processing");

		try {
			await this.kv.put(`debug:${filename}`, debugContent, {
				expirationTtl: 86400,
			});
			const debugUrl = `http://localhost:8787/api/debug/content/${filename}`;
			console.log(`🔍 Debug: ${debugUrl}`);
			return debugUrl;
		} catch (error) {
			console.warn("Failed to save debug content:", error);
			return "";
		}
	}

	/**
	 * Updates the debug session with AI response data.
	 * Call this after AI processing to add the response information.
	 */
	async updateDebugSession(debugUrl: string, info: DebugInfo): Promise<void> {
		if (!debugUrl) return;

		const filename = debugUrl.split("/").pop();
		if (!filename) return;

		const debugContent = this.generateDebugHTML(info, filename, "complete");

		try {
			await this.kv.put(`debug:${filename}`, debugContent, {
				expirationTtl: 86400,
			});
		} catch (error) {
			console.warn("Failed to update debug content:", error);
		}
	}

	/**
	 * Generates the HTML content for the debug page.
	 */
	private generateDebugHTML(
		info: DebugInfo,
		_filename: string,
		status: "processing" | "complete",
	): string {
		const isProcessing = status === "processing";
		const title = isProcessing ? "Query Result (failed)" : "Query Result";

		return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Debug query: ${info.url}</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', monospace; margin: 0; background: #f5f5f5; }
        .header { background: #2d3748; color: white; padding: 20px; }
        .container { max-width: 1200px; margin: 0 auto; padding: 20px; }
        .section { background: white; margin: 20px 0; padding: 20px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .section h3 { margin: 0 0 15px 0; color: #2d3748; border-bottom: 2px solid #e2e8f0; padding-bottom: 10px; }
        pre { background: #f7fafc; padding: 15px; border-radius: 4px; overflow-x: auto; white-space: pre-wrap; word-wrap: break-word; border-left: 4px solid #4299e1; }
        .metadata { display: grid; grid-template-columns: 200px 1fr; gap: 10px; margin-bottom: 20px; }
        .meta-label { font-weight: bold; color: #4a5568; }
        .meta-value { color: #2d3748; }
        .success { border-left-color: #48bb78; }
        .pending { border-left-color: #ed8936; }
        .error { border-left-color: #f56565; }
    </style>
</head>
<body>
    <div class="header">
        <h1>${title}</h1>
        <p>Generated: ${new Date().toLocaleString()}</p>
    </div>
    <div class="container">
        <div class="section">
            <h3>Request Info</h3>
            <div class="metadata">
                <span class="meta-label">URL:</span><span class="meta-value">${info.url}</span>
                <span class="meta-label">Parser:</span><span class="meta-value">${info.parser || "None"}</span>
                <span class="meta-label">Image:</span><span class="meta-value">${info.image || "None"}</span>
                <span class="meta-label">Original Size:</span><span class="meta-value">${info.originalSize} chars</span>
                <span class="meta-label">Processed Size:</span><span class="meta-value">${info.processedSize} chars</span>
            </div>
        </div>
        
        ${
					!isProcessing && info.aiResponse
						? `
        <div class="section">
            <h3>AI Response (Raw)</h3>
            <pre class="success">${this.escapeHtml(info.aiResponse)}</pre>
        </div>

        <div class="section">
            <h3>AI Response (Parsed)</h3>
            <pre class="success">${this.escapeHtml(JSON.stringify(info.parsedResponse, null, 2))}</pre>
        </div>
        `
						: `
        <div class="section">
            <h3>AI Response</h3>
            <pre class="pending">Processing... Check console for updates.</pre>
        </div>
        `
				}
        
        <div class="section">
            <h3>Original HTML</h3>
            <pre>${this.escapeHtml(typeof info.originalContent === "string" ? info.originalContent : JSON.stringify(info.originalContent, null, 2))}</pre>
        </div>

        <div class="section">
            <h3>Processed Content (Sent to AI)</h3>
            <pre class="${isProcessing ? "pending" : ""}">${this.escapeHtml(info.processedContent)}</pre>
        </div>
    </div>
</body>
</html>`;
	}

	/**
	 * Escapes HTML characters for safe display.
	 */
	private escapeHtml(text: string): string {
		return text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
	}

	/**
	 * Simple console logger that outputs a clean debug URL.
	 */
	static logDebugUrl(url: string): void {
		if (url) {
			console.log(`🔍 Debug: ${url}`);
		}
	}
}
