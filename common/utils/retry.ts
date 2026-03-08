export class RetriableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "RetriableError";
	}
}

export async function retry<T>(
	fn: () => Promise<T>,
	retries = 2,
	delay = 250,
): Promise<T> {
	let lastError: Error | undefined;
	for (let i = 0; i <= retries; i++) {
		try {
			return await fn();
		} catch (err) {
			if (!(err instanceof RetriableError) || i === retries) throw err as Error;
			lastError = err as Error;
			await new Promise((r) => setTimeout(r, delay * (i + 1)));
		}
	}
	throw lastError;
}
