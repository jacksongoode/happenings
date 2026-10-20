import { describe, expect, it, vi } from "vitest";
import { isTextSource } from "../common/utils/url";
import { ValidationError } from "../src/api/helpers";
import {
	processSourceAndCreateEntry,
	toSourceInput,
} from "../src/utils/happenings";
import { createTestEventParserService } from "./helpers/mock-event-parser";

const AI_JSON = JSON.stringify({
	title: "Pottery Night",
	date: { type: "single", start: "2030-05-04" },
	time: { type: "single", start: "7:00 PM" },
});

describe("toSourceInput", () => {
	it("classifies text, page URLs and direct image URLs", () => {
		expect(toSourceInput({ text: "  Jazz Friday 8pm  " })).toEqual({
			type: "text",
			text: "Jazz Friday 8pm",
		});
		expect(toSourceInput({ url: "https://example.com/e" }).type).toBe("url");
		expect(toSourceInput({ url: "https://example.com/p.png" }).type).toBe(
			"directPhotoUrl",
		);
	});

	it("rejects empty text and missing input", () => {
		expect(() => toSourceInput({ text: "   " })).toThrow(ValidationError);
		expect(() => toSourceInput({})).toThrow(ValidationError);
	});
});

describe("text source pipeline", () => {
	const add = async (text: string) => {
		const parser = createTestEventParserService();
		const create = vi.fn(async () => ({
			choices: [{ message: { content: AI_JSON } }],
		}));
		(parser as any).textClient = { chat: { completions: { create } } };
		const links = {
			addLink: vi.fn(async (url, details) => ({ url, details })),
		};
		const entry: any = await processSourceAndCreateEntry(
			parser,
			links as any,
			{} as Env,
			{ type: "text", text },
			"https://happenings.now",
		);
		return { entry, create, links };
	};

	it("sends the text to the model and stores a content-hash identity", async () => {
		const { entry, create, links } = await add("Pottery night May 4th 7pm");

		expect((create.mock.calls[0] as any)[0].messages[1].content).toBe(
			"Pottery night May 4th 7pm",
		);
		expect(isTextSource(entry.url)).toBe(true);
		expect(entry.details.title).toBe("Pottery Night");
		// Identity is canonical, so it skips URL normalization.
		expect(links.addLink).toHaveBeenCalledWith(entry.url, entry.details, true);
	});

	it("gives identical text the same identity", async () => {
		const a = await add("Pottery night May 4th 7pm");
		const b = await add("Pottery night May 4th 7pm");
		const c = await add("Something else");
		expect(a.entry.url).toBe(b.entry.url);
		expect(a.entry.url).not.toBe(c.entry.url);
	});
});
