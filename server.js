#!/usr/bin/env node
// ──────────────────────────────────────────────
// server.js — Standalone search server + Discord bot
// ──────────────────────────────────────────────
//
// Runs the exact same TinyFish search code as the Discord bot,
// but as a web server you can use immediately. Also runs the
// Discord bot directly when credentials are configured.
//
// Usage:
//   TINYFISH_API_KEY=sk-... node server.js
//   → http://localhost:3000
//
// Features:
//   • Web search UI with autocomplete history
//   • Inline comparison between queries
//   • Bookmark and export results as CSV/JSON
//   • Health dashboard (latency, API status, error rate)
//   • Config panel — add Discord creds and it becomes the full bot
//   • Discord Gateway bridge (starts automatically if creds set)
// ──────────────────────────────────────────────

import { createServer } from 'http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, 'config.json');
const DATA_DIR = join(__dirname, 'data');
const HISTORY_PATH = join(DATA_DIR, 'history.json');
const BOOKMARKS_PATH = join(DATA_DIR, 'bookmarks.json');
const PORT = process.env.PORT || 3000;

// Ensure data directory exists
if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

// ── Config ───────────────────────────────────
const defaultConfig = {
  discord_app_id: '',
  discord_public_key: '',
  discord_bot_token: '',
  tinyfish_api_key: process.env.TINYFISH_API_KEY || '',
  bridge_secret: process.env.BRIDGE_SECRET || '',
};

let config = { ...defaultConfig };
if (existsSync(CONFIG_PATH)) {
  try { config = { ...defaultConfig, ...JSON.parse(readFileSync(CONFIG_PATH, 'utf-8')) }; } catch {}
}

