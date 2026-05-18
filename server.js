#!/usr/bin/env node
// ──────────────────────────────────────────────
// server.js — Standalone search server
// ──────────────────────────────────────────────
//
// Runs the exact same TinyFish search code as the Discord bot,
// but as a web server you can use immediately.
//
// Usage:
//   export TINYFISH_API_KEY=sk-tinyfish-...
//   node server.js
//   → http://localhost:3000
//
// Then add Discord credentials later (in config.json)
// and it becomes the full bot.
// ──────────────────────────────────────────────

import { createServer } from 'http';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, 'config.json');
const PORT = process.env.PORT || 3000;

// ── Config ───────────────────────────────────
const defaultConfig = {
  discord_app_id: '',
  discord_public_key: '',
  discord_bot_token: '',
  tinyfish_api_key: process.env.TINYFISH_API_KEY || '',
  bridge_secret: process.env.BRIDGE_SECRET || '',
};

let config = { ...defaultConfig };

// Load config if exists
if (existsSync(CONFIG_PATH)) {
  try {
    const saved = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8'));
    config = { ...defaultConfig, ...saved };
  } catch {}
}

function saveConfig() {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// ── TinyFish Search (same code as the bot) ───
async function searchWeb(query) {
  const res = await fetch(
    `https://api.search.tinyfish.ai?query=${encodeURIComponent(query)}`,
    { headers: { 'X-API-Key': config.tinyfish_api_key, 'Accept': 'application/json' } }
  );
  if (!res.ok) throw new Error(`Search API error: ${res.status}`);
  return res.json();
}

async function searchImagesFromUrls(urls) {
  const res = await fetch('https://api.fetch.tinyfish.ai', {
    method: 'POST',
    headers: {
      'X-API-Key': config.tinyfish_api_key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ urls, format: 'html', image_links: true }),
  });
  if (!res.ok) throw new Error(`Fetch API error: ${res.status}`);
  return res.json();
}

async function runSearch(query) {
  const searchData = await searchWeb(query);
  const results = (searchData.results || []).slice(0, 5);

  const topUrls = results.map(r => r.url).filter(Boolean);
  let images = [];

  if (topUrls.length > 0) {
    const fetchData = await searchImagesFromUrls(topUrls);
    const allImages = [];
    for (const result of fetchData.results || []) {
      if (result.image_links) allImages.push(...result.image_links);
    }
    images = scoreAndDedupeImages(allImages).slice(0, 6);
  }

  return { query, results, images };
}

function scoreAndDedupeImages(urls) {
  const scored = urls.map(url => ({ url, score: scoreImage(url) })).filter(x => x.score > 0);
  scored.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return scored.filter(x => { if (seen.has(x.url)) return false; seen.add(x.url); return true; });
}

function scoreImage(url) {
  if (!url || url.startsWith('data:') || url.length < 20) return 0;
  const l = url.toLowerCase();
  if (/favicon|logo|sprite|pixel|1x1|spacer|placeholder|button|captcha|advertisement/.test(l)) return 0;
  let s = 10;
  if (/\.(jpg|jpeg)(\?|$)/i.test(l)) s += 30; else if (/\.(png)(\?|$)/i.test(l)) s += 25;
  else if (/\.(webp)(\?|$)/i.test(l)) s += 20; else if (/\.(avif)(\?|$)/i.test(l)) s += 20;
  else if (/\.(gif)(\?|$)/i.test(l)) s += 15; else return 0;
  const dm = url.match(/[\/\-](\d+)(?:px|[xX](?=\d+[._-]))/i);
  if (dm) { const p = parseInt(dm[1], 10); if (p >= 800) s += 25; else if (p >= 400) s += 15; else if (p >= 200) s += 8; }
  if (l.includes('upload.wikimedia')) s += 15;
  if (l.includes('images.unsplash')) s += 20;
  if (l.includes('cdn.') || l.includes('media.')) s += 5;
  if (url.startsWith('https://')) s += 5;
  return s;
}

