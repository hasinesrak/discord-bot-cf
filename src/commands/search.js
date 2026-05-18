// ──────────────────────────────────────────────
// /search command — modular, self-contained
// ──────────────────────────────────────────────

import { CommandContext } from '../core/context.js';
import { InteractionResponseType } from '../utils/helpers.js';
import { runSearch } from '../core/search-runner.js';
import { thinkingEmbed, errorEmbed } from '../utils/embed.js';
import { editOriginal } from '../discord/api.js';
import { getBotToken, getAppId } from '../utils/helpers.js';

export const searchCommand = {
  // ── Slash command definition ──────────────────
  definition: {
    name: 'search',
    description: 'Search the web and get results with images',
    options: [
      {
        type: 3, // STRING
        name: 'query',
        description: 'What to search for',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'location',
        description: 'Country code for geo-targeted results (e.g. US, GB, FR)',
        required: false,
      },
      {
        type: 3, // STRING
        name: 'language',
        description: 'Language code (e.g. en, fr, de)',
        required: false,
      },
    ],
  },

  // ── Command handler ───────────────────────────
  /**
   * @param {CommandContext} ctx
   * @returns {Promise<Response>}
   */
  async handler(ctx) {
    const query    = ctx.getOption('query');
    if (!query || query.trim().length === 0) {
      return jsonResponse({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          embeds: [errorEmbed('Invalid Query', 'Please provide a search term.')],
          flags: 1 << 6, // ephemeral
        },
      });
    }

    // Defer — we need time for API calls
    return jsonResponse({
      type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      data: {
        embeds: [thinkingEmbed()],
      },
    });
  },
};

/**
 * Process the search after the interaction is deferred.
 * Called from index.js via ctx.waitUntil().
 *
 * @param {CommandContext} ctx
 */
export async function executeSearchSlash(ctx) {
  const query    = ctx.getOption('query');
  const location = ctx.getOption('location') || undefined;
  const language = ctx.getOption('language') || undefined;
  const username = ctx.user?.username || 'unknown';

  try {
    const embeds = await runSearch(query, { location, language, username });
    await editOriginal(ctx.env.DISCORD_APP_ID, ctx.token, { embeds }, ctx.env.DISCORD_BOT_TOKEN);
  } catch (err) {
    console.error('Search handler error:', err);
    const message = err.name === 'AbortError'
      ? 'The search took too long. Please try a simpler query.'
      : `An error occurred: ${err.message}`;
    try {
      await editOriginal(ctx.env.DISCORD_APP_ID, ctx.token, {
        embeds: [errorEmbed('Search Failed', message)],
      }, ctx.env.DISCORD_BOT_TOKEN);
    } catch (e) {
      console.error('Failed to send error response:', e);
    }
  }
}

// ── Helper ───────────────────────────────────

function jsonResponse(data) {
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json' },
  });
}
