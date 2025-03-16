# Happenings

A way to collect events with friends. This project automatically parses event details from URLs using AI and custom parsers. It is built on Cloudflare Workers, uses Cloudflare KV for storage, and integrates with the Groq API for detailed event extraction.

---

## Table of Contents

1. [Overview](#overview)
2. [File Structure](#file-structure)
3. [Detailed File Descriptions](#detailed-file-descriptions)
   - [Root Files](#root-files)
   - [Public Assets](#public-assets)
   - [Source Code](#source-code)
     - [API & Routing](#api--routing)
     - [Services](#services)
     - [Utilities](#utilities)
     - [Styles](#styles)
4. [Deployment & Configuration](#deployment--configuration)
5. [Tech Stack](#tech-stack)
6. [Architecture Diagram](#architecture-diagram)

---

## Overview

Happenings is an event management and parsing application. It leverages AI-powered techniques and custom parsers to extract event details—such as title, date, time, location, price, and description—from various URL sources (including social platforms like Instagram). The project is deployed as a Cloudflare Worker, ensuring low latency and scalability. KV storage is used for persistence of event links and parsed details.

---

## File Structure

```
├── README.md                  // This extensive documentation of the codebase
├── bun.lock                   // Bun package manager lock file
├── examples                   // Sample HTML examples from various event sources
│   ├── actionnetwork.html
│   ├── actionnetwork2.html
│   ├── clockshop.html
│   ├── dola.html
│   ├── eventbrite.html
│   └── jumpstart.html
├── examples.md                // Additional example documentation
├── package.json               // Project metadata and dependency manifest
├── public                     // Client-side assets
│   ├── app.js                // JavaScript for client interactions
│   ├── index.html            // Main entry-point for the web UI
│   ├── manifest.json         // PWA manifest with installation metadata
│   ├── output.css            // Compiled Tailwind CSS output
│   └── url-utils.js          // URL manipulation utilities for the client
├── src                        // Server-side source code
│   ├── api.ts                // API endpoints for event processing and CRUD operations
│   ├── index.ts              // Entry point for the Cloudflare Worker
│   ├── styles.css             // Tailwind CSS input file with component customization
│   ├── router.ts             // Lightweight router for handling HTTP requests
│   ├── services             // Contains business logic and external integrations
│   │   ├── ai.ts             // AI-powered event detail parser with methods for date/time formatting, HTML cleaning, and fallback handling
│   │   ├── links.ts          // Handles operations related to event links (storage, updates, deletion) via Cloudflare KV
│   │   └── parsers           // Custom parsers for different event sources
│   │       ├── index.ts      // Aggregates and exports individual parsers
│   │       ├── instagram-html-extractor.ts  // Extracts event data from raw Instagram HTML
│   │       └── instagram.ts  // Specialized parser for Instagram event posts
│   └── utils                 // Reusable utility modules
│       └── url-utils.ts      // URL normalization and manipulation utilities for server-side logic
├── tailwind.config.js         // Configuration for Tailwind CSS
├── todo.md                    // List of future tasks and enhancements
├── tsconfig.json              // TypeScript compiler configuration
├── vitest.config.mts          // Vitest configuration for unit testing
├── worker-configuration.d.ts  // Type definitions for Cloudflare Worker configuration
├── wrangler.jsonc             // Wrangler configuration (with comments) for deployment
└── wrangler.toml              // Main configuration file for Cloudflare Workers deployment
```

---

## Detailed File Descriptions

### Root Files

- **README.md**: This document. It provides a detailed explanation of the entire codebase, including file purposes, key methods, and the overall project architecture.

- **bun.lock**: Lock file for the Bun package manager ensuring dependency consistency.

- **package.json**: Defines project dependencies, scripts, metadata, and build instructions.

- **todo.md**: A roadmap for future features, improvements, and bug fixes.

- **tsconfig.json**: Configuration for the TypeScript compiler, specifying settings like module resolution and target ECMAScript version.

- **vitest.config.mts**: Config file for the Vitest test runner, setting up the testing environment and reporters.

- **tailwind.config.js**: Configures Tailwind CSS. Includes custom themes, purging rules, and component variants.

- **wrangler.jsonc & wrangler.toml**: Configuration files for deploying the Cloudflare Worker. They define bindings, namespaces (like HAPPENINGS), build commands, and routes.

### Public Assets

- **public/app.js**: Contains client-side JavaScript that handles user interactions and communicates with the backend API.

- **public/index.html**:

  - This is the main HTML document served to users. It includes a minimal inline script to initialize dark mode based on user preference or system setting.
  - The file includes critical inline CSS for initial color-scheme setup and links to the compiled CSS (output.css) generated from Tailwind CSS.
  - It also sets up basic UI elements like the header, form for adding event links, status bars, and dialogs for image previews and informational content.

- **public/manifest.json**: Provides PWA metadata such as app icons, display settings, and startup configurations.

- **public/output.css**: The compiled CSS generated from the Tailwind input (src/styles.css) file.

- **public/url-utils.js**: Contains client-side utilities for URL manipulation, e.g., parsing query parameters.

### Source Code

#### API & Routing

- **src/api.ts**:

  - Establishes API endpoints that the Cloudflare Worker uses to handle event-related operations.
  - Imports and utilizes the `Router` class from `src/router.ts` to define endpoints for Create, Read, Update, and Delete (CRUD) operations on events.
  - Endpoints include:
    - `GET /api/events`: Retrieves all stored events and their details.
    - `POST /api/events`: Adds a new event. It cleans the URL using a normalization utility before saving.
    - `POST /api/events/analyze`: Uses the `EventParserService` (from services/ai.ts) to parse event details from a given URL. If parsing succeeds, it saves or updates event data.
    - `DELETE /api/events`: Deletes a specific event after validating the URL.
    - Various endpoints for clearing all events (`/api/events/clear`) and forcefully resetting the database (`/api/events/force-clear`).
    - A test endpoint (`POST /api/test/decode`) to demonstrate Unicode escape decoding via the AI service.
    - A proxy endpoint (`GET /api/proxy`) that fetches external resources (like images) while handling CORS and setting appropriate cache headers.

- **src/index.ts**:

  - Serves as the entry point for the Cloudflare Worker.
  - Imports the API router created in `api.ts` and attempts to handle incoming requests through it. If no API route matches, it falls back to serving static assets.
  - Implements the Cloudflare Workers' `fetch` event, ensuring smooth deployment and routing of requests.

- **src/router.ts**:
  - Implements a simple, lightweight routing mechanism.
  - The `Router` class allows routes to be added via an `add` method (which takes an HTTP method, a route path, and a handler).
  - The `handle` method matches incoming requests with registered routes based on both the HTTP method and exact pathname.

#### Services

- **src/services/ai.ts**:

  - Provides the core functionality to parse and extract event details using AI and external APIs.
  - Uses Day.js for robust date/time validation and formatting. Key functionalities include:
    - `validateDateStructure`: Validates various date structures (single, range, series) and returns a formatted date or error.
    - `parseDate` & `parseTime`: Convert string or object-based date/time info into standardized formats. Ensures dates are in full YYYY-MM-DD format and times in 12-hour format with AM/PM.
    - `cleanHtml` & `cleanHtmlForAI`: Remove scripts, styles, and HTML tags to sanitize content before passing it for AI analysis.
    - `parseEventDetails`: The main method that retrieves event content from a URL. It handles caching using Cloudflare KV, identifies and uses custom parsers (like Instagram's), and calls the Groq API for structured data.
    - `parseResponse`: Interprets the AI (Groq) API response to form a complete event object with required fields such as title, date, time, location, description, and image.
    - Fallback handling to ensure that even when parsing fails, a valid—but minimal—event object is returned.
    - Additional helper methods for decoding escape sequences in text.

- **src/services/links.ts**:

  - Manages operations for event links stored in Cloudflare KV.
  - Functions include adding a new link, updating details of an existing event, retrieving all links, and deleting links.
  - Acts as an interface between the API endpoints and the KV storage.

- **src/services/parsers/**:
  - Custom parsers to handle different external event sources.
  - **index.ts**: Serves as an entry point to register and export all available parsers.
  - **instagram-html-extractor.ts**: Contains logic to extract and clean event information specifically from Instagram HTML pages.
  - **instagram.ts**: Builds on the extractor to parse Instagram posts, likely reformatting content for compatibility with the AI analysis.

#### Utilities

- **src/utils/url-utils.ts**:
  - Consists of functions to normalize and manipulate URLs. For example, it might remove query parameters that aren't needed or ensure consistency in URL format.
  - Similar utilities appear on the client-side in `public/url-utils.js` for handling URL-related logic.

#### Styles

- **src/styles.css**:

  - This file provides the base styles for Tailwind CSS by importing the core directives (@tailwind base, components, utilities).
  - It includes custom component styles for a loading placeholder animation, dialogs (including image previews and informational dialogs), and custom responsive adjustments using media queries.
  - The file ensures a consistent look-and-feel in both light and dark modes.

- **tailwind.config.js**:
  - Configures Tailwind CSS by specifying which files to scan for class names (e.g., files in the public folder).
  - Enables dark mode with a class-based system, allowing dynamic theme switching.
  - Extends the default theme with custom colors for app background, borders, and text, ensuring design consistency across the application.
  - Defines custom animations (like pulse-loading and modal-in) along with keyframes to support dynamic visual effects.

### Additional Files

- **worker-configuration.d.ts**:

  - This file includes TypeScript definitions for Cloudflare Worker bindings, ensuring that the environment variables and KV namespaces (e.g., HAPPENINGS, GROQ_API_KEY) adhere to a strict interface.
  - It is regenerated whenever new bindings are added via wrangler.

- **wrangler.jsonc**:

  - This configuration file (with comments) is used by Wrangler to deploy the Cloudflare Worker.
  - It defines the worker name, the entry file (src/index.ts), and compatibility options.
  - The file includes details such as KV namespace bindings (for the HAPPENINGS KV store), secrets (like GROQ_API_KEY), asset bindings (linking to the public folder), and even AI binding configuration for integration with external AI resources.

- **wrangler.toml**:
  - This is the main configuration file for deploying the Cloudflare Worker.
  - It specifies the worker name, entry point (src/index.ts), and compatibility date.
  - It also defines KV namespace bindings and asset configurations, along with environment-specific settings (e.g., for development) to ensure the worker operates correctly in various environments.

### Deployment & Configuration

### Prerequisites

- Bun
- Wrangler CLI (`bun install -g wrangler`)
- A valid [Groq API Key](https://console.groq.com/)
- Cloudflare account

### Setup

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/jacksongoode/happenings.git
   cd happenings
   bun install
   ```

2. Set up secrets using Wrangler:

   ```bash
   wrangler secret put GROQ_API_KEY
   # Follow the prompt to enter your API key
   ```

3. Start the development server:

   ```bash
   bun run dev
   ```

### Deployment

1. Log in to Cloudflare:

   ```bash
   wrangler login
   ```

2. Create a production KV namespace:

   ```bash
   wrangler kv:namespace create HAPPENINGS
   ```

3. Deploy the worker:

   ```bash
   bun run deploy
   ```

---

## Tech Stack

**Frontend**: Vanilla JavaScript, Tailwind CSS, PWA

**Backend**: Cloudflare Workers, TypeScript

**Storage**: Cloudflare KV

**AI Processing**: Groq API integrated with custom parsers

---

## Architecture Diagram

```mermaid
graph TD
    A[Web UI] -->|HTTP Requests| B[Cloudflare Worker]
    subgraph Cloudflare Worker
        B1[API Router (src/api.ts & src/router.ts)]
        B2[KVLinkService (src/services/links.ts)]
        B3[EventParserService (src/services/ai.ts)]
        B1 -->|CRUD Operations| B2
        B1 -->|Analysis Requests| B3
    end
    B --> C[(KV Storage)]
    B3 --> D[Groq API]
    B --> E[Third-party APIs]
    C -->|Persist Data| B2
    D -->|Structured Data| B3
```

---

This documentation should provide new developers and maintainers with an extensive understanding of each component in the codebase, from client-side assets to server-side logic and AI-based event parsing.
