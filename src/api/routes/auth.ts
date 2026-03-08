import type { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { D1LinkService } from "../../services/links";
import {
	hashPassword,
	isValidEmojiPassword,
	isValidUsername,
	verifyPassword,
} from "../../utils/auth-utils";
import {
	createErrorResponse,
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
} from "../helpers";
import type { AuthenticatedEnv, HonoEnv } from "../index";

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

			const sessionId = crypto.randomUUID();
			const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
				.toISOString()
				.replace("T", " ")
				.substring(0, 19);
			await c.env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
			)
				.bind(sessionId, userId, expiresAt)
				.run();

			setCookie(c, "happenings_session", sessionId, {
				path: "/",
				httpOnly: true,
				sameSite: "Lax",
				maxAge: 2592000,
			});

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

			const sessionId = crypto.randomUUID();
			const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
				.toISOString()
				.replace("T", " ")
				.substring(0, 19);
			await c.env.DB.prepare(
				"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
			)
				.bind(sessionId, storedUser.id, expiresAt)
				.run();

			setCookie(c, "happenings_session", sessionId, {
				path: "/",
				httpOnly: true,
				sameSite: "Lax",
				maxAge: 2592000,
			});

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
		setCookie(c, "happenings_session", "", { path: "/", maxAge: 0 });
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
			setCookie(c, "happenings_session", "", { path: "/", maxAge: 0 });
			return c.json(createSuccessResponse({ success: true }));
		} catch (error) {
			return handleApiError(c, error, "Failed to delete account");
		}
	});
};
