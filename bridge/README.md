# Discord Gateway Bridge

A lightweight standalone Node.js script that connects to Discord's Gateway via WebSocket and forwards `.search` prefix commands to your Cloudflare Worker.

**This replaces the Durable Object Gateway DO**, letting the bot work on Cloudflare's **free plan**.

## How it works

```
User types: .search cats in Discord
       │
       ▼
Gateway Bridge (WebSocket to Discord Gateway)
       │  POST /webhook { channel_id, query, username }
       ▼
Cloudflare Worker (your free worker)
       │  TinyFish Search + Fetch APIs
       │  POST /channels/{id}/messages
       ▼
Rich embed appears in Discord
```

## Setup

### 1. Deploy the Cloudflare Worker first

```bash
cd ..
npx wrangler deploy
```

### 2. Set the bridge secret

```bash
npx wrangler secret put BRIDGE_SECRET
# Enter a random string — use the same one in step 3
```

### 3. Run the bridge

```bash
# Install dependencies (Node.js built-in, no npm install needed)
DISCORD_BOT_TOKEN=MTE... \
WORKER_WEBHOOK_URL=https://your-worker.workers.dev/webhook \
BRIDGE_SECRET=your-shared-secret \
node gateway-bridge.js
```

### 4. Keep it alive with PM2 (recommended)

```bash
npm install -g pm2
pm2 start gateway-bridge.js --name discord-bridge -- \
  --token MTE... \
  --webhook https://your-worker.workers.dev/webhook \
  --secret your-shared-secret
pm2 save
pm2 startup
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DISCORD_BOT_TOKEN` | ✅ | Discord bot token |
| `WORKER_WEBHOOK_URL` | ✅ | `https://your-worker.workers.dev/webhook` |
| `BRIDGE_SECRET` | Optional | Shared secret for webhook auth |

## Adding more prefix commands

In `gateway-bridge.js`, add a new match in the `handleMessage` function:

```js
// In handleMessage():
if ((match = content.match(/^\.weather\s+(.+)/i))) {
  forwardToWorker({
    channel_id: message.channel_id,
    query: match[1],
    command: 'weather',  // <-- add command type
    username: author.username,
  });
}
```

Then handle it in your Worker's `/webhook` endpoint.

## Requirements

- Node.js 18+ (WebSocket support built in)
- A server to run it on (VPS, Raspberry Pi, or even a GitHub Actions runner)
- No npm dependencies — pure Node.js built-ins only (fetch, WebSocket)
