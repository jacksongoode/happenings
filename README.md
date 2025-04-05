# Happenings

Happenings helps you collect event details with friends. Just paste a URL, and it uses AI (gross I know) and custom logic to automatically pull out the event's title, date, time, location, and more. The backend runs as a Cloudflare Worker (TypeScript) for speed, using Cloudflare KV to store the events. The frontend is built with TypeScript and styled with Tailwind CSS. We use Groq for speed.

## Organization

- **client/**: Contains the code for the user interface (what you see in the browser).
- **common/**: Holds code shared between the client and the backend.
- **src/**: Contains the backend code that runs on Cloudflare Workers (handling requests, parsing, saving data).
- **dist/**: Where the built, ready-to-deploy code ends up after running build commands.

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

