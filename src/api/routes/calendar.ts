import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import ical, { ICalCalendarMethod, type ICalEventData } from "ical-generator";
import { v4 as uuidv4 } from "uuid";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { D1LinkService } from "../../services/links";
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
		async ({ request, user }) => {
			try {
				const storedUser = await env.DB.prepare(
					"SELECT calendar_token FROM users WHERE id = ?",
				)
					.bind(user.id)
					.first<any>();

				if (!storedUser) {
					return jsonResponse(createErrorResponse("User not found", null, 404));
				}

				if (!storedUser.calendar_token) {
					return jsonResponse(
						createErrorResponse("Calendar token not found", null, 404),
					);
				}

				const url = new URL(request.url);
				const baseUrl = `${url.protocol}//${url.host}`;
				const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendar_token}.ics`;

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
		async ({ request, user }) => {
			try {
				const newCalendarToken = uuidv4();

				await env.DB.prepare("UPDATE users SET calendar_token = ? WHERE id = ?")
					.bind(newCalendarToken, user.id)
					.run();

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
		async ({ request, env: currentEnv, params }) => {
			const token = params.token;

			if (!token) {
				return createResponse(
					"Invalid calendar URL format.",
					400,
					"text/plain",
				);
			}

			try {
				// Lookup user by calendar_token directly in D1
				const user = await currentEnv.DB.prepare(
					"SELECT id, username FROM users WHERE calendar_token = ?",
				)
					.bind(token)
					.first<any>();

				if (!user) {
					return createResponse(
						"Invalid or expired calendar token.",
						404,
						"text/plain",
					);
				}

				const calendarUser: ServerUser = {
					id: user.id,
					username: user.username,
					isAuthenticated: true,
				};
				const userLinks = D1LinkService.create(currentEnv, calendarUser);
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
