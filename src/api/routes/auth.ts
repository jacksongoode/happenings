import type { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { v4 as uuidv4 } from "uuid";
import { D1LinkService } from "../../services/links";
import {
	isValidEmojiPassword,
	isValidUsername,
	type ServerUser,
} from "../../utils/auth-utils";
import { createErrorResponse, createSuccessResponse } from "../helpers";

export const registerAuthRoutes = (
	api: Hono<{ Bindings: Env; Variables: { user: ServerUser } }>,
) => {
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

			const calendarToken = uuidv4();
			const userId = uuidv4();

			await c.env.DB.prepare(
				"INSERT INTO users (id, username, password_text, calendar_token) VALUES (?, ?, ?, ?)",
			)
				.bind(userId, username, password, calendarToken)
				.run();

			const sessionId = uuidv4();
			const expiresAt = new Date(
				Date.now() + 30 * 24 * 60 * 60 * 1000,
			).toISOString();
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
			);
		} catch (error) {
			return c.json(createErrorResponse("Registration failed", error), 500);
		}
	});

	api.post("/login", async (c) => {
		try {
			const { username, password } = await c.req.json();
			if (!username || !password) {
				return c.json(
					createErrorResponse("Username and password are required", null, 400),
					400,
				);
			}

			const storedUser = await c.env.DB.prepare(
				"SELECT id, username, password_text FROM users WHERE username = ?",
			)
				.bind(username)
				.first<any>();

			if (!storedUser || storedUser.password_text !== password) {
				return c.json(
					createErrorResponse("Invalid credentials", null, 401),
					401,
				);
			}

			const sessionId = uuidv4();
			const expiresAt = new Date(
				Date.now() + 30 * 24 * 60 * 60 * 1000,
			).toISOString();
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
			);
		} catch (error) {
			return c.json(createErrorResponse("Login failed", error), 500);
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
		return c.json(createSuccessResponse({ success: true }));
	});

	api.get("/me", async (c) => {
		const user = c.get("user");
		return c.json(
			createSuccessResponse({
				username: user.username,
				isAuthenticated: user.isAuthenticated,
				id: user.id,
			}),
		);
	});

	api.delete("/account", async (c) => {
		const user = c.get("user");
		try {
			const userLinks = D1LinkService.create(c.env, user);
			await userLinks.clearAll();
			await c.env.DB.prepare("DELETE FROM users WHERE id = ?")
				.bind(user.id)
				.run();
			setCookie(c, "happenings_session", "", { path: "/", maxAge: 0 });
			return c.json(createSuccessResponse({ success: true }));
		} catch (error) {
			return c.json(
				createErrorResponse("Failed to delete account", error),
				500,
			);
		}
	});
};
