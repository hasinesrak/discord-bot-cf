# Discord Bot CF — Modular Discord Bot on Cloudflare Workers

A modular, extensible Discord bot built for **Cloudflare Workers**, with TinyFish as the search provider. Designed so you can add new tools by dropping in a single file — no wiring changes needed.

## ✨ Features

- **.modular command system** — New commands are self-contained modules. Import + register, done.
- **`.search <query>` prefix command** — Type `.search cats` in any channel, get back rich web results + image gallery.
- **`/search <query>` slash command** — Same functionality, invoked via Discord's command picker.
- **TinyFish-powered** — Text results from TinyFish Search API, images from TinyFish Fetch API.
- **Durable Object Gateway** — Persistent WebSocket to Discord Gateway for real-time prefix command processing.
- **Ed25519-verified** — All interactions verified against Discord's public key.
- **Cron health-checked** — Auto-restarts the Gateway connection if it drops.

## 🏗️ Architecture

```
Discord                  Cloudflare Workers
──────                   ─────────────────

┌─────────────────┐     ┌──────────────────────────────────┐
│  Slash commands  │────▶│  Worker (src/index.js)           │
│  /search         │     │                                  │
│  (POST /)        │◀────│  • Verify signature              │
└─────────────────┘     │  • Dispatch to command handler    │
                        │  • Defer → ctx.waitUntil()        │
┌─────────────────┐     │  • PATCH interaction with results │
│  Prefix commands │     └──────────┬───────────────────────┘
│  .search         │                │
│  (Gateway WS)    │────▶  ┌───────▼───────────────────────┐
└─────────────────┘        │  Durable Object (gateway-do)  │
                           │  • Persistent WebSocket       │
                           │  • Heartbeat every ~40s       │
                           │  • Handles .search prefix     │
                           │  • Auto-reconnect on drop     │
                           └───────▲───────────────────────┘
                                   │
                           ┌───────┴───────────────────────┐
                           │  Cron Trigger (every 5 min)  │
                           │  • Health check Gateway DO   │
                           │  • Restart if disconnected   │
                           └───────────────────────────────┘

                           ┌───────────────────────────────┐
                           │  TinyFish APIs                │
                           │  ├─ Search GET api.search...  │
                           │  └─ Fetch POST api.fetch...   │
                           └───────────────────────────────┘
```

### Data flow for `.search <query>` (prefix)

```
User types: .search cats

   1. Discord Gateway sends MESSAGE_CREATE event
   2. Durable Object receives it via WebSocket
   3. DO parses ".search" prefix, extracts query
   4. DO calls runSearch() — shared logic
   5. TinyFish Search API called (text)
   6. TinyFish Fetch API called (images)
   7. DO sends rich embed + image gallery back to channel
       via POST /channels/{id}/messages
```

## 🚀 Setup

### Prerequisites

