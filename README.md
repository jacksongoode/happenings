# Happenings

A way to collect events with friends. This project automatically parses event details from URLs using AI and custom parsers. It is built on Cloudflare Workers, uses Cloudflare KV for storage, and integrates with the Groq API for detailed event extraction.

---

## Table of Contents

1. [Overview](#overview)
2. [File Structure](#file-structure)
3. [Detailed File Descriptions](#detailed-file-descriptions)
   - [Root Files](#root-files)
   - [`client/`](#client)
   - [`dist/`](#dist)
   - [`public/`](#public)
   - [`scripts/`](#scripts)
   - [`src/`](#src)
   - [Additional Files](#additional-files)
4. [Deployment & Configuration](#deployment--configuration)
5. [Tech Stack](#tech-stack)
6. [Architecture Diagram](#architecture-diagram)

---

## Overview

Happenings is an event management and parsing application. It leverages AI-powered techniques and custom parsers to extract event details—such as title, date, time, location, price, and description—from various URL sources (including social platforms like Instagram). The project is deployed as a Cloudflare Worker, ensuring low latency and scalability. KV storage is used for persistence of event links and parsed details.

---

## File Structure

```
./
├── README.md
├── bun.lock
├── client
│   ├── services
│   └── styles
├── dist
│   ├── client
│   │   ├── bundle.js
│   │   ├── bundle.js.map
│   │   ├── index.html
│   │   ├── manifest.json
│   │   └── styles.css
│   ├── worker.js
│   └── worker.js.map
├── examples.md                // Additional example documentation (Consider removing if examples/ dir is gone)
├── package.json               // Project metadata and dependency manifest
├── public                     // Client-side assets served directly
│   ├── bundle.js             // Bundled client-side JavaScript (output)
│   ├── index.html            // Main entry-point for the web UI
│   ├── js                    // Client-side JavaScript source files
│   │   ├── api.js            // Client-side API interaction logic
│   │   ├── app.js            // Main client application logic
│   │   ├── theme.js          // Client-side theme (e.g., dark mode) handling
│   │   ├── ui.js             // UI manipulation and component logic
│   │   └── utils.js          // Client-side utility functions (e.g., URL parsing)
│   ├── manifest.json         // PWA manifest with installation metadata
│   └── styles.css            // Compiled Tailwind CSS output
├── scripts                    // Build or utility scripts (if any)
├── src                        // Server-side source code (Cloudflare Worker)
│   ├── api.ts                // API endpoints for event processing and CRUD operations
│   ├── auth.js               // Server-side authentication helpers (Consider moving/renaming if TS)
│   ├── index.ts              // Entry point for the Cloudflare Worker
│   ├── router.ts             // Lightweight router for handling HTTP requests
│   ├── services             // Contains business logic and external integrations
│   │   ├── ai.ts             // AI-powered event detail parser
│   │   ├── links.ts          // Handles KV operations for event links
│   │   └── parsers           // Custom parsers for different event sources
│   │       ├── index.ts      // Aggregates and exports individual parsers
│   │       └── instagram.ts  // Specialized parser for Instagram event posts
│   ├── styles
│   │   └── main.css          // Tailwind CSS input file
│   ├── theme.js              // Server-side theme logic (if any, might be client-only)
│   └── utils                 // Reusable utility modules
│       ├── auth.ts           // Server-side authentication utilities
│       └── url-utils.ts      // URL normalization utilities for server-side logic
├── tailwind.config.js         // Configuration for Tailwind CSS
├── todo.md                    // List of future tasks and enhancements
├── tsconfig.json              // TypeScript compiler configuration
├── vitest.config.mts          // Vitest configuration for unit testing
├── worker-configuration.d.ts  // Type definitions for Cloudflare Worker configuration
└── wrangler.toml              // Main configuration file for Cloudflare Workers deployment
```

---

## Detailed File Descriptions

### Root Files

- **README.md**: This document.
- **bun.lock**: Lock file for Bun.
- **package.json**: Project dependencies, scripts, metadata.
- **examples.md**: Documentation for examples (Consider removing if `examples/` directory is gone).
- **todo.md**: Future tasks and enhancements.
- **tsconfig.json**: TypeScript compiler configuration.
- **vitest.config.mts**: Vitest test runner configuration.
- **tailwind.config.js**: Tailwind CSS configuration.
- **wrangler.toml**: Main Cloudflare Worker deployment configuration.

### `client/`

- Contains client-side source code, possibly for a separate build process or framework integration (Structure needs clarification based on usage).
  - **services/**: Client-specific services.
  - **styles/**: Client-specific styles.

### `dist/`

- Contains the built/compiled output files ready for deployment.
  - **client/**: Built client-side assets.
    - `bundle.js`, `bundle.js.map`: Compiled and minified client JavaScript and its source map.
    - `index.html`: Processed HTML file for the client.
    - `manifest.json`: Copied PWA manifest.
    - `styles.css`: Compiled and minified CSS.
  - `worker.js`, `worker.js.map`: Compiled Cloudflare Worker code and its source map.

### `public/`

- Contains static assets served directly or processed during the build.
  - **index.html**: Main HTML entry point for the web UI.
  - **js/**: Directory for client-side JavaScript modules.
    - `api.js`: Handles communication with the backend API.
    - `app.js`: Core client-side application logic, event listeners, and state management.
    - `theme.js`: Manages theme switching (e.g., light/dark mode).
    - `ui.js`: Functions for manipulating the DOM and updating UI components.
    - `utils.js`: Client-side utility functions (e.g., URL parsing, data formatting).
  - **manifest.json**: PWA manifest file.
  - **styles.css**: Compiled CSS output from Tailwind (`src/styles/main.css`).
  - **bundle.js**: Bundled output of the client-side JavaScript (`public/js/*`).

### `scripts/`

- Contains helper scripts for building, deploying, or other development tasks. (Contents need specific description if available).

### `src/`

- Contains the server-side source code for the Cloudflare Worker.
  - **api.ts**: Defines API endpoints and integrates services.
  - **auth.js**: Server-side authentication logic (Consider converting to TypeScript: `src/utils/auth.ts` seems more appropriate).
  - **index.ts**: Cloudflare Worker entry point, routing requests.
  - **router.ts**: Simple HTTP request router.
  - **services/**: Core business logic.
    - `ai.ts`: AI-based event parsing service using Groq API.
    - `links.ts`: Service for managing event links in Cloudflare KV.
    - `parsers/**`: Custom parsers for specific websites (e.g., `instagram.ts`).
  - **styles/**: Source CSS files.
    - `main.css`: Main Tailwind CSS input file including custom styles and directives.
  - **theme.js**: Potentially server-side theme logic, though usually handled client-side (`public/js/theme.js`).
  - **utils/**: Reusable server-side utility functions.
    - `auth.ts`: TypeScript utilities for authentication/authorization.
    - `url-utils.ts`: Server-side URL normalization and manipulation.

### Additional Files

- **worker-configuration.d.ts**: TypeScript definitions for Cloudflare Worker bindings (KV namespaces, secrets).

---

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

   _(Note: Ensure the `dev` script in `package.json` correctly handles the new structure, potentially building to `dist/` and serving from there or using `public/` directly depending on the setup)_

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

   _(Note: Ensure the `deploy` script builds correctly to `dist/` and `wrangler.toml` points to the correct build output directories/files)_

---

## Tech Stack

**Frontend**: Vanilla JavaScript, Tailwind CSS, PWA (served from `public/` or built to `dist/client/`)

**Backend**: Cloudflare Workers (TypeScript, built to `dist/worker.js`), Bun

**Storage**: Cloudflare KV

**AI Processing**: Groq API integrated with custom parsers

---

## Architecture Diagram

```mermaid
graph TD
    A[Web UI (public/ or dist/client)] -->|HTTP Requests| B[Cloudflare Worker (dist/worker.js)]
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

```

```
