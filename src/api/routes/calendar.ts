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
import tzSoft from "timezone-soft";
import { EVENT_CONSTANTS } from "../../../common/constants";
import type { EntryDetails, LinkEntry } from "../../../common/types";
import { D1LinkService } from "../../services/links";
import type { ServerUser } from "../../utils/auth";
import {
	createErrorResponse,
	createSuccessResponse,
	handleApiError,
} from "../helpers";
import type { AuthenticatedEnv, HonoEnv } from "../index";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

// 12h + 24h. Parsers emit 24h via .slice(11, 16); AI emits 12h.
const DATE_TIME_FORMATS = [
	"YYYY-MM-DD hh:mm A",
	"YYYY-MM-DD h:mm A",
	"YYYY-MM-DD HH:mm",
	"YYYY-MM-DD H:mm",
] as const;
const DATE_FORMAT = "YYYY-MM-DD";

const IANA_TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));

/** Accepts abbreviations and IANA names; falls back to UTC. */
const resolveTimezone = (tz?: string): string => {
	const trimmed = tz?.trim();
	if (!trimmed) return "UTC";
	return tzSoft(trimmed)[0]?.iana ?? (IANA_TIMEZONES.has(trimmed) ? trimmed : "UTC");
};

export const generateICS = (entries: LinkEntry[]): string => {
	const calendar = ical({
		name: "Happenings",
		description: "Events from happenings.now",
		timezone: "UTC",
		prodId: "-//happenings.now//Happenings//EN",
		method: ICalCalendarMethod.PUBLISH,
	});

	// Standard refresh hints for better compatibility
	calendar.ttl(3600); // 1 hour refresh hint
	calendar.scale("GREGORIAN");
	calendar.x("X-WR-TIMEZONE", "UTC");

	entries
		.filter(
			(
				entry,
			): entry is LinkEntry & {
				details: Required<Pick<EntryDetails, "title" | "startDate">>;
			} =>
				Boolean(
					entry.details?.title &&
					entry.details?.startDate &&
					entry.details.startDate !== EVENT_CONSTANTS.SQL_FALLBACK_DATE,
				),
		)
		.forEach((entry) => {
			const eventTimezone = resolveTimezone(entry.details.timezone);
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

			let parsedStartDayjs: dayjs.Dayjs;
			let parsedEndDayjs: dayjs.Dayjs;

			if (isAllDay) {
				// All-day events are "floating" dates (RFC 5545).
				parsedStartDayjs = dayjs.utc(startDate, DATE_FORMAT);
				if (!parsedStartDayjs.isValid()) return;

				const finalEndDateStr = endDate || startDate;
				const endAttempt = dayjs.utc(finalEndDateStr, DATE_FORMAT).add(
					1,
					"day",
				);
				if (endAttempt.isValid() && endAttempt.isAfter(parsedStartDayjs)) {
					parsedEndDayjs = endAttempt;
				} else {
					parsedEndDayjs = parsedStartDayjs.add(1, "day");
				}
			} else {
				// dayjs.tz types only declare a single format; arrays work at runtime.
				parsedStartDayjs = (dayjs.tz as any)(
					`${startDate} ${startTime}`,
					DATE_TIME_FORMATS,
					eventTimezone,
				);
				if (!parsedStartDayjs.isValid()) return;

				if (endDate || endTime) {
					const stringToParse = `${endDate || startDate} ${endTime || startTime}`;
					const parsedEndAttempt = (dayjs.tz as any)(
						stringToParse,
						DATE_TIME_FORMATS,
						eventTimezone,
					);
					if (
						parsedEndAttempt.isValid() &&
						parsedEndAttempt.isAfter(parsedStartDayjs)
					) {
						parsedEndDayjs = parsedEndAttempt;
					} else {
						parsedEndDayjs = parsedStartDayjs.add(1, "hour");
					}
				} else {
					parsedEndDayjs = parsedStartDayjs.add(1, "hour");
				}
			}

			// Final absolute safety check for chronological order
			if (!parsedEndDayjs.isAfter(parsedStartDayjs)) {
				parsedEndDayjs = parsedStartDayjs
					.add(isAllDay ? 1 : 0, "day")
					.add(isAllDay ? 0 : 1, "hour");
			}

			// Rich Description with source and attribution
			let richDescription = description || "";
			if (entry.url) {
				richDescription += `\n\nSource: ${entry.url}`;
			}
			if (mapLink) {
				richDescription += `\n\nMap: ${mapLink}`;
			}

			const eventData: ICalEventData = {
				id: `${entry.id}@happenings.now`, // Stable, globally unique UID
				summary: entry.details.title || "Untitled Event",
				start: isAllDay
					? parsedStartDayjs.format("YYYY-MM-DD")
					: parsedStartDayjs.utc().toDate(),
				end: isAllDay
					? parsedEndDayjs.format("YYYY-MM-DD")
					: parsedEndDayjs.utc().toDate(),
				description: richDescription,
				location: location || "",
				url: entry.url,
				allDay: isAllDay,
				busystatus: ICalEventBusyStatus.BUSY,
			};

			// Use updated_at for stamps if available
			const updatedAt = entry.updatedAt ? dayjs.utc(entry.updatedAt) : null;
			if (updatedAt?.isValid()) {
				const date = updatedAt.toDate();
				eventData.stamp = date;
				eventData.lastModified = date;
				eventData.sequence = Math.floor(updatedAt.valueOf() / 1000);
			} else {
				const now = new Date();
				eventData.stamp = now;
				eventData.lastModified = now;
			}

			// Attach image if available and valid
			if (
				entry.details.image?.trim() &&
				entry.details.image.startsWith("http")
			) {
				eventData.attachments = [entry.details.image.trim()];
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
			const newCalendarToken = crypto.randomUUID();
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
					"Cache-Control": "public, max-age=3600",
					"Content-Disposition": 'attachment; filename="happenings.ics"',
				},
			});
		} catch (error) {
			console.error(`Token: ${token}`, error);
			const message =
				error instanceof Error ? error.message : "Unknown error";
			return c.text(`Failed to generate calendar file: ${message}`, 500);
		}
	});

	authApi.get("/calendar/export/:id", async (c) => {
		const id = c.req.param("id");
		const user = c.get("user");
		try {
			const userLinks = D1LinkService.create(c.env, user);
			const entry = await userLinks.getLinkById(id);
			if (!entry) return c.text("Event not found", 404);

			const icsContent = generateICS([entry]);
			return new Response(icsContent, {
				status: 200,
				headers: {
					"Content-Type": "text/calendar; charset=utf-8",
					"Content-Disposition": `attachment; filename="${entry.details?.title || "event"}.ics"`,
				},
			});
		} catch (error) {
			return handleApiError(c, error, "Failed to export event");
		}
	});
};
