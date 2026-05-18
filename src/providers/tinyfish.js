// ──────────────────────────────────────────────
// TinyFish API client — Search + Fetch
// ──────────────────────────────────────────────

const TF_SEARCH_URL = 'https://api.search.tinyfish.ai';
const TF_FETCH_URL  = 'https://api.fetch.tinyfish.ai';

/**
 * @typedef {Object} SearchResult
 * @property {number}  position
 * @property {string}  site_name
 * @property {string}  title
 * @property {string}  snippet
 * @property {string}  url
 */

/**
 * @typedef {Object} SearchResponse
 * @property {string}        query
 * @property {SearchResult[]} results
 * @property {number}        total_results
 */

/**
 * Search the web using TinyFish.
 * @param {string}  query
 * @param {object}  [opts]
 * @param {string}  [opts.location]
 * @param {string}  [opts.language]
 * @param {number}  [opts.page]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<SearchResponse>}
 */
export async function search(query, opts = {}) {
  const params = new URLSearchParams({ query });
  if (opts.location) params.set('location', opts.location);
  if (opts.language) params.set('language', opts.language);
  if (opts.page != null) params.set('page', String(opts.page));

  const res = await fetch(`${TF_SEARCH_URL}?${params}`, {
    headers: {
      'X-API-Key': getTfKey(),
      'Accept': 'application/json',
    },
    signal: opts.signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`TinyFish Search error (${res.status}): ${body}`);
  }

  return res.json();
}

/**
 * @typedef {Object} FetchResult
 * @property {string}   url
 * @property {string}   [final_url]
 * @property {string}   [title]
 * @property {string}   [description]
 * @property {string}   [text]
 * @property {string[]} [links]
 * @property {string[]} [image_links]
 */

/**
 * @typedef {Object} FetchResponse
 * @property {FetchResult[]} results
 * @property {Array<{url:string,error:string}>} errors
 */

/**
 * Fetch and extract content / images from URLs via TinyFish.
 * @param {string|string[]} urls
 * @param {object}          [opts]
 * @param {'markdown'|'html'|'json'} [opts.format]
 * @param {boolean}         [opts.links]
 * @param {boolean}         [opts.image_links]
 * @param {AbortSignal}     [opts.signal]
 * @returns {Promise<FetchResponse>}
 */
export async function fetchContents(urls, opts = {}) {
  const urlList = Array.isArray(urls) ? urls : [urls];

  const body = {
    urls: urlList,
    format: opts.format || 'markdown',
  };
  if (opts.links) body.links = true;
  if (opts.image_links) body.image_links = true;

  const res = await fetch(TF_FETCH_URL, {
    method: 'POST',
    headers: {
      'X-API-Key': getTfKey(),
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`TinyFish Fetch error (${res.status}): ${errBody}`);
  }

  return res.json();
}

// ── Image search ──────────────────────────────

/**
 * Search for images by extracting them from the top search result pages.
 *
 * Strategy:
 *   1. TinyFish Search → get top 3-4 result URLs
 *   2. TinyFish Fetch those URLs with image_links=true
 *   3. Score/filter out icons, nav images, SVGs, data URIs
 *   4. Return the best content-relevant images
 *
 * @param {string} query
 * @param {object} [opts]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<string[]>} — Up to 6 image URLs
 */
export async function searchImages(query, opts = {}) {
  // ── Step 1: Search for the query ────────────
  const searchData = await search(query, {
    page: 0,
    signal: opts.signal,
  });

  if (!searchData?.results?.length) {
    return [];
  }

  // ── Step 2: Fetch top 3 unique result pages ─
  const topUrls = searchData.results
    .slice(0, 3)
    .map(r => r.url)
    .filter(Boolean);

  if (topUrls.length === 0) return [];

  const fetchData = await fetchContents(topUrls, {
    format: 'html',
    image_links: true,
    signal: opts.signal,
  });

  // ── Step 3: Collect and score images ──────
  const allImages = [];
  for (const result of fetchData.results || []) {
    if (result.image_links && Array.isArray(result.image_links)) {
      allImages.push(...result.image_links);
    }
  }

  const scored = allImages
    .map(url => ({ url, score: scoreImage(url) }))
    .filter(item => item.score > 0);

  // Sort by score (best first), deduplicate
  scored.sort((a, b) => b.score - a.score);

  const seen = new Set();
  const unique = [];
  for (const item of scored) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    unique.push(item.url);
  }

  return unique.slice(0, 6);
}

/**
 * Score an image URL on quality / relevance.
 * Returns a number; higher = better. 0 means discard.
 */
function scoreImage(url) {
  if (!url || typeof url !== 'string') return 0;
  if (url.startsWith('data:')) return 0;
  if (url.length < 20) return 0;

  const lower = url.toLowerCase();

  // ── Immediate disqualifiers ─────────────────
  if (lower.includes('favicon')) return 0;
  if (lower.includes('logo')) return 0;
  if (lower.includes('sprite')) return 0;
  if (lower.includes('pixel')) return 0;
  if (lower.includes('1x1') || lower.includes('1×1')) return 0;
  if (lower.includes('spacer')) return 0;
  if (lower.includes('placeholder')) return 0;
  if (lower.includes('button')) return 0;
  if (lower.includes('loading')) return 0;
  if (lower.includes('captcha')) return 0;
  if (lower.includes('advertisement') || lower.includes('ad.')) return 0;

  // ── Extension check — required ─────────────
  let score = 10;
  if (/\.(jpg|jpeg)(\?|$)/i.test(lower)) score += 30;
  else if (/\.(png)(\?|$)/i.test(lower)) score += 25;
  else if (/\.(webp)(\?|$)/i.test(lower)) score += 20;
  else if (/\.(avif)(\?|$)/i.test(lower)) score += 20;
  else if (/\.(gif)(\?|$)/i.test(lower)) score += 15;
  else return 0;

  // Detect pixel dimensions in URL — catches /250px-Name.jpg, -150x150.jpg, /120px-Thumb.png etc.
  const dimMatch = url.match(/[\/\-](\d+)(?:px|[xX](?=\d+[._-]))/i);
  if (dimMatch) {
    const px = parseInt(dimMatch[1], 10);
    if (px >= 800) score += 25;
    else if (px >= 400) score += 15;
    else if (px >= 200) score += 8;
  }

  // ── Quality signals ────────────────────────
  // Wikipedia / Wikimedia — excellent content source
  if (lower.includes('upload.wikimedia')) score += 15;
  if (lower.includes('wikipedia')) score += 10;

  // Trusted image hosts
  if (lower.includes('images.unsplash'))  score += 20;
  if (lower.includes('staticflickr'))     score += 15;
  if (lower.includes('flickr'))           score += 10;
  if (lower.includes('imgur'))            score += 10;
  if (lower.includes('cdn.') || lower.includes('media.')) score += 5;

  // Featured / hero / OG images are best
  if (lower.includes('og') || lower.includes('featured') ||
      lower.includes('hero') || lower.includes('header')) score += 15;
  if (lower.includes('content') || lower.includes('main') ||
      lower.includes('post') || lower.includes('article')) score += 5;

  // Prefer HTTPS
  if (url.startsWith('https://')) score += 5;

  return score;
}

function getTfKey() {
  const key = globalThis.TINYFISH_API_KEY;
  if (!key) throw new Error('TINYFISH_API_KEY is not set. Use `wrangler secret put TINYFISH_API_KEY`');
  return key;
}
