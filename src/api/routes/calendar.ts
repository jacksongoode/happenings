import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezonePlugin from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import type { Hono } from "hono";
import ical, {
	ICalAlarmType,
	ICalCalendarMethod,
	ICalEventBusyStatus,
	type ICalEventData,
} from "ical-generator";
import { v4 as uuidv4 } from "uuid";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { D1LinkService } from "../../services/links";
import type { ServerUser } from "../../utils/auth-utils";
import {
	createErrorResponse,
	createSuccessResponse,
	handleApiError,
	NO_CACHE_HEADERS,
} from "../helpers";
import type { AuthenticatedEnv, HonoEnv } from "../index";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const generateICS = (entries: LinkEntry[]): string => {
	const calendar = ical({
		name: "Happenings",
		prodId: "-//happenings.now//Happenings//EN",
		method: ICalCalendarMethod.PUBLISH,
	});

	// Standard headers and refresh hints for better compatibility
	calendar.ttl(3600); // 1 hour refresh hint
	calendar.scale("GREGORIAN");
	calendar.x("X-WR-CALNAME", "Happenings");
	calendar.x("X-WR-CALDESC", "Events from happenings.now");
	calendar.x("X-WR-TIMEZONE", "UTC");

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
			const {
				startDate,
				startTime,
				endDate,
				endTime,
				description,
				location,
				mapLink,
			} = entry.details;
			const isAllDay = !startTime;

			const dateTimeFormat = "YYYY-MM-DD hh:mm A";
			const dateFormat = "YYYY-MM-DD";

			// Parse Start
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

			// Parse End
			let parsedEndDayjs: dayjs.Dayjs | null = null;
			if (endDate || endTime || isAllDay) {
				const finalEndDateStr = endDate || startDate;
				// For all-day events, the end date must be the next day
				if (isAllDay) {
					parsedEndDayjs = dayjs
						.tz(finalEndDateStr, dateFormat, eventTimezone)
						.add(1, "day");
				} else {
					const finalEndTimeStr = endTime || startTime;
					const stringToParse = `${finalEndDateStr} ${finalEndTimeStr}`;
					const parsedEndAttempt = dayjs.tz(
						stringToParse,
						dateTimeFormat,
						eventTimezone,
					);
					if (
						parsedEndAttempt.isValid() &&
						parsedEndAttempt.isAfter(parsedStartDayjs)
					) {
						parsedEndDayjs = parsedEndAttempt;
					}
				}
			}

			// Rich Description with source and attribution
			let richDescription = description || "";
			if (entry.url) {
				richDescription += `\n\nSource: ${entry.url}`;
			}
			if (mapLink) {
				richDescription += `\n\nMap: ${mapLink}`;
			}
			richDescription += "\n\n--- \nAdded via Happenings";

			const eventData: ICalEventData = {
				id: entry.id, // Stable UID is critical for updates/duplicates
				summary: entry.details.title,
				start: isAllDay
					? parsedStartDayjs.format("YYYY-MM-DD")
					: parsedStartDayjs.utc().toDate(), // Force UTC for better compatibility
				description: richDescription,
				location: location || "",
				url: entry.url,
				allDay: isAllDay,
				busystatus: ICalEventBusyStatus.BUSY,
			};

			if (parsedEndDayjs) {
				eventData.end = isAllDay
					? parsedEndDayjs.format("YYYY-MM-DD")
					: parsedEndDayjs.utc().toDate(); // Force UTC for better compatibility
			}

			// Add DTSTAMP and SEQUENCE if available from row metadata
			if (entry.updatedAt) {
				eventData.stamp = new Date(entry.updatedAt);
				eventData.lastModified = new Date(entry.updatedAt);
				// Use timestamp as sequence to ensure updates are picked up
				eventData.sequence = Math.floor(
					new Date(entry.updatedAt).getTime() / 1000,
				);
			}

			// Attach image if available
			if (entry.details.image) {
				eventData.attachments = [entry.details.image];
			}

			const calEvent = calendar.createEvent(eventData);

			// Add a default reminder (1 hour before)
			calEvent.createAlarm({
				type: ICalAlarmType.display,
				trigger: 3600,
			});
		});

	return calendar.toString();
};

export const registerCalendarRoutes = (api: Hono<HonoEnv>) => {
	const authApi = api as any as Hono<AuthenticatedEnv>;

	authApi.get("/me/calendar-url", async (c) => {
		const user = c.get("user");
		try {
			const storedUser = await c.env.DB.prepare(
				"SELECT calendar_token FROM users WHERE id = ?",
			)
				.bind(user.id)
				.first<any>();
			if (!storedUser?.calendar_token) {
				return c.json(
					createErrorResponse("Calendar token not found", null, 404),
					404,
				);
			}

			const url = new URL(c.req.url);
			const baseUrl = `${url.protocol}//${url.host}`;
			const calendarUrl = `${baseUrl}/api/calendar/${storedUser.calendar_token}.ics`;

			return c.json(createSuccessResponse({ calendarUrl }));
		} catch (error) {
			return handleApiError(c, error, "Failed to retrieve calendar URL");
		}
	});

	authApi.post("/me/regenerate-calendar-token", async (c) => {
		const user = c.get("user");
		try {
			const newCalendarToken = uuidv4();
			await c.env.DB.prepare("UPDATE users SET calendar_token = ? WHERE id = ?")
				.bind(newCalendarToken, user.id)
				.run();

			const url = new URL(c.req.url);
			const baseUrl = `${url.protocol}//${url.host}`;
			const newCalendarUrl = `${baseUrl}/api/calendar/${newCalendarToken}.ics`;

			return c.json(createSuccessResponse({ calendarUrl: newCalendarUrl }));
		} catch (error) {
			return handleApiError(c, error, "Failed to regenerate calendar token");
		}
	});

	api.get("/calendar/:token{.+\\.ics$}", async (c) => {
		const fullToken = c.req.param("token");
		const token = fullToken.endsWith(".ics")
			? fullToken.slice(0, -4)
			: fullToken;
		if (!token) return c.text("Invalid calendar URL format.", 400);

		try {
			const user = await c.env.DB.prepare(
				"SELECT id, username FROM users WHERE calendar_token = ?",
			)
				.bind(token)
				.first<any>();
			if (!user) return c.text("Invalid or expired calendar token.", 404);

			const calendarUser: ServerUser = {
				id: user.id,
				username: user.username,
				isAuthenticated: true,
			};
			const userLinks = D1LinkService.create(c.env, calendarUser);
			const entries = await userLinks.getLinks();

			const icsContent = generateICS(entries);
			return new Response(icsContent, {
				status: 200,
				headers: {
					"Content-Type": "text/calendar; charset=utf-8",
					...NO_CACHE_HEADERS,
				},
			});
		} catch (error) {
			console.error(`Token: ${token}`, error);
			return c.text("Failed to generate calendar file", 500);
		}
	});
};
