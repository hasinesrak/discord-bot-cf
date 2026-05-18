#!/usr/bin/env node
// ──────────────────────────────────────────────
// demo.js — Run the bot's search in the terminal
// ──────────────────────────────────────────────
//
// Demonstrates the full search pipeline (text + images)
// without needing Discord or Cloudflare.
//
// Usage:  node demo.js <query>
// Example: node demo.js "machine learning"
//         node demo.js cats
//         node demo.js "aurora borealis"
// ──────────────────────────────────────────────

globalThis.TINYFISH_API_KEY = process.env.TINYFISH_API_KEY || '';

if (!globalThis.TINYFISH_API_KEY) {
  console.error('❌ TINYFISH_API_KEY not set.');
  console.error('   export TINYFISH_API_KEY=sk-tinyfish-...');
  process.exit(1);
}

const query = process.argv[2];
if (!query) {
  console.error('Usage: node demo.js <search query>');
  console.error('  e.g. node demo.js "machine learning"');
  process.exit(1);
}

const TF_SEARCH_URL = 'https://api.search.tinyfish.ai';
const TF_FETCH_URL  = 'https://api.fetch.tinyfish.ai';

async function main() {
  console.log(`\n🔍 Searching for: "${query}"\n`);
  console.log('═'.repeat(60));

  // ── Step 1: Text search ──────────────────
  console.time('  Text search');
  const searchRes = await fetch(`${TF_SEARCH_URL}?query=${encodeURIComponent(query)}`, {
    headers: {
      'X-API-Key': globalThis.TINYFISH_API_KEY,
      'Accept': 'application/json',
    },
  });
  const searchData = await searchRes.json();
  console.timeEnd('  Text search');

  console.log(`\n📄 WEB RESULTS (${searchData.results?.length || 0} found)\n`);
  const results = (searchData.results || []).slice(0, 5);
  for (const r of results) {
    console.log(`  ${r.position}. ${r.title}`);
    console.log(`     ${(r.snippet || '').slice(0, 120)}`);
    console.log(`     🔗 ${r.url}`);
    console.log();
  }

  // ── Step 2: Fetch images from top 3 result pages ──
  if (results.length > 0) {
    console.log('═'.repeat(60));
    console.time('  Image search');
    const topUrls = results.slice(0, 3).map(r => r.url).filter(Boolean);

    const fetchRes = await fetch(TF_FETCH_URL, {
      method: 'POST',
      headers: {
        'X-API-Key': globalThis.TINYFISH_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        urls: topUrls,
        format: 'html',
        image_links: true,
      }),
    });
    const fetchData = await fetchRes.json();
    console.timeEnd('  Image search');

    // Score and filter images
    const allImages = [];
    for (const result of fetchData.results || []) {
      if (result.image_links) allImages.push(...result.image_links);
    }

    const scored = allImages
      .map(url => ({ url, score: scoreImage(url) }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score);

    const seen = new Set();
    const unique = scored.filter(item => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });

    const images = unique.slice(0, 6);

    console.log(`\n🖼️  IMAGES (${images.length} best of ${allImages.length} total)\n`);
    for (const img of images) {
      console.log(`  • ${img.url.slice(0, 130)}`);
      console.log(`    (score: ${img.score})`);
      console.log();
    }
  }

  console.log('═'.repeat(60));
  console.log('✅ Search complete!');
  console.log('   Next: deploy to Cloudflare → invite to Discord → type ".search <query>"');
  console.log();
}

// ── Image scoring (same as the bot uses) ────
function scoreImage(url) {
  if (!url || typeof url !== 'string') return 0;
  if (url.startsWith('data:')) return 0;
  if (url.length < 20) return 0;

  const lower = url.toLowerCase();
  if (lower.includes('favicon') || lower.includes('logo') || lower.includes('sprite')) return 0;
  if (lower.includes('pixel') || lower.includes('1x1') || lower.includes('spacer')) return 0;
  if (lower.includes('placeholder') || lower.includes('button') || lower.includes('captcha')) return 0;
  if (lower.includes('advertisement') || lower.includes('ad.')) return 0;

  let score = 10;
  if (/\.(jpg|jpeg)(\?|$)/i.test(lower)) score += 30;
  else if (/\.(png)(\?|$)/i.test(lower)) score += 25;
  else if (/\.(webp)(\?|$)/i.test(lower)) score += 20;
  else if (/\.(avif)(\?|$)/i.test(lower)) score += 20;
  else if (/\.(gif)(\?|$)/i.test(lower)) score += 15;
  else return 0;

  const dimMatch = url.match(/[\/\-](\d+)(?:px|[xX](?=\d+[._-]))/i);
  if (dimMatch) {
    const px = parseInt(dimMatch[1], 10);
    if (px >= 800) score += 25;
    else if (px >= 400) score += 15;
    else if (px >= 200) score += 8;
  }

  if (lower.includes('upload.wikimedia')) score += 15;
  if (lower.includes('images.unsplash')) score += 20;
  if (lower.includes('staticflickr')) score += 15;
  if (lower.includes('cdn.') || lower.includes('media.')) score += 5;
  if (url.startsWith('https://')) score += 5;

  if (lower.includes('og') || lower.includes('featured') || lower.includes('hero')) score += 15;

  return score;
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
