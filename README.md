# Happenings

Happenings helps you collect event details with friends. Just paste a URL or upload a photo and it will parse the details via some logic and **Groq** to pull out the event's title, date, time, location, and more. The backend runs as a **Cloudflare Worker** for speed, using **Cloudflare KV** for event data storage and potentially **Cloudflare R2** for storing images. The frontend is styled with Tailwind CSS, and uses **Lucide** for icons.

<details>
<summary>Deploy your own instance</summary>

### Prerequisites

- [Bun](https://bun.sh), [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/), [Groq API Key](https://console.groq.com/), Cloudflare account

### Setup

```bash
git clone https://github.com/jacksongoode/happenings.git
cd happenings
bun install
```

Copy `.dev.vars.example` to `.dev.vars` and fill in your keys. Update `wrangler.toml` with your Cloudflare resource IDs.

### Cloudflare resources

```bash
wrangler login
wrangler kv:namespace create HAPPENINGS --preview=false
wrangler r2 bucket create happenings-images
wrangler d1 create happenings-db
```

Set secrets: `wrangler secret put GROQ_API_KEY`

### Deploy

```bash
bun run deploy
```

### Dev

```bash
bun run dev
```

</details>
