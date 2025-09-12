import type { KVNamespace } from "@cloudflare/workers-types";
import dayjs from "dayjs";
import metascraper from "metascraper";
import metascraperDescription from "metascraper-description";
import metascraperImage from "metascraper-image";
import metascraperTitle from "metascraper-title";
import { isValidUrl } from "../../common/utils/url-utils";
import { processDateInfo, processTimeInfo } from "../utils/datetime-utils";
import { DebugLogger } from "../utils/debug-utils";
import { decodeAllEscapes } from "../utils/string-utils";
import { ParserRegistry } from "./parsers";
import { InstagramParser } from "./parsers/instagram";
import eventPromptTemplate from "./prompts/event.txt?raw";
import eventPhotoPromptTemplate from "./prompts/event_photo.txt?raw";

const scraper = metascraper([
  metascraperTitle(),
  metascraperDescription(),
  metascraperImage(),
]);

/**
 * Service class responsible for fetching content from a URL, using AI to parse
 * event details, and formatting the results.
 * Includes caching and handling for specific website parsers.
 */
export class EventParserService {
  private debugLogger: DebugLogger;

  public getScraper() {
    return scraper;
  }

  /**
   * Creates an instance of the EventParserService.
   * @param apiKey The API key for the Groq service.
   * @param kv The KVNamespace for caching results.
   */
  constructor(
    private apiKey: string,
    private kv: KVNamespace,
    private maxContentLength: number = 15000,
  ) {
    if (!this.apiKey) {
      console.error("Missing Groq API key");
    }
    this.debugLogger = new DebugLogger(this.kv);
  }

