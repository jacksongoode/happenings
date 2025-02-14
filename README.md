# Happenings

A way to collect events with friends. Automatically parses event details from URLs using AI (ew!). Built on Cloudflare Workers with KV storage and Groq integration.

## ✨ Features

- AI-powered event detail extraction (dates, location, prices)
- Real-time sync via Cloudflare KV
- Custom parsers for popular platforms (Instagram)

## 🏗 Architecture

```mermaid
graph TD
    A[Web UI] -->|HTTP Requests| B[Cloudflare Worker]
    subgraph Cloudflare Worker
        B1[API Router]
        B2[KVLinkService]
        B3[EventParserService]
        B1 -->|CRUD Operations| B2
        B1 -->|Analysis Requests| B3
    end
    B --> C[(KV Storage)]
    B3 --> D[Groq API]
    B --> E[Third-party APIs]
    C -->|Persist Data| B2
    D -->|Structured Data| B3
```

## 🚀 Quick Start

### Prerequisites

- Bun
- Wrangler CLI (`bun install -g wrangler`)
- [Groq API Key](https://console.groq.com/)
- Cloudflare account

### Setup

1. Clone & install:

```bash
git clone https://github.com/jacksongoode/happenings.git
cd happenings
bun install
```

2. Configure secrets:

```bash
wrangler secret put GROQ_API_KEY
# Follow prompts to enter your API key
```

3. Start dev server:

```bash
bun run dev
```

## 🌐 Deployment

1. Login to Cloudflare:

```bash
wrangler login
```

2. Create production KV namespace:

```bash
wrangler kv:namespace create HAPPENINGS
```

3. Deploy:

```bash
bun run deploy
```

## 🔧 Configuration

Key files:

- `wrangler.jsonc` - Cloudflare bindings
- `src/services/links.ts` - Storage logic
- `public/app.js` - Frontend core

Environment Variables:

```env
GROQ_API_KEY=your_api_key_here
```

## 📚 Tech Stack

**Frontend**
Vanilla JS + CSS Variables + PWA

**Backend**
Cloudflare Workers + TypeScript

**Storage**
Cloudflare KV

**AI**
Groq API + Custom Parsers
