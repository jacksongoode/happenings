import { describe, expect, it, vi } from "vitest";
import { RetriableError, retry } from "../common/utils/retry";

describe("retry", () => {
	it("should return the result of the function on the first attempt if it succeeds", async () => {
		const fn = vi.fn().mockResolvedValue("success");
		const result = await retry(fn, 3, 10);
		expect(fn).toHaveBeenCalledTimes(1);
		expect(result).toBe("success");
	});

	it("should retry the function and return the result if it eventually succeeds", async () => {
		const fn = vi
			.fn()
			.mockRejectedValueOnce(new RetriableError("failure"))
			.mockRejectedValueOnce(new RetriableError("failure"))
			.mockResolvedValue("success");

		const result = await retry(fn, 3, 10);
		expect(fn).toHaveBeenCalledTimes(3);
		expect(result).toBe("success");
	});

	it("should throw an error if the function fails on all attempts", async () => {
		const fn = vi.fn().mockRejectedValue(new RetriableError("failure"));
		await expect(retry(fn, 3, 10)).rejects.toThrow("failure");
		expect(fn).toHaveBeenCalledTimes(4);
	});

	it("should not retry if the error is not a RetriableError", async () => {
		const fn = vi.fn().mockRejectedValue(new Error("non-retriable"));
		await expect(retry(fn, 3, 10)).rejects.toThrow("non-retriable");
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it("should wait for the specified delay between retries", async () => {
		vi.useFakeTimers();
		try {
			const fn = vi
				.fn()
				.mockRejectedValueOnce(new RetriableError("failure"))
				.mockResolvedValue("success");
			const promise = retry(fn, 1, 50);
			await vi.advanceTimersByTimeAsync(50);
			await expect(promise).resolves.toBe("success");
			expect(fn).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});
});