- [Node.js](https://nodejs.org/) v18+
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) — `npm install -g wrangler`
- A [Discord Application](https://discord.com/developers/applications)
- A [TinyFish API key](https://agent.tinyfish.ai/api-keys)
- **Cloudflare Workers Paid plan** (required for Durable Objects + Gateway)

### 1. Clone & Install

```bash
cd ~/Research/discord-bot-cf
npm install
```

### 2. Set Secrets

```bash
# Required — from Discord Developer Portal
npx wrangler secret put DISCORD_APP_ID       # General Information > Application ID
npx wrangler secret put DISCORD_PUBLIC_KEY   # General Information > Public Key
npx wrangler secret put DISCORD_BOT_TOKEN    # Bot > Token

# Required — from https://agent.tinyfish.ai/api-keys
npx wrangler secret put TINYFISH_API_KEY

# Optional — for guild-only command registration during dev
npx wrangler secret put DISCORD_GUILD_ID
```

### 3. Enable Privileged Gateway Intents

In Discord Developer Portal → **App → Bot**:
- ✅ **Message Content Intent** — REQUIRED for `.search` prefix commands
- Without this, the Gateway DO receives messages but `content` will be empty

### 4. Register Slash Commands

```bash
# Register globally (takes up to 1 hour to propagate):
DISCORD_APP_ID=xxx DISCORD_BOT_TOKEN=yyy node scripts/register.js

# Or register in a specific guild (instant — recommend for dev):
DISCORD_APP_ID=xxx DISCORD_BOT_TOKEN=yyy DISCORD_GUILD_ID=zzz node scripts/register.js --guild
```

### 5. Deploy

```bash
npx wrangler deploy
```

After deploy:
- Note your worker URL (e.g. `https://discord-bot-cf.yourname.workers.dev`)
- The cron trigger auto-starts the Gateway within 5 minutes
- Or manually start: `curl https://your-worker.workers.dev/gateway/start`

### 6. Connect Discord to Your Worker

In Discord Developer Portal → **App → General Information**:
- Set **Interactions Endpoint URL** to `https://your-worker.workers.dev`
- Save (Discord sends a PING to verify)

### 7. Invite Bot to Server

In Discord Developer Portal → **OAuth2 → URL Generator**:
- Scopes: `bot`, `applications.commands`
- Bot permissions: `Send Messages`, `Embed Links`, `Read Message History`, `Read Messages`
- Use the generated URL

### 8. Verify It Works

```bash
# Check worker health
curl https://your-worker.workers.dev/

# Check Gateway status
curl https://your-worker.workers.dev/gateway/status

# Test in Discord
Type:  .search cats
Type:  /search cats
```

## 🎮 Usage

| Command | Type | Description |
|---------|------|-------------|
| `.search <query>` | Prefix | Search the web — text results + images |
| `/search <query>` | Slash | Same, via command picker |
| `.search <query> location:US language:en` | Prefix | Geo-targeted search (prefix only) |
| `/search <query> location:US language:en` | Slash | Geo-targeted search (via options) |

## 🧩 Adding New Commands (Tools)

The modular system lets you add new tools in 2 steps.

### Example: `/say` command

**Step 1:** Create `src/commands/say.js`

```js
export const sayCommand = {
  definition: {
    name: 'say',
    description: 'Make the bot say something',
    options: [{
      type: 3, name: 'text', description: 'What to say', required: true,
    }],
  },
  async handler(ctx) {
    const text = ctx.getOption('text');
    return new Response(JSON.stringify({
      type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
      data: { content: text },
    }), { headers: { 'Content-Type': 'application/json' } });
  },
};
```

**Step 2:** Register in `src/core/handler.js`

```js
import { sayCommand } from '../commands/say.js';
registry.set('say', sayCommand);
```

### Example: Adding a `.weather` prefix command

**Step 1:** Create `src/commands/weather.js` with your handler

**Step 2:** In `src/discord/gateway-do.js`, add the prefix check:

```js
// In handleMessageCreate():
if ((match = content.match(/^\.weather\s+(.+)/i))) {
  this.processWeather(match[1], message.channel_id, author.username);
}
```

That's it. The command logic is fully decoupled from the transport layer.

## ⚡ Deferred Command Pattern

For commands that take time (search, AI calls, etc.), use the deferred pattern:

1. Return `type: 5` (DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE) immediately
2. In `index.js`, schedule `ctx.waitUntil(yourAsyncFunction(cmdCtx))`
3. When done, call `editOriginal()` to update the thinking message

See `commands/search.js` for a complete example.

## 🔧 Configuration Reference

### Environment Variables

| Variable | Required | Source |
|----------|----------|--------|
| `DISCORD_APP_ID` | ✅ | Discord Portal > General Information |
| `DISCORD_PUBLIC_KEY` | ✅ | Discord Portal > General Information |
| `DISCORD_BOT_TOKEN` | ✅ | Discord Portal > Bot |
| `TINYFISH_API_KEY` | ✅ | https://agent.tinyfish.ai/api-keys |
| `DISCORD_GUILD_ID` | Optional | Dev server for instant command registration |

### Durable Objects (wrangler.toml)

The `DISCORD_GATEWAY_DO` binding connects the worker to the Gateway DO:
- **Class**: `DiscordGatewayDO` (in `src/discord/gateway-do.js`)
- **Cron**: `*/5 * * * *` — checks Gateway health every 5 minutes
- **Paid plan required**: Durable Objects aren't available on the free Workers plan

If you're on the free plan, remove the `[[durable_objects.bindings]]` and `[[migrations]]` sections from `wrangler.toml`. The bot will work with `/search` slash commands only.

## 📁 Project Structure

```
src/
├── index.js                 # Entry point — HTTP router, cron handler
├── discord/
│   ├── verify.js            # Ed25519 signature verification
│   ├── api.js               # Discord REST API (register, followup, edit)
│   └── gateway-do.js        # Durable Object — persistent Gateway WebSocket
├── core/
│   ├── handler.js           # Command registry — import + one line
│   ├── context.js           # CommandContext — transport-agnostic command input
│   └── search-runner.js     # Shared search logic (text + images)
├── commands/
│   ├── search.js            # /search slash command
│   └── __example__.js       # Template for new commands
├── providers/
│   └── tinyfish.js          # TinyFish Search + Fetch API client
├── utils/
│   ├── embed.js             # Discord embed builders
│   └── helpers.js           # Constants, env accessors
scripts/
└── register.js              # Slash command registration
```

## 📜 License

MIT
