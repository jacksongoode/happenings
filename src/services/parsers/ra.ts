/**
 * Resident Advisor (RA) Parser
 *
 * RA serves bot-protected HTML but exposes a public GraphQL API.
 * We extract the event ID from the URL, call the API directly, and
 * map the structured response to EntryDetails.
 */

import type { LinkEntry } from "../../../common/types";
import { parseIsoDateTime } from "../../../common/utils/datetime";
import { networkRequest } from "../../utils/network";

export class RaParser {
	private static readonly GRAPHQL_URL = "https://ra.co/graphql";

	private extractEventId(url: string): string | null {
		const match = url.match(/ra\.co\/(?:events|event)\/(\d+)/);
		return match?.[1] ?? null;
	}

	async fetchContent(url: string): Promise<{
		content: Record<string, any>;
	}> {
		const eventId = this.extractEventId(url);
		if (!eventId) throw new Error("Invalid RA event URL");

		const response = await networkRequest(RaParser.GRAPHQL_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Referer: `https://ra.co/events/${eventId}`,
			},
			body: JSON.stringify({
				query:
					"query GetEvent($id: ID!) { event(id: $id) { id title date startTime endTime content venue { id name address } images { id filename } } }",
				variables: { id: eventId },
			}),
		});

		if (!response.ok) {
			throw new Error(`RA GraphQL returned ${response.status}`);
		}

		const json = (await response.json()) as {
			errors?: { message: string }[];
			data?: { event?: unknown };
		};
		if (json.errors?.length) {
			throw new Error(`RA GraphQL error: ${json.errors[0].message}`);
		}

		return { content: json.data?.event ?? {} };
	}

	parseContent(content: string | Record<string, any>): LinkEntry["details"] {
		const data = content as Record<string, any>;
		const venue = data.venue ?? {};
		const { date: startDate } = parseIsoDateTime(data.date);
		const { time: startTime } = parseIsoDateTime(data.startTime);
		const { time: endTime } = parseIsoDateTime(data.endTime);

		return {
			title: data.title || "Untitled Event",
			description: data.content || "",
			location_title: venue.name,
			location: venue.address ?? venue.name,
			image: data.images?.[0]?.filename,
			startDate,
			startTime,
			endTime,
			time: [startTime, endTime].filter(Boolean).join(" - ") || undefined,
			sortDateTime: data.startTime || data.date,
			isPhysicalLocation: !!venue.name,
		};
	}
}
