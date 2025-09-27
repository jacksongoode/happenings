import { v4 as uuidv4 } from "uuid";
import type { User as CommonUser } from "../../../common/types";
import { Router } from "../router";
import {
	addSessionClearCookie,
	createErrorResponse,
	createSuccessResponse,
	jsonResponse,
} from "../helpers";
import {
	createSessionValue,
	isValidEmojiPassword,
	isValidUsername,
	type ServerUser,
} from "../../utils/auth-utils";
import type { KVLinkService } from "../../services/links";

interface UserCredentials {
	username: string;
	password: string;
}

interface AuthRouteDeps {
	router: Router;
	env: Env;
	linksService: KVLinkService;
}

export const registerAuthRoutes = ({
	router,
	env,
	linksService,
}: AuthRouteDeps) => {
	router.add(
		"POST",
		"/api/register",
		async (request) => {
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

				const userKey = `user:${username}`;
				const existingUser = await env.HAPPENINGS.get(userKey);
				if (existingUser) {
					return jsonResponse(
						createErrorResponse("Username already taken", null, 409),
					);
				}

				const calendarToken = uuidv4();
				const tokenKey = `token:${calendarToken}`;

				const newUser: ServerUser & {
					password: string;
					calendarToken: string;
				} = {
					id: username,
					username,
					password,
					isAuthenticated: true,
					calendarToken,
				};

				await env.HAPPENINGS.put(userKey, JSON.stringify(newUser));
				await env.HAPPENINGS.put(tokenKey, username);

				const sessionUser: ServerUser = {
					id: newUser.id,
					username: newUser.username,
					isAuthenticated: true,
				};
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(createSuccessResponse(sessionUser));
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
				);
				return response;
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Registration failed", error),
				);
			}
		},
		false,
	);

	router.add(
		"POST",
		"/api/login",
		async (request) => {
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

				const userJson = await env.HAPPENINGS.get(`user:${username}`);
				if (!userJson) {
					return jsonResponse(
						createErrorResponse("Invalid credentials", null, 401),
					);
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					password: string;
				};
				if (storedUser.password !== password) {
					return jsonResponse(
						createErrorResponse("Invalid credentials", null, 401),
					);
				}

				const sessionUser: ServerUser = {
					id: storedUser.id,
					username: storedUser.username,
					isAuthenticated: true,
				};
				const sessionValue = createSessionValue(sessionUser);

				const response = jsonResponse(createSuccessResponse(sessionUser));
				response.headers.set(
					"Set-Cookie",
					`happenings_session=${sessionValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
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
		async () => {
			const response = jsonResponse(createSuccessResponse({ success: true }));
			addSessionClearCookie(response);
			return response;
		},
		false,
	);

	router.add(
		"GET",
		"/api/me",
		async (_request: Request, _env: Env, currentUser: ServerUser) => {
			const clientUser: CommonUser = {
				username: currentUser.username,
				isAuthenticated: currentUser.isAuthenticated,
				id: currentUser.id,
			};

			return jsonResponse(createSuccessResponse(clientUser));
		},
		true,
	);

	router.add(
		"DELETE",
		"/api/account",
		async (_request, currentEnv, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await currentEnv.HAPPENINGS.get(userKey);
				await currentEnv.HAPPENINGS.delete(userKey);
				await linksService.clearAll();
				if (userJson) {
					try {
						const storedUser = JSON.parse(userJson) as ServerUser & {
							calendarToken?: string;
						};
						if (storedUser.calendarToken) {
							await currentEnv.HAPPENINGS.delete(
								`token:${storedUser.calendarToken}`,
							);
						}
					} catch (parseError) {
						console.error(
							"Error parsing user data during account deletion:",
							parseError,
						);
					}
				}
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
