import { EventParserService } from "../../src/services/ai";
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

export function createTestEventParserService(
	kv = createMockKV(),
): EventParserService {
	return new EventParserService(
		"openai", // provider
		mockAiClient as any, // textClient
		mockAiClient as any, // visionClient
		kv, // kv
		mockR2Bucket as any, // imageBucket
		"https://happenings.now", // publicWorkerUrl
		50000, // maxContentLength
		"gpt-4o", // textModel
		"gpt-4o", // visionModel
		3, // retryCount
	);
}
