# Happenings

A way to collect events with friends. This project automatically parses event details from URLs using AI and custom parsers. It is built on Cloudflare Workers, uses Cloudflare KV for storage, and integrates with the Groq API for detailed event extraction.

## Overview

Happenings is an event management and parsing application. It leverages AI-powered techniques and custom parsers to extract event details—such as title, date, time, location, price, and description—from various URL sources (including social platforms like Instagram). The project is deployed as a Cloudflare Worker, ensuring low latency and scalability. KV storage is used for persistence of event links and parsed details.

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

## Core Directories

- **client/**: Frontend source code (TypeScript, HTML, CSS, PWA Manifest).
- **common/**: Shared code (types, utilities) used by both client and server.
- **src/**: Backend Cloudflare Worker source code (TypeScript).
- **dist/**: Build output directory (compiled client assets and worker script).