// ── HTTP Server ──────────────────────────────
createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');

  // API: JSON search
  if (url.pathname === '/api/search' && req.method === 'GET') {
    const q = url.searchParams.get('q');
    if (!q) return sendJSON(res, 400, { error: 'Missing ?q=' });

    try {
      const data = await runSearch(q);
      sendJSON(res, 200, data);
    } catch (err) {
      sendJSON(res, 500, { error: err.message });
    }
    return;
  }

  // Config page
  if (url.pathname === '/config' && req.method === 'GET') {
    return sendHTML(res, renderConfigPage(config));
  }

  if (url.pathname === '/config' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const params = new URLSearchParams(body);
    config.discord_app_id = params.get('discord_app_id') || config.discord_app_id;
    config.discord_public_key = params.get('discord_public_key') || config.discord_public_key;
    config.discord_bot_token = params.get('discord_bot_token') || config.discord_bot_token;
    config.tinyfish_api_key = params.get('tinyfish_api_key') || config.tinyfish_api_key;
    config.bridge_secret = params.get('bridge_secret') || config.bridge_secret;
    saveConfig();
    // Redirect to home
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }

  // Home — search UI
  if (req.method === 'GET') {
    const q = url.searchParams.get('q');
    let data = null;
    let error = null;

    if (q) {
      try {
        data = await runSearch(q);
      } catch (err) {
        error = err.message;
      }
    }

    sendHTML(res, renderPage(q, data, error, config));
    return;
  }

  sendJSON(res, 404, { error: 'Not found' });
}).listen(PORT, () => {
  const hasDiscord = config.discord_app_id && config.discord_bot_token;
  console.log(`
╔══════════════════════════════════════════╗
║   🕵️ Discord Bot CF — Search Server     ║
╠══════════════════════════════════════════╣
║  Local:  http://localhost:${String(PORT).padEnd(5)}            ║
║                                          ║
║  Search: http://localhost:${String(PORT).padEnd(5)}/?q=cats   ║
║  API:    http://localhost:${String(PORT).padEnd(5)}/api/search?q=cats ║
║  Config: http://localhost:${String(PORT).padEnd(5)}/config    ║
║                                          ║
║  TinyFish: ${config.tinyfish_api_key ? '✅ Configured' : '❌ Missing'}         ║
║  Discord:  ${hasDiscord ? '✅ Ready to deploy' : '⏳ Add credentials in /config'}    ║
╚══════════════════════════════════════════╝
`);
});

// ── Render helpers ───────────────────────────

function sendJSON(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data, null, 2));
}