  /**
   * Parses event details from a photo URL using a vision model.
   * @param photoUrl The publicly accessible URL of the photo (e.g., R2 public URL).
   * @param filename Optional filename for context.
   * @param visitorTimezone Optional visitor timezone.
   * @param visitorLanguage Optional visitor language (e.g., "en", "es").
   * @returns A promise resolving to the extracted event details object.
   */
  async parseEventDetailsFromPhotoUrl(
    photoUrl: string,
    _filename?: string,
    visitorTimezone?: string,
    visitorLanguage?: string,
  ) {
    if (!this.apiKey) {
      console.error("No API key available for photo URL analysis");
      return this.getFallback(photoUrl); // Use photoUrl as potential image fallback
    }
    if (!isValidUrl(photoUrl)) {
      console.error("Invalid photo URL provided for analysis:", photoUrl);
      return this.getFallback(photoUrl);
    }

    try {
      const currentYear = new Date().getFullYear();
      const currentTimezone =
        visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const browserLanguage =
        visitorLanguage ||
        Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
        "en";
      const processedPrompt = eventPhotoPromptTemplate
        .replace("{{CURRENT_YEAR}}", currentYear.toString())
        .replace("{{TIMEZONE}}", currentTimezone)
        .replace("{{BROWSER_LANGUAGE}}", browserLanguage);

      // Prepare messages for Groq Vision API using the photo URL
      const messages = [
        {
          role: "system",
          content: processedPrompt,
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Extract event details from the following image. Provide the response in the requested JSON format.`,
            },
            {
              type: "image_url",
              image_url: {
                url: photoUrl, // Pass the R2 public URL
              },
            },
          ],
        },
      ];

      console.log("Sending photo URL to Groq Vision API:", photoUrl);
      let groqResponse: Response;
      try {
        groqResponse = await fetch(
          "https://api.groq.com/openai/v1/chat/completions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: "meta-llama/llama-4-maverick-17b-128e-instruct",
              messages: messages,
              temperature: 0.1,
              max_completion_tokens: 2048,
              response_format: { type: "json_object" },
            }),
          },
        );
      } catch (fetchError) {
        console.error(
          `Groq vision API fetch failed (URL method) for ${photoUrl}:`,
          fetchError instanceof Error ? fetchError.message : fetchError,
        );
        return this.getFallback(photoUrl);
      }

      if (!groqResponse.ok) {
        const errorText = await groqResponse.text();
        console.error("Groq vision API error (URL method):", errorText);
        return this.getFallback(photoUrl);
      }

      let rawResponseText = "";
      let result: Record<string, any> | null = null;
      try {
        rawResponseText = await groqResponse.text();
        result = JSON.parse(rawResponseText);
      } catch (e) {
        const error = e instanceof Error ? e.message : e;
        console.error(
          `Failed to read or parse Groq vision API response (URL method) for ${photoUrl}. Raw text (if available) logged above. Error:`,
          error,
        );
        return this.getFallback(photoUrl);
      }

      const text = result?.choices?.[0]?.message?.content;

      if (!text) {
        console.error(
          "No content in Groq vision response (URL method). Full response logged above.",
        );
        return this.getFallback(photoUrl);
      }

      // Use the existing parseResponse, passing the photoUrl as the image source and source URL
      const details = this.parseResponse(text, photoUrl, photoUrl); // Pass photoUrl as sourceUrl too

      if (!details.title || !details.startDate) {
        console.error(
          "Missing required fields (title or startDate) after photo URL parsing",
        );
        return this.getFallback(photoUrl);
      }

      console.log("Photo URL Details:", details);

      return details;
    } catch (error) {
      console.error(
        `Error during photo URL parsing for ${photoUrl}:`,
        error instanceof Error ? error.message : error,
      );
      return this.getFallback(photoUrl);
    }
  }

  /**
   * Main method to fetch content from a URL, parse it using AI, and extract event details.
   * Uses caching to avoid re-parsing recently analyzed URLs.
   * Handles specific parsers (like Instagram) before falling back to general AI parsing.
   * @param url The URL of the event page to parse.
   * @param visitorTimezone Optional: The IANA timezone string of the visitor (e.g., "America/Los_Angeles").
   * @param visitorLanguage Optional: The language code of the visitor (e.g., "en", "es").
   * @returns A promise resolving to the extracted event details object, or a fallback object on failure.
   */
  async parseEventDetails(
    url: string,
    visitorTimezone?: string,
    visitorLanguage?: string,
  ) {
    if (!this.apiKey) {
      console.error("No API key available");
      return this.getFallback();
    }

    const decodedUrl = decodeURIComponent(url);
    const cacheKey = `analysis:${decodedUrl}`;

    let image: string | null = null;

    try {
      const cached = await this.kv.get(cacheKey);
      if (cached) {
        const parsedCache = JSON.parse(cached);
        if (
          !parsedCache.title ||
          !parsedCache.startDate ||
          !parsedCache.image
        ) {
          await this.kv.delete(cacheKey);
        } else {
          return parsedCache;
        }
      }

      let initialContent: string | Record<string, any> = "";
      let contentType: "json" | "html" = "html";

      const parser = ParserRegistry.getParser(decodedUrl);
      if (parser) {
        try {
          if (parser instanceof InstagramParser) {
            const result = await parser.fetchContent(decodedUrl);
            initialContent = result.content;
            contentType = result.type;
          }
        } catch (error) {
          console.error("Parser fetch failed:", error);
        }
      }

      if (!initialContent) {
        const response = await fetch(decodedUrl, {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.5",
          },
        });

        if (!response.ok) {
          console.error(`Fetch failed for ${url}: ${response.status}`);
          return this.getFallback();
        }

        initialContent = await response.text();
        contentType = "html";
      }

      let contentForAI: string;
      image = null;

      if (parser instanceof InstagramParser) {
        const details = parser.parseContent(initialContent, contentType);
        image = details?.image || null;

        const aiInput = {
          _type: "instagram",
          caption: details?.description || "",
          accessibility_caption: details?.accessibility_caption || "",
          image: details?.image,
          hashtags: details?.hashtags || [],
          mentions: details?.mentions || [],
          user: details?.user?.username,
        };
        contentForAI = JSON.stringify(aiInput, null, 2);
      } else {
        const htmlContent =
          typeof initialContent === "string"
            ? initialContent
            : JSON.stringify(initialContent);
        const metadata = await scraper({ url: decodedUrl, html: htmlContent });
        image = metadata.image || null;

        // 1. Extract JSON-LD scripts to preserve structured data
        const jsonLdScripts =
          htmlContent.match(
            /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
          ) || [];
        const jsonLdContent = jsonLdScripts
          .map((script) => {
            const match = script.match(/>([\s\S]*?)<\/script>/);
            return match ? match[1].trim() : "";
          })
          .join("\n\n");

        // 2. Clean the rest of the HTML for general context
        const textContent = htmlContent
          .replace(/<style[^>]*>.*?<\/style>/gs, " ") // Remove styles non-greedily
          .replace(/<script[^>]*>.*?<\/script>/gs, " ") // Remove all scripts non-greedily
          .replace(/<br\s*\/?>/gi, "\n") // Convert <br> to newlines
          .replace(/<(p|div|h[1-6]|li)[^>]*>/gi, "\n") // Add newline before block elements
          .replace(/<[^>]+>/g, " ") // Remove remaining tags
          .replace(/\s+/g, " ")
          .trim();

        // 3. Combine, prioritizing metadata and structured data
        contentForAI = `${metadata.title}
${metadata.description}

${jsonLdContent}

${textContent}`.slice(
          0,
          this.maxContentLength, // Truncate only the final combined string
        );
      }

      const debugUrl = await this.debugLogger.createDebugSession({
        url: decodedUrl,
        parser: parser?.constructor.name,
        image,
        originalSize:
          typeof initialContent === "string"
            ? initialContent.length
            : JSON.stringify(initialContent).length,
        processedSize: contentForAI.length,
        originalContent: initialContent,
        processedContent: contentForAI,
      });

      const currentYear = new Date().getFullYear();
      const currentTimezone =
        visitorTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const browserLanguage =
        visitorLanguage ||
        Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0] ||
        "en";
      const processedPrompt = eventPromptTemplate
        .replace("{{CURRENT_YEAR}}", currentYear.toString())
        .replace("{{TIMEZONE}}", currentTimezone)
        .replace("{{BROWSER_LANGUAGE}}", browserLanguage);

      const groqResponse = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          },
          body: JSON.stringify({
            model: "openai/gpt-oss-20b",
            messages: [
              {
                role: "system",
                content: processedPrompt,
              },
              {
                role: "user",
                content: contentForAI,
              },
            ],
            temperature: 0.1,
            response_format: { type: "json_object" },
          }),
        },
      );

      if (!groqResponse.ok) {
        const errorText = await groqResponse.text();
        console.error("Groq API error:", errorText);
        return this.getFallback(image);
      }

      const result = (await groqResponse.json()) as Record<string, any>;

      const text = result.choices?.[0]?.message?.content;
      if (!text) {
        console.error("No content in Groq URL response");
        return this.getFallback(image);
      }

      await this.debugLogger.updateDebugSession(debugUrl, {
        url: decodedUrl,
        parser: parser?.constructor.name,
        image,
        originalSize:
          typeof initialContent === "string"
            ? initialContent.length
            : JSON.stringify(initialContent).length,
        processedSize: contentForAI.length,
        originalContent: initialContent,
        processedContent: contentForAI,
        aiResponse: text,
        parsedResponse: (() => {
          try {
            return JSON.parse(decodeAllEscapes(text));
          } catch (_e) {
            return { error: "Failed to parse AI response" };
          }
        })(),
      });

      const details = this.parseResponse(text, image, decodedUrl);

      if (!details.title || !details.startDate) {
        console.error(
          "Missing required fields (title or startDate) after parsing",
        );
        return this.getFallback(image);
      }

      console.log("Details:", details);

      await this.kv.put(cacheKey, JSON.stringify(details), {
        expirationTtl: 86400,
      });
      return details;
    } catch (error) {
      console.error(
        `Error during event URL parsing for ${url}:`,
        error instanceof Error ? error.message : error,
      );
      return this.getFallback(image);
    }
  }

  /**
   * Parse AI response and format it for display.
   * @param text The raw JSON string from the AI.
   * @param extractedImage The image URL extracted from metadata (or null).
   * @param sourceUrl The original URL the content was fetched from (used to resolve relative image paths).
   */
  parseResponse(
    text: string,
    extractedImage: string | null,
    sourceUrl: string,
  ) {
    try {
      const data = JSON.parse(decodeAllEscapes(text));
      this.cleanAllTextFields(data);

      // Process Date and Time using imported utility functions
      const { startDate, endDate, displayDate } = processDateInfo(data.date);
      const { startTime, endTime, displayTime } = processTimeInfo(data.time);

      // Calculate SortDateTime
      const sortDateTime = startDate
        ? `${startDate}T${startTime ? dayjs(startTime, "hh:mm A").format("HH:mm:ss") : "00:00:00"}`
        : "9999-12-31T00:00:00";

      // Generate Map Link
      const location = data.location || "Location Unknown";
      const isPhysical = data.is_physical_location === true;
      // Ensure mapLink is string | undefined
      const mapLink =
        location && isPhysical
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
          : undefined;

      return {
        title: data.title || "Untitled Event",
        date: displayDate,
        time: displayTime,
        location,
        mapLink,
        description: data.description || "No description available",
        accessibility_caption: data.accessibility_caption || "",
        price: data.price || "Price not specified",
        organizer: data.organizer || "Organizer not specified",
        image: this.resolveImageUrl(
          extractedImage || this.extractImageUrl(text),
          sourceUrl,
        ), // Resolve potential relative URL

        // Include structured data from helpers
        startDate,
        endDate,
        startTime,
        endTime,
        sortDateTime,
        // Extract timezone from AI response, fallback to undefined if null/missing
        timezone: data.timezone || undefined,
        isPhysicalLocation: isPhysical,
      };
    } catch (error) {
      console.error("Error during parseResponse processing:", error);
      // Use the original extractedImage for the fallback if parsing fails
      return {
        ...this.getFallback(extractedImage), // Ensure fallback includes necessary fields
        sortDateTime: "9999-12-31T23:59:59",
      };
    }
  }

  /**
   * Recursively clean all string fields in an object
   */
  private cleanAllTextFields(obj: any): void {
    if (!obj || typeof obj !== "object") return;

    for (const key in obj) {
      if (Object.hasOwn(obj, key)) {
        const value = obj[key];

        if (typeof value === "string") {
          obj[key] = decodeAllEscapes(value);
        } else if (typeof value === "object" && value !== null) {
          this.cleanAllTextFields(value);
        }
      }
    }
  }

  /**
   * Public method specifically for testing the text decoding functionality.
   * Applies the same decoding logic used internally.
   * @param text The text string to decode.
   * @returns The decoded text string.
   */
  testDecodeText(text: string): string {
    return decodeAllEscapes(text);
  }

  /**
   * Get default fallback values when parsing fails. Accepts an optional image URL/Data URL.
   * Returns image as string | undefined.
   */
  private getFallback(image: string | null = null) {
    return {
      title: "Unable to parse event",
      date: "Date TBD",
      time: "No specific time",
      location: "Location unknown",
      description: "No description available",
      price: "Price not specified",
      organizer: "Organizer not specified",
      image: image || undefined,
      accessibility_caption: "",
      startDate: undefined,
      endDate: undefined,
      startTime: undefined,
      endTime: undefined,
      sortDateTime: "9999-12-31T23:59:59",
    };
  }

  /**
   * Extract image URL from AI response text.
   * Returns string | undefined.
   */
  private extractImageUrl(text: string): string | undefined {
    const imageMatch = text.match(/"image":\s*"([^"]*)"/);
    if (imageMatch?.[1]) {
      return imageMatch[1];
    }

    const originalText = text.replace(/\\"/g, '"');
    const mediaMatch = originalText.match(
      /"media":\s*\[\s*{\s*"type":\s*"[^"]*",\s*"url":\s*"([^"]*)"/,
    );
    if (mediaMatch?.[1]) {
      return mediaMatch[1];
    }

    return undefined;
  }

  /**
   * Resolves an image URL, handling relative paths based on the source URL.
   * @param imageUrl The image URL to resolve (can be null, relative, or absolute).
   * @param sourceUrl The original URL the content was fetched from.
   * @returns The absolute image URL (string) or undefined if no valid image URL could be determined.
   */
  private resolveImageUrl(
    imageUrl: string | null | undefined,
    sourceUrl: string,
  ): string | undefined {
    if (!imageUrl) {
      return undefined;
    }

    try {
      const resolvedUrl = new URL(imageUrl, sourceUrl);

      if (
        resolvedUrl.protocol === "http:" ||
        resolvedUrl.protocol === "https:"
      ) {
        return resolvedUrl.href;
      }
      console.warn(
        `Resolved URL "${resolvedUrl.href}" has non-HTTP(S) protocol.`,
      );
    } catch (_e) {}

    return undefined;
  }

  /**
   * Utility method to retrieve debug content from KV storage.
   * @param filename The filename to retrieve (without 'debug:' prefix).
   * @returns The debug content or null if not found.
   */
  async getDebugContent(filename: string): Promise<string | null> {
    try {
      return await this.kv.get(`debug:${filename}`);
    } catch (error) {
      console.error("Failed to retrieve debug content:", error);
      return null;
    }
  }

  /**
   * List all debug files stored in KV.
   * @returns Array of debug file keys.
   */
  async listDebugFiles(): Promise<string[]> {
    try {
      const list = await this.kv.list({ prefix: "debug:" });
      return list.keys.map((key) => key.name.replace("debug:", ""));
    } catch (error) {
      console.error("Failed to list debug files:", error);
      return [];
    }
  }
}
