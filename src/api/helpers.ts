export interface ApiErrorDetails {
	message: string;
	details?: string;
}

export interface ApiError {
	success: false;
	error: ApiErrorDetails;
	status: number;
}

export interface ApiSuccess<T> {
	success: true;
	data: T;
}

export type ApiResponse<T> = ApiError | ApiSuccess<T>;

export class ValidationError extends Error {
	status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "ValidationError";
		this.status = status;
	}
}

export const createErrorResponse = (
	message: string,
	error: unknown,
	status = 500,
): ApiError => {
	console.error(`${message}:`, error instanceof Error ? error.stack : error);
	return {
		success: false,
		error: {
			message,
			details:
				error instanceof Error
					? `${error.name}: ${error.message}`
					: "Unknown error",
		},
		status,
	};
};

export const createSuccessResponse = <T>(data: T): ApiSuccess<T> => ({
	success: true,
	data,
});

/**
 * Error response ready to return, so routes don't repeat createErrorResponse
 * alongside the matching status.
 */
export const respondError = (
	c: { json: (body: unknown, status: number) => Response },
	message: string,
	status = 500,
	error: unknown = null,
) => c.json(createErrorResponse(message, error, status), status);

/**
 * Standardized API error handler to reduce boilerplate in routes.
 */
export const handleApiError = (
	c: any,
	error: unknown,
	defaultMessage: string,
) => {
	const errorMessage = error instanceof Error ? error.message : String(error);
	let status = 500;

	if (error instanceof ValidationError) {
		status = error.status;
	} else if (errorMessage === "Link already exists") {
		status = 409;
		defaultMessage =
			"This content appears to be a duplicate or already exists.";
	} else if (errorMessage.toLowerCase().includes("not found")) {
		status = 404;
	}

	return respondError(c, defaultMessage, status, error);
};

/**
 * Standardized non-caching headers for sensitive or dynamic API responses.
 */
export const NO_CACHE_HEADERS = {
	"Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
	Pragma: "no-cache",
	Expires: "0",
	"Surrogate-Control": "no-store",
};

/**
 * Resolves the request origin for building absolute URLs (images, favicon).
 * Prefers explicit headers over the request URL, with a localhost fallback
 * for local development where wrangler spoofs the production origin.
 */
export const resolveRequestOrigin = (c: {
	req: { url: string; header: (name: string) => string | undefined };
}): string => {
	const urlObj = new URL(c.req.url);
	const originHeader = c.req.header("origin");
	const refererHeader = c.req.header("referer");
	const host = c.req.header("host");

	let requestOrigin = urlObj.origin;
	if (originHeader) {
		requestOrigin = originHeader;
	} else if (refererHeader) {
		requestOrigin = new URL(refererHeader).origin;
	} else if (host) {
		requestOrigin = `${urlObj.protocol}//${host}`;
	}

	// In local dev, wrangler spoofing can make origin look like production
	if (urlObj.protocol === "http:" && !requestOrigin.includes("localhost")) {
		requestOrigin = "http://localhost:8787";
	}

	return requestOrigin;
};