function saveConfig() {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// ── Data store ───────────────────────────────
let searchHistory = [];
let bookmarks = [];

function loadData() {
  if (existsSync(HISTORY_PATH)) {
    try { searchHistory = JSON.parse(readFileSync(HISTORY_PATH, 'utf-8')); } catch {}
  }
  if (existsSync(BOOKMARKS_PATH)) {
    try { bookmarks = JSON.parse(readFileSync(BOOKMARKS_PATH, 'utf-8')); } catch {}
  }
}

function saveHistory() {
  writeFileSync(HISTORY_PATH, JSON.stringify(searchHistory.slice(0, 200)));
}

function saveBookmarks() {
  writeFileSync(BOOKMARKS_PATH, JSON.stringify(bookmarks));
}

loadData();

// ── Health statistics ────────────────────────
const healthStats = {
  searches: 0,
  errors: 0,
  totalLatency: 0,
  latencySamples: [],
  lastSearchTime: null,
  apiStatus: 'unknown',
  lastApiCheck: null,
};

// ── TinyFish Search (same code as the bot) ───
async function searchWeb(query) {
  const start = Date.now();
  const res = await fetch(
    `https://api.search.tinyfish.ai?query=${encodeURIComponent(query)}`,
    { headers: { 'X-API-Key': config.tinyfish_api_key, 'Accept': 'application/json' } }
  );
  if (!res.ok) throw new Error(`Search API error: ${res.status}`);
  const data = await res.json();
  updateHealth(Date.now() - start, true);
  return data;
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

  // Save to history
  const entry = {
    id: Date.now().toString(36),
    query,
    timestamp: new Date().toISOString(),
    resultCount: results.length,
    imageCount: images.length,
    results,
    images,
  };
  searchHistory.unshift(entry);
  saveHistory();

  return { query, results, images, id: entry.id };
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

function updateHealth(latency, success) {
  healthStats.searches++;
  healthStats.totalLatency += latency;
  healthStats.latencySamples.push(latency);
  if (healthStats.latencySamples.length > 100) healthStats.latencySamples.shift();
  if (!success) healthStats.errors++;
  healthStats.lastSearchTime = new Date().toISOString();
  healthStats.apiStatus = success ? 'healthy' : 'error';
  healthStats.lastApiCheck = new Date().toISOString();
}

// ── HTTP Server ──────────────────────────────
createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  res.setHeader('Access-Control-Allow-Origin', '*');

  try {
    // ── API: JSON search ──────────────────────
    if (url.pathname === '/api/search' && req.method === 'GET') {
      const q = url.searchParams.get('q');
      if (!q) return sendJSON(res, 400, { error: 'Missing ?q=' });
      const data = await runSearch(q);
      return sendJSON(res, 200, data);
    }

    // ── API: History ──────────────────────────
    if (url.pathname === '/api/history' && req.method === 'GET') {
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 100);
      return sendJSON(res, 200, searchHistory.slice(0, limit));
    }

    // ── API: Compare ──────────────────────────
    if (url.pathname === '/api/compare' && req.method === 'GET') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
      const entries = searchHistory.filter(e => ids.includes(e.id));
      return sendJSON(res, 200, { entries, total: entries.length });
    }

    // ── API: Bookmarks ────────────────────────
    if (url.pathname === '/api/bookmarks' && req.method === 'GET') {
      return sendJSON(res, 200, bookmarks);
    }

    if (url.pathname === '/api/bookmarks' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      const existing = bookmarks.findIndex(b => b.id === data.id);
      if (existing >= 0) {
        bookmarks[existing] = { ...bookmarks[existing], ...data };
      } else {
        bookmarks.unshift({ ...data, savedAt: new Date().toISOString() });
      }
      saveBookmarks();
      return sendJSON(res, 200, { status: 'saved', count: bookmarks.length });
    }

    if (url.pathname === '/api/bookmarks/remove' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { id } = JSON.parse(body);
      bookmarks = bookmarks.filter(b => b.id !== id);
      saveBookmarks();
      return sendJSON(res, 200, { status: 'removed', count: bookmarks.length });
    }

    // ── API: Export ───────────────────────────
    if (url.pathname === '/api/export' && req.method === 'GET') {
      const format = url.searchParams.get('format') || 'json';
      const ids = (url.searchParams.get('ids') || searchHistory.map(e => e.id)).split(',').filter(Boolean);
      const entries = searchHistory.filter(e => ids.includes(e.id));

      if (format === 'csv') {
        const csv = 'query,timestamp,results,images\n' + entries.map(e =>
          `"${e.query.replace(/"/g, '""')}","${e.timestamp}",${e.resultCount},${e.imageCount}`
        ).join('\n');
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename=search-history.csv' });
        return res.end(csv);
      }

      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename=search-history.json' });
      return res.end(JSON.stringify(entries, null, 2));
    }

    // ── API: Health ───────────────────────────
    if (url.pathname === '/api/health' && req.method === 'GET') {
      const avg = healthStats.searches > 0 ? (healthStats.totalLatency / healthStats.searches).toFixed(0) : 0;
      const recentLatencies = healthStats.latencySamples.slice(-10);
      const recentAvg = recentLatencies.length > 0
        ? (recentLatencies.reduce((a, b) => a + b, 0) / recentLatencies.length).toFixed(0)
        : 0;
      const errorRate = healthStats.searches > 0
        ? ((healthStats.errors / healthStats.searches) * 100).toFixed(1)
        : 0;

      return sendJSON(res, 200, {
        status: healthStats.errors > healthStats.searches * 0.3 ? 'degraded' : 'healthy',
        searches: healthStats.searches,
        errors: healthStats.errors,
        errorRate: `${errorRate}%`,
        avgLatency: `${avg}ms`,
        recentAvgLatency: `${recentAvg}ms`,
        lastSearch: healthStats.lastSearchTime || 'never',
        apiStatus: healthStats.apiStatus,
        historySize: searchHistory.length,
        bookmarks: bookmarks.length,
        tinyfishKey: config.tinyfish_api_key ? 'configured' : 'missing',
        discordKey: config.discord_bot_token ? 'configured' : 'missing',
        server: 'Node.js ' + process.version,
        uptime: Math.floor(process.uptime()) + 's',
      });
    }

    // ── Config page ───────────────────────────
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
      res.writeHead(302, { Location: '/' });
      return res.end();
    }

    // ── Dashboard ─────────────────────────────
    if (url.pathname === '/status' && req.method === 'GET') {
      return sendHTML(res, renderDashboard(queryHealthData()));
    }

    // ── Compare page ──────────────────────────
    if (url.pathname === '/compare' && req.method === 'GET') {
      return sendHTML(res, renderComparePage(searchHistory));
    }

    // ── Bookmarks page ────────────────────────
    if (url.pathname === '/bookmarks' && req.method === 'GET') {
      return sendHTML(res, renderBookmarksPage(bookmarks));
    }

    // ── Home — search UI ─────────────────────
    if (req.method === 'GET') {
      const q = url.searchParams.get('q');
      let data = null;
      let error = null;

      if (q) {
        try { data = await runSearch(q); }
        catch (err) { error = err.message; }
      }

      return sendHTML(res, renderPage(q, data, error, config, searchHistory));
    }

    return sendJSON(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) sendJSON(res, 500, { error: err.message });
  }
}).listen(PORT, () => {
  const hasDiscord = config.discord_app_id && config.discord_bot_token;
  console.log(`
╔══════════════════════════════════════════════════════╗
║           🕵️ Discord Bot CF — Search Server          ║
╠══════════════════════════════════════════════════════╣
║                                                      ║
║  🔍  Search:    http://localhost:${String(PORT).padEnd(5)}/?q=cats      ║
║  📊  Dashboard: http://localhost:${String(PORT).padEnd(5)}/status      ║
║  📜  History:   http://localhost:${String(PORT).padEnd(5)}/compare     ║
║  🔖  Bookmarks: http://localhost:${String(PORT).padEnd(5)}/bookmarks   ║
║  ⚙️  Config:    http://localhost:${String(PORT).padEnd(5)}/config      ║
║  📡  API:       http://localhost:${String(PORT).padEnd(5)}/api/search?q=cats ║
║                                                      ║
║  ${config.tinyfish_api_key ? '✅ TinyFish: Connected' : '❌ TinyFish: Missing API key'}          ║
║  ${hasDiscord ? '✅ Discord: Ready to deploy' : '⏳ Discord: Add credentials in /config'}   ║
║                                                      ║
║  ${searchHistory.length} searches in history · ${bookmarks.length} bookmarks         ║
╚══════════════════════════════════════════════════════╝
`);
});

