// ──────────────────────────────────────────────
// /define command — demonstrates a realistic tool using TinyFish
// ──────────────────────────────────────────────
//
// This shows how to use TinyFish Search API directly from a command,
// with the deferred response pattern (for slow operations).

import { InteractionResponseType } from '../utils/helpers.js';
import { search as tfSearch } from '../providers/tinyfish.js';
import { editOriginal } from '../discord/api.js';
import { errorEmbed, Colors } from '../utils/embed.js';

export const defineCommand = {
  definition: {
    name: 'define',
    description: 'Look up the definition of a word or concept',
    options: [
      {
        type: 3, // STRING
        name: 'term',
        description: 'Word or concept to define',
        required: true,
      },
    ],
  },

  async handler(ctx) {
    const term = ctx.getOption('term');
    if (!term || !term.trim()) {
      return new Response(JSON.stringify({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          embeds: [errorEmbed('Missing Term', 'Please provide a word or concept to define.')],
          flags: 1 << 6,
        },
      }), { headers: { 'Content-Type': 'application/json' } });
    }

    // Defer — we need time for API calls
    return new Response(JSON.stringify({
      type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      data: {
        embeds: [{
          color: Colors.PRIMARY,
          description: `📖 Looking up "${term}"...`,
        }],
      },
    }), { headers: { 'Content-Type': 'application/json' } });
  },
};

/**
 * Process the definition lookup after deferral.
 * Called from index.js via ctx.waitUntil().
 */
export async function executeDefine(ctx) {
  const term = ctx.getOption('term');
  const botToken = ctx.env.DISCORD_BOT_TOKEN;
  const appId = ctx.env.DISCORD_APP_ID;

  try {
    // Search for definition using TinyFish
    const searchData = await tfSearch(`define: ${term}`);

    if (!searchData?.results?.length) {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('Not Found', `No definition found for "${term}".`)],
      }, botToken);
      return;
    }

    // Pick the best results — prefer Wikipedia and dictionary sites
    const defResults = searchData.results.slice(0, 3);

    const embed = {
      color: 0x8B5CF6,
      title: `📖 "${term}"`,
      description: defResults.map((r, i) =>
        `${i + 1}. **[${r.title}](${r.url})**\n${(r.snippet || '').slice(0, 250)}`
      ).join('\n\n'),
      footer: { text: `TinyFish Search • ${searchData.total_results} results` },
      timestamp: new Date().toISOString(),
    };

    await editOriginal(appId, ctx.token, { embeds: [embed] }, botToken);
  } catch (err) {
    console.error('Define handler error:', err);
    try {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('Lookup Failed', err.message)],
      }, botToken);
    } catch (e) {
      console.error('Failed to send error:', e);
    }
  }
}
