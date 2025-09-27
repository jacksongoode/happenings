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

export const corsHeaders = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET,POST,DELETE,PATCH,OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type",
};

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

export const createResponse = (
	body: string | null | ArrayBuffer,
	status = 200,
	contentType = "application/json",
	extraHeaders: Record<string, string> = {},
) =>
	new Response(body, {
		status,
		headers: {
			...corsHeaders,
			...(contentType && { "Content-Type": contentType }),
			...extraHeaders,
		},
	});

interface JsonResponseOptions {
	headers?: Record<string, string>;
	status?: number;
}

export const jsonResponse = <T>(
	response: ApiResponse<T>,
	options: JsonResponseOptions = {},
) =>
	createResponse(
		JSON.stringify(response),
		options.status ?? ("status" in response ? response.status : 200),
		"application/json",
		options.headers ?? {},
	);

export const addSessionClearCookie = (response: Response): void => {
	response.headers.set(
		"Set-Cookie",
		"happenings_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
	);
};
import { corsHeaders as originalCors } from "../api.helpers";
