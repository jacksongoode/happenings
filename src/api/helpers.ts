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