function sendHTML(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function escape(s) {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderPage(query, data, error, config) {
  const hasDiscord = config.discord_app_id && config.discord_bot_token;
  const resultCards = data?.results?.map((r, i) => `
    <div class="card">
      <div class="num">${i + 1}</div>
      <div>
        <a href="${escape(r.url)}" target="_blank" class="title">${escape(r.title)}</a>
        <div class="site">${escape(r.site_name || new URL(r.url).hostname)}</div>
        <p class="snippet">${escape((r.snippet || '').slice(0, 200))}</p>
      </div>
    </div>
  `).join('') || '';

  const imageCards = data?.images?.map(img => `
    <div class="img-card">
      <img src="${escape(img.url)}" loading="lazy" onerror="this.style.display='none'">
    </div>
  `).join('') || '';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${query ? `🔍 ${escape(query)}` : 'Search'} — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:800px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.4rem;margin-bottom:1.5rem;display:flex;align-items:center;gap:0.5rem}
  h1 span{color:#64748b;font-weight:400;font-size:0.9rem}
  .status{font-size:0.75rem;color:#64748b}
  .status .ok{color:#22c55e}.status .pending{color:#eab308}
  form{display:flex;gap:0.5rem;margin-bottom:2rem}
  form input{flex:1;padding:0.75rem 1rem;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font-size:1rem}
  form input:focus{outline:none;border-color:#3b82f6}
  form button{padding:0.75rem 1.5rem;background:#3b82f6;color:#fff;border:none;border-radius:8px;font-size:1rem;cursor:pointer}
  form button:hover{background:#2563eb}
  .error{background:#7f1d1d;border:1px solid #dc2626;padding:0.75rem 1rem;border-radius:8px;margin-bottom:1rem}
  .section{font-size:1.1rem;font-weight:600;margin:1.5rem 0 0.75rem;padding-bottom:0.5rem;border-bottom:1px solid #334155}
  .section .count{color:#64748b;font-weight:400;font-size:0.9rem}
  .card{display:flex;gap:1rem;padding:1rem;margin-bottom:0.75rem;background:#1e293b;border-radius:8px;border:1px solid #334155}
  .num{background:#334155;color:#94a3b8;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:0.8rem;font-weight:600;flex-shrink:0}
  .title{color:#60a5fa;text-decoration:none;font-weight:500}
  .title:hover{text-decoration:underline}
  .site{font-size:0.75rem;color:#64748b;margin-top:0.15rem;display:inline-block;background:#334155;padding:0.1rem 0.5rem;border-radius:4px}
  .snippet{color:#94a3b8;font-size:0.9rem;margin-top:0.25rem;line-height:1.4}
  .img-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:0.75rem}
  .img-card{background:#1e293b;border-radius:8px;overflow:hidden;aspect-ratio:16/10;border:1px solid #334155}
  .img-card img{width:100%;height:100%;object-fit:cover}
  .empty{color:#64748b;text-align:center;padding:3rem}
  .footer{margin-top:2rem;padding-top:1rem;border-top:1px solid #334155;font-size:0.8rem;color:#64748b;display:flex;gap:1rem;flex-wrap:wrap}
  .footer a{color:#60a5fa;text-decoration:none}
  .footer a:hover{text-decoration:underline}
</style></head>
<body>
<div class="container">
  <h1>
    🕵️ Search <span>Discord Bot CF</span>
    <span class="status">— TinyFish <span class="ok">✅</span> | Discord <span class="${hasDiscord ? 'ok' : 'pending'}">${hasDiscord ? '✅' : '⏳'}</span></span>
  </h1>

  <form method="GET" action="/">
    <input type="text" name="q" placeholder="Search the web..." value="${escape(query || '')}" autofocus>
    <button type="submit">Search</button>
  </form>

  ${error ? `<div class="error">⚠️ ${escape(error)}</div>` : ''}

  ${data?.results?.length ? `
    <div class="section">📄 Results <span class="count">(${data.results.length})</span></div>
    ${resultCards}
  ` : query ? '<div class="empty">No results found.</div>' : '<div class="empty">Enter a search query above to get started.</div>'}

  ${data?.images?.length ? `
    <div class="section">🖼️ Images <span class="count">(${data.images.length})</span></div>
    <div class="img-grid">${imageCards}</div>
  ` : ''}

  <div class="footer">
    <span>⚡ TinyFish Search + Fetch</span>
    <a href="/api/search?q=${encodeURIComponent(query || 'test')}">JSON API</a>
    <a href="/config">⚙️ Config</a>
    <a href="https://github.com/hasinesrak/discord-bot-cf" target="_blank">GitHub</a>
  </div>
</div>
</body>
</html>`;
}

function renderConfigPage(config) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>⚙️ Config — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:600px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.4rem;margin-bottom:0.5rem}
  p{color:#94a3b8;font-size:0.9rem;margin-bottom:1.5rem}
  label{display:block;font-size:0.85rem;color:#94a3b8;margin-top:1rem;margin-bottom:0.3rem;font-weight:500}
  input{width:100%;padding:0.7rem;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#e2e8f0;font-size:0.95rem}
  input:focus{outline:none;border-color:#3b82f6}
  .hint{font-size:0.75rem;color:#64748b;margin-top:0.2rem}
  .ok{color:#22c55e}.missing{color:#eab308}
  button{margin-top:1.5rem;padding:0.75rem 2rem;background:#3b82f6;color:#fff;border:none;border-radius:8px;font-size:1rem;cursor:pointer}
  button:hover{background:#2563eb}
  .status-grid{display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;margin-bottom:2rem;padding:1rem;background:#1e293b;border-radius:8px;border:1px solid #334155}
  .status-item{font-size:0.85rem}.status-item .label{color:#64748b}.status-item .value{font-weight:500}
</style></head>
<body>
<div class="container">
  <h1>⚙️ Configuration</h1>
  <p>Add your API keys and Discord credentials here. They're saved to <code>config.json</code> in the bot directory.</p>

  <div class="status-grid">
    <div class="status-item"><div class="label">TinyFish Search</div><div class="value ${config.tinyfish_api_key ? 'ok' : 'missing'}">${config.tinyfish_api_key ? '✅ Connected' : '⏳ Missing API key'}</div></div>
    <div class="status-item"><div class="label">Discord Bot</div><div class="value ${config.discord_bot_token ? 'ok' : 'missing'}">${config.discord_bot_token ? '✅ Ready' : '⏳ Add token below'}</div></div>
    <div class="status-item"><div class="label">Webhook Bridge</div><div class="value ${config.bridge_secret ? 'ok' : 'missing'}">${config.bridge_secret ? '✅ Configured' : '⏳ Optional'}</div></div>
    <div class="status-item"><div class="label">Deployment</div><div class="value ${config.discord_app_id ? 'ok' : 'missing'}">${config.discord_app_id ? '✅ Ready' : '⏳ Add APP_ID below'}</div></div>
  </div>

  <form method="POST" action="/config">
    <label>Discord Application ID</label>
    <input type="text" name="discord_app_id" value="${escape(config.discord_app_id)}" placeholder="123456789012345678">
    <div class="hint">Discord Developer Portal → App → General Information</div>

    <label>Discord Public Key</label>
    <input type="text" name="discord_public_key" value="${escape(config.discord_public_key)}" placeholder="abc123def456...">
    <div class="hint">Discord Developer Portal → App → General Information</div>

    <label>Discord Bot Token</label>
    <input type="password" name="discord_bot_token" value="${escape(config.discord_bot_token)}" placeholder="MTE...">
    <div class="hint">Discord Developer Portal → App → Bot → Reset Token</div>

    <label>TinyFish API Key</label>
    <input type="password" name="tinyfish_api_key" value="${escape(config.tinyfish_api_key)}" placeholder="sk-tinyfish-...">
    <div class="hint">https://agent.tinyfish.ai/api-keys</div>

    <label>Bridge Secret (optional)</label>
    <input type="password" name="bridge_secret" value="${escape(config.bridge_secret)}" placeholder="random-string">
    <div class="hint">For standalone Gateway bridge — only if using .search prefix</div>

    <button type="submit">💾 Save &amp; Restart</button>
  </form>

  <p style="margin-top:2rem;font-size:0.8rem;color:#64748b">
    <a href="/" style="color:#60a5fa">← Back to search</a>
  </p>
</div>
</body>
</html>`;
}
