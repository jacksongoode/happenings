/** Partiful Parser — schema.org/Event JSON-LD with OG fallback. */

import type { LinkEntry } from "../../../common/types";
import { findJsonLdByType, fromSchemaEvent, getOgData } from "./utils";

export class PartifulParser {
	parseContent(content: string | Record<string, any>): LinkEntry["details"] {
		const html = typeof content === "string" ? content : "";
		const d = fromSchemaEvent(findJsonLdByType(html, "Event"));
		if (d) return d;
		const og = getOgData(html);
		return og.title
			? {
					title: og.title,
					description: og.description,
					image: og.image,
					url: og.url,
				}
			: null;
	}
}
