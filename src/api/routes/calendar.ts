import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import ical, { ICalCalendarMethod, type ICalEventData } from "ical-generator";
import { v4 as uuidv4 } from "uuid";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { KVLinkService } from "../../services/links";
import type { ServerUser } from "../../utils/auth-utils";
import {
	createErrorResponse,
	createResponse,
	createSuccessResponse,
	jsonResponse,
} from "../helpers";
import type { Router } from "../router";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const generateICS = (entries: LinkEntry[]): string => {
	const calendar = ical({
		name: "Happenings",
		prodId: "-//happenings.now//Happenings//EN",
		method: ICalCalendarMethod.PUBLISH,
	});
	calendar.scale("GREGORIAN");

	entries
		.filter(
			(
				entry,
			): entry is LinkEntry & {
				details: Required<Pick<EntryDetails, "title" | "startDate">>;
			} => Boolean(entry.details?.title && entry.details?.startDate),
		)
		.forEach((entry) => {
			const eventTimezone = entry.details.timezone || "UTC";
			const { startDate, startTime, endDate, endTime } = entry.details;
			const isAllDay = !startTime;

			const dateTimeFormat = "YYYY-MM-DD hh:mm A";
			const dateFormat = "YYYY-MM-DD";

			const startStringToParse = startTime
				? `${startDate} ${startTime}`
				: startDate;
			const startFormat = startTime ? dateTimeFormat : dateFormat;

			const parsedStartDayjs = dayjs.tz(
				startStringToParse,
				startFormat,
				eventTimezone,
			);
			if (!parsedStartDayjs.isValid()) return;

			let parsedEndDayjs: dayjs.Dayjs | null = null;
			if (endDate || endTime) {
				const finalEndDateStr = endDate || startDate;
				const finalEndTimeStr = isAllDay ? null : endTime || startTime;
				const formatToUse = isAllDay ? dateFormat : dateTimeFormat;
				const stringToParse = finalEndTimeStr
					? `${finalEndDateStr} ${finalEndTimeStr}`
					: finalEndDateStr;

				const parsedEndAttempt = dayjs.tz(
					stringToParse,
					formatToUse,
					eventTimezone,
				);
				if (
					parsedEndAttempt.isValid() &&
					parsedEndAttempt.isAfter(parsedStartDayjs)
				) {
					parsedEndDayjs = isAllDay
						? parsedEndAttempt.add(1, "day")
						: parsedEndAttempt;
				}
			}

			const eventData: Record<string, unknown> = {
				summary: entry.details.title,
				start: parsedStartDayjs,
				description: entry.details.description,
				location: entry.details.location,
				url: entry.url,
			};

			if (parsedEndDayjs) eventData.end = parsedEndDayjs;
			if (entry.details.image) {
				eventData.attachments = [entry.details.image];
			}

			const calEvent = calendar.createEvent(
				eventData as unknown as ICalEventData,
			);
			if (entry.details.timezone) calEvent.timezone(entry.details.timezone);
		});

	return calendar.toString();
};

interface CalendarRouteDeps {
	router: Router;
	env: Env;
}

export const registerCalendarRoutes = ({ router, env }: CalendarRouteDeps) => {
	router.add(
		"GET",
		"/api/me/calendar-url",
		async (request, _env, authenticatedUser) => {
			try {
				const userJson = await env.HAPPENINGS.get(
					`user:${authenticatedUser.username}`,
				);
				if (!userJson) {
					return jsonResponse(createErrorResponse("User not found", null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					calendarToken?: string;
				};
				if (!storedUser.calendarToken) {
					return jsonResponse(
						createErrorResponse("Calendar token not found", null, 404),
					);
				}

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendarToken}.ics`;

				return jsonResponse(createSuccessResponse({ calendarUrl }));
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to retrieve calendar URL", error),
				);
			}
		},
		true,
	);

	router.add(
		"POST",
		"/api/me/regenerate-calendar-token",
		async (request, _env, authenticatedUser) => {
			try {
				const userKey = `user:${authenticatedUser.username}`;
				const userJson = await env.HAPPENINGS.get(userKey);
				if (!userJson) {
					return jsonResponse(createErrorResponse("User not found", null, 404));
				}

				const storedUser = JSON.parse(userJson) as ServerUser & {
					password?: string;
					calendarToken?: string;
				};
				if (storedUser.calendarToken) {
					await env.HAPPENINGS.delete(`token:${storedUser.calendarToken}`);
				}

				const newCalendarToken = uuidv4();
				const newTokenKey = `token:${newCalendarToken}`;
				const updatedUser = { ...storedUser, calendarToken: newCalendarToken };

				await env.HAPPENINGS.put(userKey, JSON.stringify(updatedUser));
				await env.HAPPENINGS.put(newTokenKey, authenticatedUser.username);

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const newCalendarUrl = `${baseUrl}/api/calendar/${newCalendarToken}.ics`;

				return jsonResponse(
					createSuccessResponse({ calendarUrl: newCalendarUrl }),
				);
			} catch (error) {
				return jsonResponse(
					createErrorResponse("Failed to regenerate calendar token", error),
				);
			}
		},
		true,
	);

	router.add(
		"GET",
		"/api/calendar/:token.ics",
		async (request, currentEnv) => {
			const url = new URL(request.url);
			const match = url.pathname.match(/^\/api\/calendar\/(.+)\.ics$/);
			const token = match ? match[1] : null;

			if (!token) {
				return createResponse(
					"Invalid calendar URL format.",
					400,
					"text/plain",
				);
			}

			try {
				const tokenKey = `token:${token}`;
				const username = await currentEnv.HAPPENINGS.get(tokenKey);

				if (!username) {
					return createResponse(
						"Invalid or expired calendar token.",
						404,
						"text/plain",
					);
				}

				const calendarUser: ServerUser = {
					id: username,
					username,
					isAuthenticated: true,
				};
				const userLinks = new KVLinkService(
					currentEnv.HAPPENINGS as any,
					calendarUser,
				);
				const entries = await userLinks.getLinks();

				const icsContent = generateICS(entries);
				return createResponse(icsContent, 200, "text/calendar; charset=utf-8", {
					"Cache-Control": "no-cache, no-store, must-revalidate",
					Pragma: "no-cache",
					Expires: "0",
				});
			} catch (error) {
				console.error(`Token: ${token}`, error);
				const errorMessage =
					error instanceof Error
						? error.message
						: "Unknown error during ICS generation";
				return createResponse(
					`Failed to generate calendar file: ${errorMessage}`,
					500,
					"text/plain; charset=utf-8",
				);
			}
		},
		false,
	);
};
