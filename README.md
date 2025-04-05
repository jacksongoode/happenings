# Happenings

A way to collect events with friends. This project automatically parses event details from URLs using AI and custom parsers. It is built on Cloudflare Workers, uses Cloudflare KV for storage, and integrates with the Groq API for detailed event extraction.

---

## Core Directories

- **client/**: Frontend source code (TypeScript, HTML, CSS, PWA Manifest).
- **common/**: Shared code (types, utilities) used by both client and server.
- **src/**: Backend Cloudflare Worker source code (TypeScript).
- **dist/**: Build output directory (compiled client assets and worker script).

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

## Deployment & Configuration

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

## Stack

**Frontend**: TypeScript, Tailwind CSS, PWA (from `client/` built to `dist/client/`)

**Backend**: Cloudflare Workers (TypeScript, built to `dist/worker.js`), Bun

**Storage**: Cloudflare KV

**AI Processing**: Groq API integrated with custom parsers

This documentation should provide new developers and maintainers with an extensive understanding of each component in the codebase, from client-side assets to server-side logic and AI-based event parsing.
