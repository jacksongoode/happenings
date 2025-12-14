import { describe, it, expect, vi, beforeEach } from "vitest";
import { KVLinkService } from "../src/services/links";
import type { KVNamespace } from "@cloudflare/workers-types";
import type { EntryDetails } from "../common/types";

// Mock KVNamespace
const mockKV: KVNamespace = {
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
    getWithMetadata: vi.fn(),
} as unknown as KVNamespace;

describe("KVLinkService", () => {
    let service: KVLinkService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new KVLinkService(mockKV);
    });

    const mockDetails: EntryDetails = {
        title: "Test Event",
        date: "tomorrow",
    };

    it("should return existing entry if link already exists", async () => {
        const existingEntry = {
            id: "existing-id",
            url: "https://example.com",
            details: mockDetails,
        };

        // Mock get to return an existing list containing our URL
        (mockKV.get as any).mockResolvedValue(JSON.stringify([existingEntry]));

        const result = await service.addLink("https://example.com", mockDetails);

        expect(result).toEqual(existingEntry);
        expect(mockKV.put).not.toHaveBeenCalled(); // Should not write if existing
    });

    it("should add new entry if link does not exist", async () => {
        // Mock get to return empty list
        (mockKV.get as any).mockResolvedValue(JSON.stringify([]));

        const result = await service.addLink("https://new.com", mockDetails);

        expect(result.url).toBe("https://new.com");
        expect(mockKV.put).toHaveBeenCalled();
    });
});