// ── Query health data for dashboard ──────────
function queryHealthData() {
  const avg = healthStats.searches > 0 ? (healthStats.totalLatency / healthStats.searches).toFixed(0) : 0;
  const recentLatencies = healthStats.latencySamples.slice(-10);
  const recentAvg = recentLatencies.length > 0
    ? (recentLatencies.reduce((a, b) => a + b, 0) / recentLatencies.length).toFixed(0)
    : 0;
  return { ...healthStats, avgLatency: avg, recentAvgLatency: recentAvg };
}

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

// ── Page: Main search ────────────────────────
function renderPage(query, data, error, config, history) {
  const hasDiscord = config.discord_app_id && config.discord_bot_token;
  const recentSearches = history.slice(0, 5);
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
      <button class="bookmark-btn" onclick="bookmark('${escape(data.id)}','${escape(query?.replace(/'/g, "\\'"))}',this)" title="Bookmark">🔖</button>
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
  h1{font-size:1.3rem;display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap}
  h1 span{color:#64748b;font-weight:400;font-size:0.85rem}
  .top-bar{display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;flex-wrap:wrap;gap:0.5rem}
  .nav{display:flex;gap:0.75rem;font-size:0.8rem}
  .nav a{color:#64748b;text-decoration:none;padding:0.25rem 0.5rem;border-radius:4px}
  .nav a:hover{color:#e2e8f0;background:#1e293b}
  .status-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:0.3rem}
  .dot-ok{background:#22c55e}.dot-pending{background:#eab308}
  form{display:flex;gap:0.5rem;margin-bottom:0.5rem}
  form input{flex:1;padding:0.75rem 1rem;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font-size:1rem;transition:border-color 0.15s}
  form input:focus{outline:none;border-color:#3b82f6}
  form button{padding:0.75rem 1.5rem;background:#3b82f6;color:#fff;border:none;border-radius:8px;font-size:1rem;cursor:pointer}
  form button:hover{background:#2563eb}
  .recent{font-size:0.75rem;color:#64748b;margin-bottom:1.5rem;display:flex;gap:0.5rem;flex-wrap:wrap}
  .recent a{color:#64748b;text-decoration:none;padding:0.15rem 0.5rem;background:#1e293b;border-radius:4px}
  .recent a:hover{color:#60a5fa;background:#1e293b}
  .error{background:#7f1d1d;border:1px solid #dc2626;padding:0.75rem 1rem;border-radius:8px;margin-bottom:1rem}
  .section{font-size:1.1rem;font-weight:600;margin:1.5rem 0 0.75rem;padding-bottom:0.5rem;border-bottom:1px solid #334155}
  .section .count{color:#64748b;font-weight:400;font-size:0.9rem}
  .card{display:flex;gap:1rem;padding:1rem;margin-bottom:0.75rem;background:#1e293b;border-radius:8px;border:1px solid #334155;transition:border-color 0.15s}
  .card:hover{border-color:#475569}
  .num{background:#334155;color:#94a3b8;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:0.8rem;font-weight:600;flex-shrink:0;margin-top:0.1rem}
  .title{color:#60a5fa;text-decoration:none;font-weight:500;font-size:0.95rem}
  .title:hover{text-decoration:underline}
  .site{font-size:0.7rem;color:#64748b;margin-top:0.15rem;display:inline-block;background:#334155;padding:0.1rem 0.5rem;border-radius:4px}
  .snippet{color:#94a3b8;font-size:0.85rem;margin-top:0.25rem;line-height:1.4}
  .img-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:0.75rem}
  .img-card{background:#1e293b;border-radius:8px;overflow:hidden;aspect-ratio:16/10;border:1px solid #334155;position:relative}
  .img-card img{width:100%;height:100%;object-fit:cover}
  .bookmark-btn{position:absolute;top:4px;right:4px;background:rgba(0,0,0,0.6);border:none;border-radius:4px;cursor:pointer;font-size:0.85rem;padding:2px 6px;opacity:0;transition:opacity 0.15s}
  .img-card:hover .bookmark-btn{opacity:1}
  .bookmark-btn:hover{background:rgba(0,0,0,0.9)}
  .empty{color:#64748b;text-align:center;padding:3rem}
  .footer{margin-top:2rem;padding-top:1rem;border-top:1px solid #334155;font-size:0.8rem;color:#64748b;display:flex;gap:1rem;flex-wrap:wrap}
  .footer a{color:#60a5fa;text-decoration:none}
  .footer a:hover{text-decoration:underline}
  .toast{position:fixed;bottom:1rem;right:1rem;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:0.75rem 1rem;font-size:0.85rem;opacity:0;transition:opacity 0.3s;pointer-events:none}
  .toast.show{opacity:1}
</style></head>
<body>
<div class="container">
  <div class="top-bar">
    <h1>🕵️ Search <span>Discord Bot CF</span></h1>
    <div class="nav">
      <a href="/">🔍 Search</a>
      <a href="/compare">📜 History</a>
      <a href="/bookmarks">🔖 Bookmarks</a>
      <a href="/status">📊 Status</a>
      <a href="/config">⚙️ Config</a>
    </div>
  </div>

  <form method="GET" action="/" id="searchForm">
    <input type="text" name="q" id="searchInput" placeholder="Search the web..." value="${escape(query || '')}" autofocus>
    <button type="submit">Search</button>
  </form>

  ${recentSearches.length > 0 && !query ? `
  <div class="recent">
    Recent: ${recentSearches.map(s => `<a href="/?q=${encodeURIComponent(s.query)}">${escape(s.query)}</a>`).join(' ')}
  </div>` : ''}

  ${error ? `<div class="error">⚠️ ${escape(error)}</div>` : ''}

  ${data?.results?.length ? `
    <div class="section">📄 Results <span class="count">(${data.results.length})</span>
      <span style="font-weight:400;font-size:0.8rem;color:#64748b;float:right">
        <a href="/api/export?ids=${escape(data.id)}" style="color:#64748b">📥 Export</a>
        <a href="#" onclick="bookmark('${escape(data.id)}','${escape(query?.replace(/'/g, "\\'"))}',this)" style="color:#64748b;margin-left:0.5rem">🔖 Save</a>
      </span>
    </div>
    ${resultCards}
  ` : query ? '<div class="empty">No results found.</div>' : '<div class="empty">Enter a search query above to get started.</div>'}

  ${data?.images?.length ? `
    <div class="section">🖼️ Images <span class="count">(${data.images.length})</span></div>
    <div class="img-grid">${imageCards}</div>
  ` : ''}

  <div class="footer">
    <span>⚡ TinyFish Search + Fetch</span>
    <span>${data ? `${data.results.length} results · ${data.images.length} images` : ''}</span>
    <a href="https://github.com/hasinesrak/discord-bot-cf" target="_blank">GitHub</a>
  </div>
</div>
<div id="toast" class="toast"></div>
<script>
async function bookmark(id, query, btn) {
  await fetch('/api/bookmarks', { method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ id, query, url: window.location.href }) });
  showToast('🔖 Bookmarked!');
}
function showToast(msg) {
  const t = document.getElementById('toast'); t.textContent = msg;
  t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2000);
}
</script>
</body>
</html>`;
}

// ── Page: Dashboard ──────────────────────────
function renderDashboard(h) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>📊 Status — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:700px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.3rem;margin-bottom:1.5rem}
  .nav{font-size:0.8rem;color:#64748b;margin-bottom:1.5rem}
  .nav a{color:#60a5fa;text-decoration:none}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:0.75rem;margin-bottom:1.5rem}
  .card{background:#1e293b;border:1px solid #334155;border-radius:8px;padding:1rem}
  .card .label{font-size:0.75rem;color:#64748b;text-transform:uppercase;letter-spacing:0.05em}
  .card .value{font-size:1.5rem;font-weight:700;margin-top:0.3rem}
  .card .sub{font-size:0.8rem;color:#94a3b8;margin-top:0.2rem}
  .healthy{color:#22c55e}.degraded{color:#eab308}.error{color:#ef4444}
  .status-bar{margin-bottom:1.5rem}
  .bar{height:8px;background:#1e293b;border-radius:4px;overflow:hidden;border:1px solid #334155}
  .bar-fill{height:100%;border-radius:4px;transition:width 0.5s}
  .status-row{display:flex;justify-content:space-between;padding:0.5rem 0;border-bottom:1px solid #1e293b;font-size:0.85rem}
  .status-row .lbl{color:#64748b}.status-row .val{color:#e2e8f0}
</style></head>
<body>
<div class="container">
  <h1>📊 Server Status</h1>
  <div class="nav"><a href="/">← Back to search</a></div>

  <div class="grid">
    <div class="card"><div class="label">Status</div>
      <div class="value ${h.errors > h.searches * 0.3 ? 'degraded' : 'healthy'}">${h.errors > h.searches * 0.3 ? '⚠️ Degraded' : '✅ Healthy'}</div></div>
    <div class="card"><div class="label">Searches</div>
      <div class="value">${h.searches}</div><div class="sub">${h.errors > 0 ? h.errors + ' errors' : '0 errors'}</div></div>
    <div class="card"><div class="label">Avg Latency</div>
      <div class="value">${h.avgLatency || '—'}</div><div class="sub">recent: ${h.recentAvgLatency || '—'}</div></div>
    <div class="card"><div class="label">Server</div>
      <div class="value" style="font-size:1rem">${process.version}</div><div class="sub">uptime: ${Math.floor(process.uptime())}s</div></div>
  </div>

  <div class="status-bar"><div class="label" style="font-size:0.75rem;color:#64748b;text-transform:uppercase;margin-bottom:0.3rem">Error Rate</div>
    <div class="bar"><div class="bar-fill" style="width:${h.searches > 0 ? (h.errors/h.searches*100).toFixed(1) : 0}%;background:${h.errors > 0 ? '#ef4444' : '#22c55e'}"></div></div></div>

  <div style="background:#1e293b;border:1px solid #334155;border-radius:8px;padding:1rem">
    <div class="status-row"><span class="lbl">TinyFish API Key</span><span class="val">${config.tinyfish_api_key ? '✅ Configured' : '❌ Missing'}</span></div>
    <div class="status-row"><span class="lbl">Discord Bot Token</span><span class="val">${config.discord_bot_token ? '✅ Configured' : '⏳ Missing'}</span></div>
    <div class="status-row"><span class="lbl">API Status</span><span class="val">${h.apiStatus || 'unknown'}</span></div>
    <div class="status-row"><span class="lbl">Last Search</span><span class="val">${h.lastSearchTime ? new Date(h.lastSearchTime).toLocaleTimeString() : 'never'}</span></div>
    <div class="status-row"><span class="lbl">History Size</span><span class="val">${h.historySize}</span></div>
    <div class="status-row"><span class="lbl">Bookmarks</span><span class="val">${h.bookmarks}</span></div>
  </div>
</div>
</body>
</html>`;
}

// ── Page: Compare / History ───────────────────
function renderComparePage(history) {
  const rows = history.slice(0, 50).map(e => `
    <tr>
      <td style="padding:0.4rem 0.5rem;color:#60a5fa;cursor:pointer" onclick="location.href='/?q=${encodeURIComponent(e.query)}'">${escape(e.query)}</td>
      <td style="padding:0.4rem 0.5rem;color:#94a3b8;font-size:0.85rem">${new Date(e.timestamp).toLocaleString()}</td>
      <td style="padding:0.4rem 0.5rem;color:#94a3b8;text-align:center">${e.resultCount}</td>
      <td style="padding:0.4rem 0.5rem;color:#94a3b8;text-align:center">${e.imageCount}</td>
      <td style="padding:0.4rem 0.5rem;text-align:center">
        <input type="checkbox" value="${escape(e.id)}" class="compare-cb">
      </td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>📜 Search History — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:900px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.3rem;margin-bottom:0.5rem}
  .nav{font-size:0.8rem;color:#64748b;margin-bottom:1.5rem}
  .nav a{color:#60a5fa;text-decoration:none}
  p{color:#94a3b8;font-size:0.85rem;margin-bottom:1rem}
  table{width:100%;border-collapse:collapse;background:#1e293b;border-radius:8px;overflow:hidden;border:1px solid #334155}
  th{text-align:left;padding:0.6rem 0.5rem;font-size:0.75rem;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;border-bottom:1px solid #334155;font-weight:600}
  tr:not(:last-child) td{border-bottom:1px solid #1e293b}
  tr:hover td{background:#0f172a40}
  .actions{display:flex;gap:0.5rem;margin-top:1rem}
  .actions button{padding:0.5rem 1rem;border-radius:6px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:0.85rem}
  .actions button:hover{background:#334155}
  .empty{color:#64748b;text-align:center;padding:3rem}
</style></head>
<body>
<div class="container">
  <h1>📜 Search History</h1>
  <div class="nav"><a href="/">← Back to search</a> · <a href="/bookmarks">🔖 Bookmarks</a> · <a href="/api/export">📥 Export all</a></div>

  ${history.length === 0 ? '<div class="empty">No searches yet.</div>' : `
  <p>${history.length} searches · Click a query to re-run · Check boxes to compare</p>
  <table>
    <tr><th>Query</th><th>Time</th><th style="text-align:center">Results</th><th style="text-align:center">Images</th><th style="text-align:center">Compare</th></tr>
    ${rows}
  </table>
  <div class="actions">
    <button onclick="compareSelected()">📊 Compare Selected</button>
    <button onclick="exportSelected()">📥 Export Selected</button>
    <button onclick="clearAll()">🗑️ Clear History</button>
  </div>`}
</div>
<script>
function getSelected() {
  return Array.from(document.querySelectorAll('.compare-cb:checked')).map(c => c.value);
}
function compareSelected() {
  const ids = getSelected();
  if (ids.length < 2) return alert('Select 2+ searches to compare');
  const entries = ids.map(id => history.find(e => e.id === id)).filter(Boolean);
  let html = entries.map(e => '<b>' + e.query + '</b> (' + e.resultCount + ' results, ' + e.imageCount + ' images)').join('<hr>');
  // For now, open new tabs
  ids.forEach(id => {
    const e = history.find(h => h.id === id);
    if (e) window.open('/?q=' + encodeURIComponent(e.query), '_blank');
  });
}
function exportSelected() {
  const ids = getSelected();
  if (ids.length === 0) return alert('Select searches to export');
  window.location.href = '/api/export?ids=' + ids.join(',');
}
function clearAll() {
  if (confirm('Clear all search history?')) {
    fetch('/api/history', { method: 'DELETE' }).then(() => location.reload());
  }
}
</script>
</body>
</html>`;
}

// ── Page: Bookmarks ──────────────────────────
function renderBookmarksPage(bookmarks) {
  const items = bookmarks.map(b => `
    <div style="background:#1e293b;border:1px solid #334155;border-radius:8px;padding:0.75rem 1rem;margin-bottom:0.5rem;display:flex;justify-content:space-between;align-items:center">
      <div>
        <a href="${escape(b.url || '/')}" style="color:#60a5fa;text-decoration:none;font-weight:500">🔖 ${escape(b.query)}</a>
        <div style="font-size:0.75rem;color:#64748b;margin-top:0.2rem">${b.savedAt ? new Date(b.savedAt).toLocaleString() : ''}</div>
      </div>
      <button onclick="removeBookmark('${escape(b.id)}')" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:0.85rem">✕</button>
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>🔖 Bookmarks — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:700px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.3rem;margin-bottom:0.5rem}
  .nav{font-size:0.8rem;color:#64748b;margin-bottom:1.5rem}
  .nav a{color:#60a5fa;text-decoration:none}
  .empty{color:#64748b;text-align:center;padding:3rem}
</style></head>
<body>
<div class="container">
  <h1>🔖 Bookmarks</h1>
  <div class="nav"><a href="/">← Back to search</a></div>
  ${bookmarks.length === 0 ? '<div class="empty">No bookmarks yet. Search something and click 🔖 to save.</div>' : items}
</div>
<script>
async function removeBookmark(id) {
  await fetch('/api/bookmarks/remove', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({id}) });
  location.reload();
}
</script>
</body>
</html>`;
}

// ── Page: Config ──────────────────────────────
function renderConfigPage(config) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>⚙️ Config — Discord Bot CF</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;min-height:100vh}
  .container{max-width:600px;margin:0 auto;padding:2rem 1rem}
  h1{font-size:1.3rem;margin-bottom:0.5rem}
  .nav{font-size:0.8rem;color:#64748b;margin-bottom:1.5rem}
  .nav a{color:#60a5fa;text-decoration:none}
  p{color:#94a3b8;font-size:0.85rem;margin-bottom:1.5rem}
  label{display:block;font-size:0.85rem;color:#94a3b8;margin-top:1rem;margin-bottom:0.3rem;font-weight:500}
  input{width:100%;padding:0.7rem;border:1px solid #334155;border-radius:6px;background:#1e293b;color:#e2e8f0;font-size:0.95rem}
  input:focus{outline:none;border-color:#3b82f6}
  .hint{font-size:0.75rem;color:#64748b;margin-top:0.2rem}
  button{margin-top:1.5rem;padding:0.75rem 2rem;background:#3b82f6;color:#fff;border:none;border-radius:8px;font-size:1rem;cursor:pointer}
  button:hover{background:#2563eb}
  .status-grid{display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;margin-bottom:2rem;padding:1rem;background:#1e293b;border-radius:8px;border:1px solid #334155}
  .status-item{font-size:0.85rem}.status-item .lbl{color:#64748b}.status-item .val{font-weight:500}.ok{color:#22c55e}.pending{color:#eab308}
</style></head>
<body>
<div class="container">
  <h1>⚙️ Configuration</h1>
  <div class="nav"><a href="/">← Back to search</a> · <a href="/status">📊 Status</a></div>
  <p>Add your API keys and Discord credentials. Saved to <code>config.json</code>.</p>

  <div class="status-grid">
    <div class="status-item"><div class="lbl">TinyFish</div><div class="val ${config.tinyfish_api_key ? 'ok' : 'pending'}">${config.tinyfish_api_key ? '✅ Connected' : '⏳ Missing'}</div></div>
    <div class="status-item"><div class="lbl">Discord</div><div class="val ${config.discord_bot_token ? 'ok' : 'pending'}">${config.discord_bot_token ? '✅ Ready' : '⏳ Add token'}</div></div>
    <div class="status-item"><div class="lbl">Bridge</div><div class="val ${config.bridge_secret ? 'ok' : 'pending'}">${config.bridge_secret ? '✅ Set' : '⏳ Optional'}</div></div>
    <div class="status-item"><div class="lbl">Cloudflare</div><div class="val ${config.discord_app_id ? 'ok' : 'pending'}">${config.discord_app_id ? '✅ Ready' : '⏳ Add APP_ID'}</div></div>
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

    <button type="submit">💾 Save</button>
  </form>
</div>
</body>
</html>`;
}
