// ──────────────────────────────────────────────
// Discord Bot — Cloudflare Worker Entry Point
// ──────────────────────────────────────────────
//
// Handles:
//   GET  /                   — Web search UI + health check
//   GET  /api/search?q=...   — JSON search endpoint (for testing)
//   POST /                   — Discord interactions (slash commands)
//   GET  /gateway/start      — start the Gateway DO for .search prefix
//   GET  /gateway/status     — check Gateway connectivity
//
// Modular command system:
//   - Commands live in src/commands/*.js
//   - Each command exports { definition, handler }
//   - Register in src/core/handler.js
// ──────────────────────────────────────────────

import { verifyDiscordRequest } from './discord/verify.js';
import { dispatch, getAllDefinitions } from './core/handler.js';
import { CommandContext } from './core/context.js';
import { getPublicKey } from './utils/helpers.js';
import { executeSearchSlash } from './commands/search.js';
import { executeDefine } from './commands/define.js';
import { executeNews } from './commands/news.js';
import { executeSummarize } from './commands/summarize.js';
import { executeTranslate } from './commands/translate.js';
import { runSearch } from './core/search-runner.js';
import { errorEmbed } from './utils/embed.js';

export { DiscordGatewayDO } from './discord/gateway-do.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // ── CORS preflight ───────────────────────
    if (request.method === 'OPTIONS') {
      return corsResponse(null, 204);
    }

    // ── API: JSON search endpoint ────────────
    if (request.method === 'GET' && url.pathname === '/api/search') {
      return handleApiSearch(url, env);
    }

    // ── Web UI: search form + results ────────
    if (request.method === 'GET' && url.pathname === '/') {
      const query = url.searchParams.get('q');
      if (query) {
        return handleWebSearch(query, env);
      }
      return htmlResponse(renderSearchPage(null, null));
    }

    // ── Gateway DO control ──────────────────
    if (url.pathname.startsWith('/gateway/')) {
      return handleGatewayRequest(request, env, url);
    }

    // ── Bridge webhook — receives .search commands from the Gateway bridge ──
    if (request.method === 'POST' && url.pathname === '/webhook') {
      return handleBridgeWebhook(request, env);
    }

    // ── Discord interaction webhook ──────────
    if (request.method === 'POST' && url.pathname === '/') {
      const publicKey = getPublicKey(env);
      if (!publicKey) {
        return new Response('DISCORD_PUBLIC_KEY not configured', { status: 500 });
      }

      const isValid = await verifyDiscordRequest(request, publicKey);
      if (!isValid) {
        return new Response('Invalid signature', { status: 401 });
      }

      const interaction = await request.json();
      const { type } = interaction;

      if (type === 1) {
        return new Response(JSON.stringify({ type: 1 }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (type === 2) {
        const cmdCtx = new CommandContext(interaction, env, ctx);
        const response = await dispatch(cmdCtx);

        if (response) {
          const body = await response.clone().json();
          if (body.type === 5) {
            // DEFERRED — route to the correct async handler
            const cmdName = cmdCtx.commandName;
            const handlers = {
              search:    executeSearchSlash,
              define:    executeDefine,
              news:      executeNews,
              summarize: executeSummarize,
              translate: executeTranslate,
            };
            const handler = handlers[cmdName];
            if (handler) ctx.waitUntil(handler(cmdCtx));
          }
          return response;
        }

        return new Response(JSON.stringify({
          type: 4,
          data: { content: 'Unknown command.', flags: 1 << 6 },
        }), { headers: { 'Content-Type': 'application/json' } });
      }

      return new Response(JSON.stringify({
        type: 4,
        data: { content: 'Interaction type not supported.', flags: 1 << 6 },
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    if (env.DISCORD_GATEWAY_DO) {
      try {
        const id = env.DISCORD_GATEWAY_DO.idFromName('primary');
        const stub = env.DISCORD_GATEWAY_DO.get(id);
        const res = await stub.fetch('https://do/status');
        const data = await res.json();
        console.log('⏰ Cron health check — Gateway status:', data);

        if (!data.connected) {
          console.log('⏰ Gateway not connected — restarting...');
          await stub.fetch('https://do/start');
        }
      } catch (err) {
        console.error('⏰ Cron Gateway check failed:', err);
      }
    }
  },
};

// ── JSON API handler ─────────────────────────

import { search as tfSearch, searchImages as tfSearchImages } from './providers/tinyfish.js';

async function handleApiSearch(url, env) {
  const query = url.searchParams.get('q');
  if (!query) {
    return corsResponse({ error: 'Missing ?q= parameter' }, 400);
  }

  try {
    globalThis.TINYFISH_API_KEY = env.TINYFISH_API_KEY;

    const [searchData, images] = await Promise.all([
      tfSearch(query).catch(() => null),
      tfSearchImages(query).catch(() => []),
    ]);

    const results = (searchData?.results || []).slice(0, 5).map(r => ({
      title: r.title,
      snippet: r.snippet?.slice(0, 200) || '',
      url: r.url,
      site: r.site_name,
    }));

    return corsResponse({ query, results, images });
  } catch (err) {
    return corsResponse({ error: err.message }, 500);
  }
}

// ── Web UI handler ───────────────────────────

async function handleWebSearch(query, env) {
  try {
    globalThis.TINYFISH_API_KEY = env.TINYFISH_API_KEY;

    const [searchData, images] = await Promise.all([
      tfSearch(query).catch(() => null),
      tfSearchImages(query).catch(() => []),
    ]);

    const results = (searchData?.results || []).slice(0, 5).map(r => ({
      title: r.title,
      snippet: r.snippet?.slice(0, 200) || '',
      url: r.url,
      site: r.site_name,
    }));

    return htmlResponse(renderSearchPage(query, { results, images }));
  } catch (err) {
    return htmlResponse(renderSearchPage(query, { error: err.message }));
  }
}

// ── HTML rendering ───────────────────────────

function renderSearchPage(query, data) {
  const title = query ? `🔍 "${query}" — Discord Bot CF` : 'Discord Bot CF — Search Test';

  const resultCards = data?.results?.map((r, i) => `
    <div class="result-card">
      <span class="result-number">${i + 1}</span>
      <div>
        <a href="${r.url}" target="_blank" class="result-title">${escapeHtml(r.title)}</a>
        ${r.site ? `<span class="result-site">${escapeHtml(r.site)}</span>` : ''}
        <p class="result-snippet">${escapeHtml(r.snippet)}</p>
      </div>
    </div>
  `).join('') || '';

  const imageGrid = data?.images?.map(url => `
    <div class="image-card">
      <img src="${url}" loading="lazy" onerror="this.style.display='none'">
    </div>
  `).join('') || '';

  const errorHtml = data?.error
    ? `<div class="error-banner">⚠️ ${escapeHtml(data.error)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: #0f172a; color: #e2e8f0;
      min-height: 100vh;
    }
    .container { max-width: 800px; margin: 0 auto; padding: 2rem 1rem; }
    h1 { font-size: 1.5rem; margin-bottom: 1.5rem; }
    h1 span { color: #94a3b8; font-weight: 400; }

    .search-form { display: flex; gap: 0.5rem; margin-bottom: 2rem; }
    .search-form input {
      flex: 1; padding: 0.75rem 1rem;
      border: 1px solid #334155; border-radius: 8px;
      background: #1e293b; color: #e2e8f0;
      font-size: 1rem;
    }
    .search-form input:focus { outline: none; border-color: #3b82f6; }
    .search-form button {
      padding: 0.75rem 1.5rem;
      background: #3b82f6; color: white;
      border: none; border-radius: 8px;
      font-size: 1rem; font-weight: 500;
      cursor: pointer;
    }
    .search-form button:hover { background: #2563eb; }

    .error-banner {
      background: #7f1d1d; border: 1px solid #dc2626;
      padding: 0.75rem 1rem; border-radius: 8px;
      margin-bottom: 1rem;
    }

    .result-card {
      display: flex; gap: 1rem; align-items: flex-start;
      padding: 1rem; margin-bottom: 0.75rem;
      background: #1e293b; border-radius: 8px;
      border: 1px solid #334155;
    }
    .result-number {
      background: #334155; color: #94a3b8;
      width: 28px; height: 28px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.8rem; font-weight: 600; flex-shrink: 0;
    }
    .result-title {
      color: #60a5fa; text-decoration: none;
      font-weight: 500; font-size: 1rem;
    }
    .result-title:hover { text-decoration: underline; }
    .result-site {
      display: inline-block; font-size: 0.75rem;
      color: #64748b; margin-top: 0.15rem;
      background: #334155; padding: 0.1rem 0.5rem;
      border-radius: 4px;
    }
    .result-snippet {
      color: #94a3b8; font-size: 0.9rem;
      margin-top: 0.25rem; line-height: 1.4;
    }

    .image-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: 0.75rem; margin-top: 1.5rem;
    }
    .image-card {
      background: #1e293b; border-radius: 8px; overflow: hidden;
      aspect-ratio: 16/10; border: 1px solid #334155;
    }
    .image-card img {
      width: 100%; height: 100%; object-fit: cover;
    }

    .section-title {
      font-size: 1.1rem; font-weight: 600; margin: 1.5rem 0 0.75rem;
      padding-bottom: 0.5rem; border-bottom: 1px solid #334155;
    }
    .section-title .count {
      color: #64748b; font-weight: 400; font-size: 0.9rem;
    }

    .no-results { color: #64748b; text-align: center; padding: 3rem; }

    .status-bar {
      display: flex; gap: 1rem; margin-top: 2rem; padding-top: 1rem;
      border-top: 1px solid #334155; font-size: 0.8rem; color: #64748b;
    }
    .status-bar a { color: #60a5fa; }
  </style>
</head>
<body>
  <div class="container">
    <h1>🕵️ Discord Bot CF <span>— Search Test</span></h1>

    <form class="search-form" method="GET" action="/">
      <input type="text" name="q" placeholder="Search with TinyFish..." value="${escapeHtml(query || '')}" autofocus>
      <button type="submit">Search</button>
    </form>

    ${errorHtml}

    ${data?.results?.length ? `
      <div class="section-title">📄 Web Results <span class="count">(${data.results.length})</span></div>
      ${resultCards}
    ` : query ? '<div class="no-results">No results found.</div>' : ''}

    ${data?.images?.length ? `
      <div class="section-title">🖼️ Images <span class="count">(${data.images.length})</span></div>
      <div class="image-grid">${imageGrid}</div>
    ` : ''}

    <div class="status-bar">
      <span>⚡ TinyFish Search + Fetch</span>
      <a href="/gateway/status">Gateway Status</a>
      <a href="/api/search?q=${encodeURIComponent(query || 'test')}">JSON API</a>
    </div>
  </div>
</body>
</html>`;
}

function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlResponse(html) {
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

// ── Gateway control handlers ──────────────────

async function handleGatewayRequest(request, env, url) {
  if (!env.DISCORD_GATEWAY_DO) {
    return corsResponse({ error: 'Durable Object not configured. Add DISCORD_GATEWAY_DO binding to wrangler.toml and deploy.' }, 501);
  }

  const id = env.DISCORD_GATEWAY_DO.idFromName('primary');
  const stub = env.DISCORD_GATEWAY_DO.get(id);

  if (url.pathname === '/gateway/start') {
    const res = await stub.fetch('https://do/start');
    const data = await res.json();
    return corsResponse({ gateway: data.status });
  }

  if (url.pathname === '/gateway/status') {
    const res = await stub.fetch('https://do/status');
    const data = await res.json();
    return corsResponse(data);
  }

  return corsResponse({ error: 'Unknown gateway endpoint' }, 404);
}

// ── Bridge webhook handler ────────────────────
//
// Receives .search commands from the standalone Gateway bridge.
// The bridge POSTs { channel_id, query, username } here.
// We run the search and POST the result back to Discord via REST API.
//
// Auth: X-Bridge-Key header must match BRIDGE_SECRET env var.
//

async function handleBridgeWebhook(request, env) {
  // Simple shared-secret auth
  const bridgeKey = request.headers.get('X-Bridge-Key');
  const expected = env.BRIDGE_SECRET;
  if (expected && bridgeKey !== expected) {
    return corsResponse({ error: 'Unauthorized' }, 401);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return corsResponse({ error: 'Invalid JSON' }, 400);
  }

  const { channel_id, query, username } = payload;
  if (!channel_id || !query) {
    return corsResponse({ error: 'Missing channel_id or query' }, 400);
  }

  console.log(`🔍 Bridge .search "${query}" in #${channel_id} from @${username || 'unknown'}`);

  // Run asynchronously — return 202 immediately
  env.ctx.waitUntil?.(runBridgeSearch(channel_id, query, username, env));

  return corsResponse({ status: 'accepted' }, 202);
}

async function runBridgeSearch(channelId, query, username, env) {
  const botToken = env.DISCORD_BOT_TOKEN;
  if (!botToken) {
    console.error('DISCORD_BOT_TOKEN not set — cannot send response');
    return;
  }

  try {
    globalThis.TINYFISH_API_KEY = env.TINYFISH_API_KEY;
    const embeds = await runSearch(query, { username: username || 'bridge' });

    // Send to Discord channel via REST API
    const res = await fetch(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ embeds }),
      },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`Bridge send failed: ${res.status} ${body}`);
    }
  } catch (err) {
    console.error('Bridge search error:', err);
    try {
      await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
        method: 'POST',
        headers: {
          'Authorization': `Bot ${botToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          embeds: [errorEmbed('Search Failed', `:x: ${err.message || 'Unknown error'}`)],
        }),
      });
    } catch (e) {
      console.error('Failed to send error message:', e);
    }
  }
}

// ── Response helpers ──────────────────────────

function corsResponse(data, status = 200) {
  return new Response(data ? JSON.stringify(data) : null, {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });
}
