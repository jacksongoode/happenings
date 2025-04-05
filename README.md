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
├── client/
│   ├── index.html            # Main HTML file for the client UI
│   ├── js/                   # Client-side TypeScript source files
│   │   ├── api.ts
│   │   ├── app.ts
│   │   ├── theme.ts
│   │   ├── ui.ts
│   │   └── utils.ts
│   ├── manifest.json         # PWA manifest
│   └── styles/
│       └── main.css          # Tailwind CSS input
├── common/
│   ├── types.ts              # Shared TypeScript types
│   └── utils/
│       └── url-utils.ts      # Shared URL utilities
├── dist/
│   ├── client/               # Built client assets
│   │   ├── bundle.js
│   │   ├── index.html
│   │   ├── manifest.json
│   │   └── styles.css
│   └── worker.js             # Built worker script
├── examples.md
├── package.json
├── src/
│   ├── api.ts
│   ├── index.ts              # Worker entry point
│   ├── router.ts
│   ├── services/
│   │   ├── ai.ts
│   │   ├── links.ts
│   │   └── parsers/
│   │       ├── index.ts
│   │       └── instagram.ts
│   └── utils/
│       └── auth-utils.ts     # Server-side auth utilities
├── tailwind.config.js
├── todo.md
├── tsconfig.json
├── vitest.config.mts
├── worker-configuration.d.ts
└── wrangler.toml
```

---

## Detailed File Descriptions

### Root Files

- **README.md**: This document.
- **bun.lock**: Lock file for Bun.
- **package.json**: Project dependencies, scripts, metadata.
- **examples.md**: Contains usage examples.
- **todo.md**: Future tasks and enhancements.
- **tsconfig.json**: TypeScript compiler configuration.
- **vitest.config.mts**: Vitest test runner configuration.
- **tailwind.config.js**: Tailwind CSS configuration.
- **wrangler.toml**: Main Cloudflare Worker deployment configuration.

### `client/`

- Contains client-side source code (TypeScript, HTML, CSS).
  - **index.html**: Main HTML file.
  - **js/**: Client-side TypeScript modules (built into `dist/client/bundle.js`).
  - **manifest.json**: PWA manifest.
  - **styles/main.css**: Tailwind CSS input (built into `dist/client/styles.css`).

### `dist/`

- Contains the built/compiled output files ready for deployment.
  - **client/**: Built client-side assets.
    - `bundle.js`, `bundle.js.map`: Compiled and minified client JavaScript and its source map.
    - `index.html`: Processed HTML file for the client.
    - `manifest.json`: Copied PWA manifest.
    - `styles.css`: Compiled and minified CSS.
  - `worker.js`: Compiled Cloudflare Worker code.

### `common/`

- Contains shared code (types, utilities) used by both client and server.

### `src/`

- Contains the server-side source code for the Cloudflare Worker.
  - **api.ts**: Defines API endpoints and integrates services.
  - **index.ts**: Cloudflare Worker entry point, routing requests.
  - **router.ts**: Simple HTTP request router.
  - **services/**: Core business logic.
    - `ai.ts`: AI-based event parsing service using Groq API.
    - `links.ts`: Service for managing event links in Cloudflare KV.
    - `parsers/**`: Custom parsers for specific websites (e.g., `instagram.ts`).
  - **utils/**: Reusable server-side utility functions.
    - `auth-utils.ts`: TypeScript utilities for authentication/authorization.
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

**Frontend**: TypeScript, Tailwind CSS, PWA (from `client/` built to `dist/client/`)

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

```