import { v4 as uuidv4 } from "uuid";
import type { User as CommonUser } from "../../../common/types";
import { D1LinkService } from "../../services/links";
import {
	isValidEmojiPassword,
	isValidUsername,
	type ServerUser,
} from "../../utils/auth-utils";
import {
	addSessionClearCookie,
	createErrorResponse,
	createSuccessResponse,
	jsonResponse,
} from "../helpers";
import type { Router } from "../router";

interface UserCredentials {
	username: string;
	password: string;
}

interface AuthRouteDeps {
	router: Router;
	env: Env;
}

export const registerAuthRoutes = ({ router, env }: AuthRouteDeps) => {
	router.add(
		"POST",
		"/api/register",
		async ({ request }) => {
			try {
				const { username, password } =
					(await request.json()) as UserCredentials;

				if (!username || !password) {
					return jsonResponse(
						createErrorResponse(
							"Username and password are required",
							null,
							400,
						),
					);
				}
				if (!isValidUsername(username)) {
					return jsonResponse(
						createErrorResponse("Invalid username format.", null, 400),
					);
				}
				if (!isValidEmojiPassword(password)) {
					return jsonResponse(
						createErrorResponse("Invalid password format.", null, 400),
					);
				}

				const existingUser = await env.DB.prepare(
					"SELECT id FROM users WHERE username = ?",
				)
					.bind(username)
					.first();

				if (existingUser) {
					return jsonResponse(
						createErrorResponse("Username already taken", null, 409),
					);
				}

				const calendarToken = uuidv4();
				const userId = uuidv4();

				// Insert into D1
				await env.DB.prepare(
					"INSERT INTO users (id, username, password_text, calendar_token) VALUES (?, ?, ?, ?)",
				)
					.bind(userId, username, password, calendarToken)
					.run();

				// Create Session
				const sessionId = uuidv4();
				const expiresAt = new Date(
					Date.now() + 30 * 24 * 60 * 60 * 1000,
				).toISOString(); // 30 days
				await env.DB.prepare(
					"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
				)
					.bind(sessionId, userId, expiresAt)
					.run();

				const sessionUser: ServerUser = {
					id: userId,
					username: username,
					isAuthenticated: true,
				};

				const response = jsonResponse(createSuccessResponse(sessionUser));
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
				);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse("Registration failed", error));
			}
		},
		false,
	);

	router.add(
		"POST",
		"/api/login",
		async ({ request }) => {
			try {
				const { username, password } =
					(await request.json()) as UserCredentials;
				if (!username || !password) {
					return jsonResponse(
						createErrorResponse(
							"Username and password are required",
							null,
							400,
						),
					);
				}

				const storedUser = await env.DB.prepare(
					"SELECT id, username, password_text FROM users WHERE username = ?",
				)
					.bind(username)
					.first<any>();

				if (!storedUser || storedUser.password_text !== password) {
					return jsonResponse(
						createErrorResponse("Invalid credentials", null, 401),
					);
				}

				// Create Session
				const sessionId = uuidv4();
				const expiresAt = new Date(
					Date.now() + 30 * 24 * 60 * 60 * 1000,
				).toISOString(); // 30 days
				await env.DB.prepare(
					"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
				)
					.bind(sessionId, storedUser.id, expiresAt)
					.run();

				const sessionUser: ServerUser = {
					id: storedUser.id,
					username: storedUser.username,
					isAuthenticated: true,
				};

				const response = jsonResponse(createSuccessResponse(sessionUser));
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
				);
				return response;
			} catch (error) {
				return jsonResponse(createErrorResponse("Login failed", error));
			}
		},
		false,
	);

	router.add(
		"POST",
		"/api/logout",
		async ({ request }) => {
			const cookies = request.headers.get("Cookie") || "";
			const sessionId = cookies
				.split(";")
				.find((c) => c.trim().startsWith("happenings_session="))
				?.split("=")[1];

			if (sessionId) {
				await env.DB.prepare("DELETE FROM sessions WHERE id = ?")
					.bind(sessionId)
					.run();
			}

			const response = jsonResponse(createSuccessResponse({ success: true }));
			addSessionClearCookie(response);
			return response;
		},
		false,
	);

	router.add(
		"GET",
		"/api/me",
		async ({ user }) => {
			const clientUser: CommonUser = {
				username: user.username,
				isAuthenticated: user.isAuthenticated,
				id: user.id,
			};

			return jsonResponse(createSuccessResponse(clientUser));
		},
		true,
	);

	router.add(
		"DELETE",
		"/api/account",
		async ({ user }) => {
			try {
				const userLinks = D1LinkService.create(env, user);
				await userLinks.clearAll();
				await env.DB.prepare("DELETE FROM users WHERE id = ?")
					.bind(user.id)
					.run();

				const response = jsonResponse(createSuccessResponse({ success: true }));
				addSessionClearCookie(response);
				return response;
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to delete account", error),
				);
			}
		},
		true,
	);
};
