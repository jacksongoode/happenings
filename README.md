# Happenings

Happenings helps you collect event details with friends. Just paste a URL or upload a photo and it will parse the details via some logic and **Groq** to pull out the event's title, date, time, location, and more. The backend runs as a **Cloudflare Worker** for speed, using **Cloudflare KV** for event data storage and potentially **Cloudflare R2** for storing images. The frontend is styled with Tailwind CSS, and uses **Lucide** for icons.

## Organization

- **client/**: Contains the code for the user interface (what you see in the browser).
- **common/**: Holds code shared between the client and the backend.
- **src/**: Contains the backend code that runs on Cloudflare Workers (handling requests, parsing, saving data).
- **dist/**: Where the built, ready-to-deploy code ends up after running build commands.

## Deployment & Configuration

Essential steps to deploy your own instance.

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

2. Configure `wrangler.toml`:

   - Open `wrangler.toml`. You'll add resource IDs/names to this file in the Deployment steps.

3. Set up secrets using Wrangler:

   ```bash
   wrangler secret put GROQ_API_KEY
   # Add any other required secrets
   # wrangler secret put YOUR_SECRET_NAME
   ```

4. Start development server (optional):

   ```bash
   bun run dev
   ```

   Access locally via the URL provided by Wrangler (e.g., `http://localhost:8787`).

### Deployment

1. Log in to Cloudflare:

   ```bash
   wrangler login
   ```

2. Create Cloudflare resources & update `wrangler.toml`:

   **KV Namespace:**

   ```bash
   wrangler kv:namespace create HAPPENINGS --preview=false
   ```

   - Copy the resulting `id` and paste it into the `[[kv_namespaces]]` section of `wrangler.toml` (ensure the `binding` matches).

   **R2 Bucket (Optional):**

   ```bash
   wrangler r2 bucket create YOUR_BUCKET_NAME
   ```

   - Add `bucket_name = "YOUR_BUCKET_NAME"` and a `binding` to the `[[r2_buckets]]` section in `wrangler.toml`.

3. Build and deploy:

   ```bash
   bun run deploy
   ```

   Your application will be live at the URL provided by Wrangler.
