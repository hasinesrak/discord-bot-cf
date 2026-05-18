#!/usr/bin/env node
// ──────────────────────────────────────────────
// gateway-bridge.js — Standalone Discord Gateway bridge
// ──────────────────────────────────────────────
//
// Connects to Discord's Gateway via WebSocket, listens for
// .search prefix commands, and forwards them to the Cloudflare
// Worker via HTTP POST /webhook.
//
// This replaces the Durable Object Gateway DO approach,
// so the bot works on Cloudflare's FREE plan.
//
// Requirements:
//   - Node.js 18+
//   - DISCORD_BOT_TOKEN (set via env or .env file)
//   - WORKER_WEBHOOK_URL (your Cloudflare Worker webhook endpoint)
//   - BRIDGE_SECRET (shared secret for webhook auth)
//
// Usage:
//   export DISCORD_BOT_TOKEN=MTE...
//   export WORKER_WEBHOOK_URL=https://your-worker.workers.dev/webhook
//   export BRIDGE_SECRET=your-shared-secret
//   node gateway-bridge.js
//
// Or use .env file:
//   DISCORD_BOT_TOKEN=... node gateway-bridge.js
//
// Keep alive with PM2 or systemd:
//   npm install -g pm2
//   pm2 start gateway-bridge.js --name discord-bridge
// ──────────────────────────────────────────────

// Load .env if available
try {
  const { readFileSync } = require('fs');
  const envFile = readFileSync('.env', 'utf-8');
  for (const line of envFile.split('\n')) {
    const match = line.match(/^\s*([\w_]+)=(.*)$/);
    if (match) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
} catch {}

const TOKEN        = process.env.DISCORD_BOT_TOKEN;
const WEBHOOK_URL  = process.env.WORKER_WEBHOOK_URL;
const BRIDGE_SECRET = process.env.BRIDGE_SECRET || '';

if (!TOKEN || !WEBHOOK_URL) {
  console.error('');
  console.error('❌ Missing required environment variables:');
  console.error('   DISCORD_BOT_TOKEN    — your Discord bot token');
  console.error('   WORKER_WEBHOOK_URL   — https://your-worker.workers.dev/webhook');
  console.error('');
  console.error('   Optional: BRIDGE_SECRET — shared secret for webhook auth');
  console.error('');
  process.exit(1);
}

const GATEWAY_VERSION = '10';
const ENCODING = 'json';
const RECONNECT_DELAY = 5000;

let ws = null;
let heartbeatTimer = null;
let lastSeq = null;
let sessionId = null;

async function main() {
  console.log('🎧 Discord Gateway Bridge starting...');

  while (true) {
    try {
      await connect();
    } catch (err) {
      console.error('Fatal connection error:', err.message);
    }

    console.log(`🔄 Reconnecting in ${RECONNECT_DELAY}ms...`);
    await sleep(RECONNECT_DELAY);
  }
}

async function connect() {
  // Get gateway URL
  const gwRes = await fetch('https://discord.com/api/v10/gateway/bot', {
    headers: { 'Authorization': `Bot ${TOKEN}` },
  });

  if (!gwRes.ok) {
    const body = await gwRes.text().catch(() => '');
    throw new Error(`Gateway endpoint error (${gwRes.status}): ${body}`);
  }

  const { url: gwUrl } = await gwRes.json();
  const wsUrl = `${gwUrl}?v=${GATEWAY_VERSION}&encoding=${ENCODING}`;

  console.log(`🔌 Connecting to ${wsUrl}...`);

  ws = new WebSocket(wsUrl);

  ws.on('open', () => {
    console.log('✅ Connected to Discord Gateway');
  });

  ws.on('message', (data) => {
    try {
      const payload = JSON.parse(data.toString());
      handlePayload(payload);
    } catch (err) {
      console.error('Failed to parse payload:', err.message);
    }
  });

  ws.on('close', (code, reason) => {
    console.log(`🔌 Disconnected (code: ${code}, reason: ${reason || 'none'})`);
    cleanup();
  });

  ws.on('error', (err) => {
    console.error('⚠️ WebSocket error:', err.message);
  });

  // Wait for close before returning (so reconnection logic kicks in)
  return new Promise((resolve) => {
    ws.on('close', () => resolve());
  });
}

function handlePayload(payload) {
  const { op, t: eventType, d: data, s: seq } = payload;

  if (seq != null) lastSeq = seq;

  switch (op) {
    case 10: // Hello
      console.log(`💓 Hello received — heartbeat interval: ${data.heartbeat_interval}ms`);
      startHeartbeat(data.heartbeat_interval);
      identify();
      break;

    case 0: // Dispatch
      handleDispatch(eventType, data);
      break;

    case 11: // Heartbeat ACK
      // All good
      break;

    case 7: // Reconnect
      console.log('🔄 Server requested reconnect');
      reconnect();
      break;

    case 9: // Invalid Session
      console.log('⚠️ Invalid session — re-identifying');
      sessionId = null;
      identify();
      break;
  }
}

function handleDispatch(eventType, data) {
  switch (eventType) {
    case 'READY':
      console.log(`✅ Bot ready as @${data.user.username} (${data.user.id})`);
      sessionId = data.session_id;
      console.log(`📡 Connected to ${data.guilds.length} guilds`);
      break;

    case 'RESUMED':
      console.log('✅ Session resumed');
      break;

    case 'MESSAGE_CREATE':
      handleMessage(data);
      break;
  }
}

function handleMessage(message) {
  const content = message.content || '';
  const author = message.author;

  // Ignore bot messages
  if (author?.bot) return;

  let match;

  // ── .search <query> ─────────────────────
  if ((match = content.match(/^\.search\s+(.+)/i))) {
    const query = match[1].trim();
    if (query) {
      console.log(`🔍 [.search] "${query}" — @${author.username} in #${message.channel_id}`);
      forwardToWorker({
        channel_id: message.channel_id,
        query,
        username: author.username,
      });
    }
    return;
  }

  // ── Future: add more prefix commands here ──
  // if ((match = content.match(/^\.weather\s+(.+)/i))) { ... }
}

async function forwardToWorker(payload) {
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(BRIDGE_SECRET ? { 'X-Bridge-Key': BRIDGE_SECRET } : {}),
      },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      console.log(`  ✅ Forwarded to worker (${res.status})`);
    } else {
      const body = await res.text().catch(() => '');
      console.error(`  ❌ Worker returned ${res.status}: ${body}`);
    }
  } catch (err) {
    console.error(`  ❌ Failed to reach worker: ${err.message}`);
  }
}

function identify() {
  const payload = {
    op: 2, // IDENTIFY
    d: {
      token: TOKEN,
      intents: 1 << 15, // MESSAGE_CONTENT (GUILD_MESSAGES)
      properties: {
        os: process.platform,
        browser: 'gateway-bridge',
        device: 'gateway-bridge',
      },
    },
  };
  ws.send(JSON.stringify(payload));
}

function startHeartbeat(intervalMs) {
  if (heartbeatTimer) clearInterval(heartbeatTimer);

  heartbeatTimer = setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        op: 1, // HEARTBEAT
        d: lastSeq ?? null,
      }));
    } else {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }, intervalMs);
}

function reconnect() {
  cleanup();
  // The main loop will handle reconnection
}

function cleanup() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (ws) {
    try { ws.close(1000, 'Cleanup'); } catch {}
    ws = null;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Start
main();
