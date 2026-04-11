import type { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { D1LinkService } from "../../services/links";
import {
	createSession,
	hashPassword,
	isValidEmojiPassword,
	isValidUsername,
	isSecure,
	SESSION_MAX_AGE,
	verifyPassword,
} from "../../utils/auth";
import {
	createErrorResponse,
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
} from "../helpers";
import type { AuthenticatedEnv, HonoEnv } from "../index";

const setSessionCookie = (c: any, sessionId: string) => {
	setCookie(c, "happenings_session", sessionId, {
		path: "/",
		httpOnly: true,
		sameSite: "Lax",
		secure: isSecure(c.req.url),
		maxAge: SESSION_MAX_AGE,
	});
};

const clearSessionCookie = (c: any) => {
	setCookie(c, "happenings_session", "", { path: "/", maxAge: 0 });
};

export const registerAuthRoutes = (api: Hono<HonoEnv>) => {
	api.post("/register", async (c) => {
		try {
			const { username, password } = await c.req.json();

			if (!username || !password) {
				return c.json(
					createErrorResponse("Username and password are required", null, 400),
					400,
				);
			}
			if (!isValidUsername(username)) {
				return c.json(
					createErrorResponse("Invalid username format.", null, 400),
					400,
				);
			}
			if (!isValidEmojiPassword(password)) {
				return c.json(
					createErrorResponse("Invalid password format.", null, 400),
					400,
				);
			}

			const existingUser = await c.env.DB.prepare(
				"SELECT id FROM users WHERE username = ?",
			)
				.bind(username)
				.first();
			if (existingUser) {
				return c.json(
					createErrorResponse("Username already taken", null, 409),
					409,
				);
			}

			const userId = crypto.randomUUID();
			const hashedPassword = await hashPassword(password);
			await c.env.DB.prepare(
				"INSERT INTO users (id, username, password_hash, calendar_token) VALUES (?, ?, ?, ?)",
			)
				.bind(userId, username, hashedPassword, crypto.randomUUID())
				.run();

			const { sessionId } = await createSession(c.env.DB as any, userId);
			setSessionCookie(c, sessionId);

			return c.json(
				createSuccessResponse({ id: userId, username, isAuthenticated: true }),
				200,
				NO_CACHE_HEADERS,
			);
		} catch (error) {
			return handleApiError(c, error, "Registration failed");
		}
	});

	api.post("/login", async (c) => {
		try {
			const { username, password } = await c.req.json();
			const storedUser = await c.env.DB.prepare(
				"SELECT id, username, password_hash FROM users WHERE username = ?",
			)
				.bind(username)
				.first<any>();

			if (!storedUser || !storedUser.password_hash) {
				return c.json(
					createErrorResponse("Invalid credentials", null, 401),
					401,
				);
			}

			const isValid = await verifyPassword(password, storedUser.password_hash);

			if (!isValid) {
				return c.json(
					createErrorResponse("Invalid credentials", null, 401),
					401,
				);
			}

			const { sessionId } = await createSession(c.env.DB as any, storedUser.id);
			setSessionCookie(c, sessionId);

			return c.json(
				createSuccessResponse({
					id: storedUser.id,
					username: storedUser.username,
					isAuthenticated: true,
				}),
				200,
				NO_CACHE_HEADERS,
			);
		} catch (error) {
			return handleApiError(c, error, "Login failed");
		}
	});

	api.post("/logout", async (c) => {
		const sessionId = getCookie(c, "happenings_session");
		if (sessionId) {
			await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?")
				.bind(sessionId)
				.run();
		}
		clearSessionCookie(c);
		return c.json(
			createSuccessResponse({ success: true }),
			200,
			NO_CACHE_HEADERS,
		);
	});

	const authApi = api as any as Hono<AuthenticatedEnv>;

	authApi.get("/me", async (c) => {
		const user = c.get("user");
		return c.json(
			createSuccessResponse({
				username: user.username,
				isAuthenticated: true,
				id: user.id,
			}),
			200,
			NO_CACHE_HEADERS,
		);
	});

	authApi.delete("/account", async (c) => {
		const user = c.get("user");

		try {
			await D1LinkService.create(c.env, user).clearAll();
			await c.env.DB.prepare("DELETE FROM users WHERE id = ?")
				.bind(user.id)
				.run();
			clearSessionCookie(c);
			return c.json(createSuccessResponse({ success: true }));
		} catch (error) {
			return handleApiError(c, error, "Failed to delete account");
		}
	});
};
