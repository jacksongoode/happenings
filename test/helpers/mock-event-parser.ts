import { EventParserService } from "../../src/services/ai-orchestrator";
import { ContentFetcherService } from "../../src/services/content-fetcher";
import { createMockKV } from "./mock-kv";

export const mockAiClient = {
	chat: {
		completions: {
			create: async () => ({ choices: [{ message: { content: "{}" } }] }),
		},
	},
};

export const mockR2Bucket = {
	put: async () => {},
	get: async () => null,
};

export function createTestContentFetcherService(
	kv = createMockKV(),
): ContentFetcherService {
	return new ContentFetcherService(
		kv,
		mockR2Bucket as any,
		"https://happenings.now",
		50000,
	);
}

export function createTestEventParserService(
	kv = createMockKV(),
): EventParserService {
	const fetcher = createTestContentFetcherService(kv);
	return new EventParserService(
		mockAiClient as any, // textClient
		mockAiClient as any, // visionClient
		kv, // kv
		mockR2Bucket as any, // imageBucket
		"https://happenings.now", // publicWorkerUrl
		50000, // maxContentLength
		"gpt-4o", // textModel
		"gpt-4o", // visionModel
		3, // retryCount
		fetcher, // fetcher
	);
}
