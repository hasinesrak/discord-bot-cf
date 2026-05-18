// ──────────────────────────────────────────────
// Shared search runner — used by both slash commands and prefix commands
// ──────────────────────────────────────────────

import {
  search as tfSearch,
  searchImages as tfSearchImages,
} from '../providers/tinyfish.js';

import {
  searchResultsEmbed,
  imageGalleryEmbed,
  errorEmbed,
  Colors,
} from '../utils/embed.js';

/**
 * Run a full search (text + images) and return Discord embed objects.
 *
 * @param {string}  query
 * @param {object}  [opts]
 * @param {string}  [opts.location]
 * @param {string}  [opts.language]
 * @param {string}  [opts.username] — Discord username for footer
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<object[]>} — Array of Discord embed objects
 */
export async function runSearch(query, opts = {}) {
  const location = opts.location;
  const language = opts.language;
  const username = opts.username || 'unknown';

  globalThis._requestingUser = username;

  // Run text search and image fetch in parallel, with independent error handling
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  const [searchData, imageUrls] = await Promise.all([
    tfSearch(query, { location, language, signal: controller.signal })
      .catch(err => {
        console.error('Text search failed:', err);
        return null;
      }),
    tfSearchImages(query, { signal: controller.signal })
      .catch(err => {
        console.error('Image search failed:', err);
        return [];
      }),
  ]);

  clearTimeout(timeout);
  globalThis._requestingUser = username;

  // Build embeds
  const embeds = [];

  if (searchData && searchData.results && searchData.results.length > 0) {
    const topResults = searchData.results.slice(0, 5);
    embeds.push(searchResultsEmbed(query, topResults));
  } else {
    embeds.push(
      errorEmbed('No Results', `No search results found for "${query}". Try a different query.`)
    );
  }

  if (imageUrls.length > 0) {
    embeds.push(imageGalleryEmbed(query, imageUrls.slice(0, 4)));
  }

  return embeds;
}
