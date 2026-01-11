import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryDetails } from "../common/types";
import { D1LinkService } from "../src/services/links";
import { createMockD1 } from "./helpers/mock-d1";

describe("D1LinkService", () => {
	let service: D1LinkService;
	let mockDB: any;

	beforeEach(() => {
		vi.clearAllMocks();
	});

	const mockDetails: EntryDetails = {
		title: "Test Event",
		date: "tomorrow",
	};

	const mockUser = {
		id: "user-123",
		username: "test-user",
		isAuthenticated: true,
	};

	it("should return existing entry if link already exists", async () => {
		const existingEntry = {
			id: "existing-id",
			url: "https://example.com",
			details_json: JSON.stringify(mockDetails),
		};

		mockDB = createMockD1([existingEntry]);
		service = new D1LinkService(mockDB, mockUser);

		const result = await service.addLink("https://example.com", mockDetails);

		expect(result.id).toBe("existing-id");
		expect(mockDB.prepare).toHaveBeenCalledWith(
			expect.stringContaining("SELECT"),
		);
		// Should NOT call INSERT (run)
		const lastStmt = mockDB.prepare.mock.results[0].value;
		expect(lastStmt.run).not.toHaveBeenCalled();
	});

	it("should add new entry if link does not exist", async () => {
		// Mock first() to return null (no existing link)
		mockDB = createMockD1([]);
		service = new D1LinkService(mockDB, mockUser);

		const result = await service.addLink("https://new.com", mockDetails);

		expect(result.url).toBe("https://new.com");
		expect(mockDB.prepare).toHaveBeenCalledWith(
			expect.stringContaining("INSERT INTO happenings"),
		);
	});
});
