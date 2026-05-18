// ──────────────────────────────────────────────
// Discord embed builders
// ──────────────────────────────────────────────

/** Brand colors */
export const Colors = {
  PRIMARY: 0x5865F2,   // Discord Blurple
  SEARCH:  0x3B82F6,   // Blue
  IMAGE:   0x8B5CF6,   // Purple
  ERROR:   0xEF4444,   // Red
};

/**
 * Build the main search results embed.
 * @param {string} query
 * @param {import('../providers/tinyfish.js').SearchResult[]} results
 * @returns {object} Discord embed
 */
export function searchResultsEmbed(query, results) {
  const embed = {
    color: Colors.SEARCH,
    title: `🔍 Search results for "${query}"`,
    description: `Top ${results.length} results`,
    fields: results.map((r, i) => ({
      name: `${i + 1}. ${r.title}`,
      value: truncate(r.snippet, 100) + `\n[View page](${r.url})`,
      inline: false,
    })),
    footer: {
      text: `TinyFish Search • Requested by @${globalThis._requestingUser || 'unknown'}`,
    },
    timestamp: new Date().toISOString(),
  };

  return embed;
}

/**
 * Build an image gallery embed.
 * @param {string} query
 * @param {string[]} imageUrls — Up to 12 image URLs
 * @returns {object} Discord embed
 */
export function imageGalleryEmbed(query, imageUrls) {
  if (!imageUrls.length) {
    return {
      color: Colors.IMAGE,
      title: '🖼️ Images',
      description: 'No images found for this query.',
    };
  }

  // Show first image as the main embed image, rest as a field
  const embed = {
    color: Colors.IMAGE,
    title: `🖼️ Images for "${query}"`,
    image: { url: imageUrls[0] },
    description: imageUrls.length > 1
      ? `*+${imageUrls.length - 1} more images (see below)*`
      : null,
    footer: {
      text: `TinyFish Fetch • Requested by @${globalThis._requestingUser || 'unknown'}`,
    },
    timestamp: new Date().toISOString(),
  };

  return embed;
}

/**
 * Build an error embed.
 * @param {string} title
 * @param {string} message
 * @returns {object}
 */
export function errorEmbed(title, message) {
  return {
    color: Colors.ERROR,
    title: `❌ ${title}`,
    description: message,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Build a "thinking" embed for the deferred response.
 * @returns {object}
 */
export function thinkingEmbed() {
  return {
    color: Colors.PRIMARY,
    description: '🔎 Searching...',
  };
}

function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.slice(0, max) + '…' : str;
}
