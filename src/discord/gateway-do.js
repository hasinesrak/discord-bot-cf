// ──────────────────────────────────────────────
// Discord Gateway — Durable Object
// ──────────────────────────────────────────────
//
// Maintains a persistent WebSocket connection to Discord's Gateway
// for receiving MESSAGE_CREATE events (prefix commands like .search).
//
// Activated automatically when the main worker starts up.
// Stays alive as long as the WebSocket is open.
//

import { runSearch } from '../core/search-runner.js';
import { errorEmbed } from '../utils/embed.js';

const GATEWAY_VERSION = '10';
const ENCODING = 'json';
const RECONNECT_DELAY_MS = 5000;

export class DiscordGatewayDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.ws = null;
    this.heartbeatTimer = null;
    this.lastSeq = null;
    this.sessionId = null;
    this.reconnecting = false;
    this.isRunning = false;

    // Alarm-based health check — keeps the DO alive and reconnects if dropped
    this.state.storage.deleteAlarm().catch(() => {}); // cancel any pending alarm
  }

  // ── HTTP entry point from main worker ──────
  async fetch(request) {
    const url = new URL(request.url);

    switch (url.pathname) {
      case '/start':
        // Start or check the Gateway connection
        if (!this.isRunning) {
          this.startGateway().catch(err => {
            console.error('Gateway startup failed:', err);
          });
        }
        return new Response(JSON.stringify({
          status: this.isRunning ? 'connected' : 'starting',
        }), { headers: { 'Content-Type': 'application/json' } });

      case '/status':
        return new Response(JSON.stringify({
          connected: this.ws?.readyState === WebSocket.OPEN,
          sessionId: this.sessionId,
          running: this.isRunning,
        }), { headers: { 'Content-Type': 'application/json' } });

      default:
        return new Response('Gateway DO ready', { status: 200 });
    }
  }

  // ── Alarm handler — periodic health checks ──
  async alarm() {
    console.log('⏰ DO health check alarm fired');

    // If the WebSocket is gone or errored, restart
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (!this.reconnecting) {
        console.log('🔄 Gateway connection lost — restarting...');
        this.startGateway().catch(err => {
          console.error('Gateway restart failed:', err);
        });
      }
    }

    // Set next alarm in 60 seconds
    await this.state.storage.setAlarm(Date.now() + 60_000);
  }

  // ── Connect to Discord Gateway ──────────────
  async startGateway() {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      // Get Gateway URL from Discord
      const gwRes = await fetch('https://discord.com/api/v10/gateway/bot', {
        headers: {
          'Authorization': `Bot ${this.env.DISCORD_BOT_TOKEN}`,
        },
      });

      if (!gwRes.ok) {
        const body = await gwRes.text().catch(() => '');
        throw new Error(`Gateway bot endpoint error (${gwRes.status}): ${body}`);
      }

      const { url: gwUrl } = await gwRes.json();
      if (!gwUrl) throw new Error('No gateway URL returned');

      const wsUrl = `${gwUrl}?v=${GATEWAY_VERSION}&encoding=${ENCODING}`;
      console.log('🎧 Connecting to Discord Gateway...');

      this.ws = new WebSocket(wsUrl);

      this.ws.addEventListener('open', () => {
        console.log('✅ Gateway WebSocket opened');
        this.reconnecting = false;
        // Set the alarm for health checks
        this.state.storage.setAlarm(Date.now() + 60_000).catch(() => {});
      });

      this.ws.addEventListener('message', (event) => {
        try {
          const payload = JSON.parse(event.data);
          this.handlePayload(payload);
        } catch (err) {
          console.error('Failed to parse Gateway payload:', err);
        }
      });

      this.ws.addEventListener('close', (event) => {
        console.log(`🔌 Gateway closed (code: ${event.code}, reason: ${event.reason || 'none'})`);
        this.cleanup();
        this.isRunning = false;

        // Schedule reconnection
        if (!this.reconnecting) {
          this.reconnecting = true;
          setTimeout(() => {
            this.reconnecting = false;
            this.startGateway().catch(err => {
              console.error('Reconnection failed:', err);
            });
          }, RECONNECT_DELAY_MS);
        }
      });

      this.ws.addEventListener('error', (err) => {
        console.error('⚠️ Gateway WebSocket error:', err.message || err);
      });

    } catch (err) {
      console.error('Gateway startup error:', err);
      this.cleanup();
      this.isRunning = false;

      // Retry after delay
      setTimeout(() => {
        this.startGateway().catch(e => {
          console.error('Retry failed:', e);
        });
      }, RECONNECT_DELAY_MS);
    }
  }

  // ── Handle a Gateway payload ────────────────
  handlePayload(payload) {
    const { op, t: eventType, d: data, s: seq } = payload;

    // Track sequence number for resume support
    if (seq != null) this.lastSeq = seq;

    switch (op) {
      case 10: // Hello
        this.handleHello(data);
        break;

      case 0:  // Dispatch
        this.handleDispatch(eventType, data);
        break;

      case 11: // Heartbeat ACK
        // All good — server confirmed our heartbeat
        break;

      case 7:  // Reconnect
        console.log('🔄 Server requested reconnect');
        this.reconnect();
        break;

      case 9:  // Invalid Session
        console.log('⚠️ Invalid session — re-identifying');
        this.sessionId = null;
        this.identify();
        break;

      default:
        // Unknown opcode — ignore
        break;
    }
  }

  // ── Handle Hello (op 10) ─────────────────────
  handleHello(data) {
    const heartbeatInterval = data.heartbeat_interval;
    console.log(`💓 Gateway Hello received — heartbeat interval: ${heartbeatInterval}ms`);

    // Start heartbeating
    this.startHeartbeat(heartbeatInterval);

    // Identify
    this.identify();
  }

  // ── Identify with the Gateway ────────────────
  identify() {
    const payload = {
      op: 2, // IDENTIFY
      d: {
        token: this.env.DISCORD_BOT_TOKEN,
        intents: 1 << 15, // MESSAGE_CONTENT (GUILD_MESSAGES)
        properties: {
          os: 'linux',
          browser: 'cloudflare-worker',
          device: 'discord-bot-cf',
        },
      },
    };
    this.ws.send(JSON.stringify(payload));
  }

  // ── Start sending heartbeats ─────────────────
  startHeartbeat(intervalMs) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);

    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          op: 1, // HEARTBEAT
          d: this.lastSeq ?? null,
        }));
      } else {
        // Connection lost — stop heartbeating
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    }, intervalMs);
  }

  // ── Handle dispatch events (op 0) ──────────
  handleDispatch(eventType, data) {
    switch (eventType) {
      case 'READY':
        console.log(`✅ Bot ready as @${data.user.username} (${data.user.id})`);
        this.sessionId = data.session_id;
        break;

      case 'RESUMED':
        console.log('✅ Session resumed');
        break;

      case 'MESSAGE_CREATE':
        this.handleMessageCreate(data);
        break;

      // Ignore other events
      default:
        break;
    }
  }

  // ── Process a message ────────────────────────
  handleMessageCreate(message) {
    const content = message.content || '';
    const author = message.author;

    // Ignore messages from bots (including ourselves)
    if (author?.bot) return;

    let match;

    // ── .search <query> ─────────────────────
    if ((match = content.match(/^\.search\s+(.+)/i))) {
      const query = match[1].trim();
      if (query) {
        console.log(`🔍 [.search] "${query}" from @${author.username}`);
        this.processSearch(query, message.channel_id, author.username);
      }
      return;
    }

    // ── Future: .<othercommand> ──────────────
    // Add more prefix commands here as needed
  }

  // ── Execute a .search prefix command ─────────
  async processSearch(query, channelId, username) {
    try {
      // Send "thinking" message
      await this.sendThinkingMessage(channelId, query);

      // Run the search (shared logic)
      const embeds = await runSearch(query, { username });

      // Send the results
      await this.sendChannelMessage(channelId, { embeds });
    } catch (err) {
      console.error('Prefix search error:', err);
      try {
        await this.sendChannelMessage(channelId, {
          embeds: [
            errorEmbed('Search Failed', `Sorry, the search failed: ${err.message || 'Unknown error'}`),
          ],
        });
      } catch (e) {
        console.error('Failed to send error message:', e);
      }
    }
  }

  // ── Send "thinking" message ──────────────────
  async sendThinkingMessage(channelId, query) {
    const embed = {
      color: 0x5865F2,
      description: `🔎 Searching for "${query}"...`,
    };

    await this.sendChannelMessage(channelId, { embeds: [embed] });
  }

  // ── Send a message to a channel ──────────────
  async sendChannelMessage(channelId, payload) {
    const res = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bot ${this.env.DISCORD_BOT_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`Failed to send message to #${channelId}: ${res.status} ${body}`);
    }

    return res;
  }

  // ── Reconnect ────────────────────────────────
  reconnect() {
    this.cleanup();
    this.reconnecting = true;
    this.startGateway().catch(err => {
      console.error('Reconnect failed:', err);
      this.reconnecting = false;
    });
  }

  // ── Clean up timers and WebSocket ───────────
  cleanup() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Cleanup');
      } catch {
        // Already closed
      }
      this.ws = null;
    }
  }
}
