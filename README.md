# Happenings

Happenings helps you log and remember the events around you.

Too often links and photos get lost. They might be posted in chats with friends, a photo of a flier around town, or accounts that you meant to check for new events. It's a fragmented ecosystem and one always vying for your attention.

Happenings is intended to be a calm tool, that lets you drop links, photos, calendars or a short note about an event and surface just the details you need at a glance - name, time, place, a photo, price, and some details. If the parser gets it wrong you can always edit it.

Instagram pages and ICS calendars can also be added, with daily updates to catch any new listings. Events can then be loaded into your calendar with a calendar subscription link personal to you.

## Technical details

Under the hood, Happenings has a bit of parsing logic that feeds an LLM via any standard compatible endpoint. The backend runs as a Cloudflare Worker (D1 and KV for data and R2 for images). The frontend is styled with Tailwind CSS and uses Lucide for icons.

<details>
<summary><h2>Deploy your own instance</h2></summary>

### Prerequisites

- [Bun](https://bun.sh), [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/), a Cloudflare account, and an [OpenRouter API key](https://openrouter.ai/keys) (or your own model endpoint, see below)

### Setup

```bash
git clone https://github.com/jacksongoode/happenings.git
cd happenings
bun install
```

Create `.dev.vars` with your keys (it overrides `wrangler.toml` `[vars]` locally):

```bash
OPENROUTER_API_KEY=...
SCRAPINGANT_API_KEY=... # optional, free fallback fetcher for sites that block Workers
```

Update `wrangler.toml` with your Cloudflare resource IDs.

### Cloudflare resources

```bash
wrangler login
wrangler kv namespace create HAPPENINGS
wrangler r2 bucket create happenings-images
wrangler d1 create happenings-db
```

Set secrets: `wrangler secret put OPENROUTER_API_KEY`

### Models

`AI_PROVIDER` / `TEXT_MODEL` pick the text model and `VISION_PROVIDER` / `VISION_MODEL` the photo model (both default to the text settings). A provider is one of:

- `openrouter`: uses `OPENROUTER_API_KEY`
- `cloudflare`: Workers AI through the `AI` binding
- any OpenAI-compatible base URL, e.g. a local Ollama or llama.cpp server, with an optional `AI_API_KEY`

```bash
AI_PROVIDER=http://localhost:11434/v1
TEXT_MODEL=gemma3:12b
```

A deployed Worker can't reach `localhost`, so point it at a public URL (or a tunnel) instead.

### Deploy

```bash
bun run deploy
```

### Dev

```bash
bun run dev
```

</details>
