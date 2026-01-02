import type {
	D1Database,
	D1PreparedStatement,
} from "@cloudflare/workers-types";
import { vi } from "vitest";

export function createMockD1(results: any[] = []): D1Database {
	const prepare = (_query: string) => {
		const stmt = {
			bind: vi.fn().mockReturnThis(),
			first: vi.fn().mockImplementation(async () => results[0] || null),
			all: vi.fn().mockImplementation(async () => ({ results })),
			run: vi.fn().mockImplementation(async () => ({
				success: true,
				meta: { changes: 1 },
			})),
			raw: vi.fn().mockResolvedValue([]),
		} as unknown as D1PreparedStatement;
		return stmt;
	};

	return {
		prepare: vi.fn().mockImplementation(prepare),
		batch: vi.fn().mockResolvedValue([]),
		exec: vi.fn().mockResolvedValue({ count: 0, duration: 0 }),
		dump: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
	} as unknown as D1Database;
}
