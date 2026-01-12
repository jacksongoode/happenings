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

	return c.json(createErrorResponse(defaultMessage, error, status), status);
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
