// ──────────────────────────────────────────────
// /translate command — TinyFish for translation lookup
// ──────────────────────────────────────────────

import { InteractionResponseType } from '../utils/helpers.js';
import { search as tfSearch } from '../providers/tinyfish.js';
import { editOriginal } from '../discord/api.js';
import { errorEmbed, Colors } from '../utils/embed.js';

// Common language map for display
const LANGUAGES = {
  'spanish': 'es', 'french': 'fr', 'german': 'de', 'italian': 'it',
  'portuguese': 'pt', 'russian': 'ru', 'japanese': 'ja', 'chinese': 'zh',
  'korean': 'ko', 'arabic': 'ar', 'hindi': 'hi', 'bengali': 'bn',
  'dutch': 'nl', 'polish': 'pl', 'turkish': 'tr', 'vietnamese': 'vi',
  'thai': 'th', 'swedish': 'sv', 'danish': 'da', 'finnish': 'fi',
  'norwegian': 'no', 'czech': 'cs', 'romanian': 'ro', 'hungarian': 'hu',
  'greek': 'el', 'hebrew': 'he', 'indonesian': 'id', 'malay': 'ms',
  'ukrainian': 'uk',
};

export const translateCommand = {
  definition: {
    name: 'translate',
    description: 'Look up a translation using web search',
    options: [
      {
        type: 3, // STRING
        name: 'text',
        description: 'Word or phrase to translate',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'language',
        description: 'Target language (e.g. French, Spanish, Japanese)',
        required: false,
      },
    ],
  },

  async handler(ctx) {
    const text = ctx.getOption('text');
    if (!text?.trim()) {
      return immediateResponse(errorEmbed('Missing Text', 'Please provide text to translate.'));
    }

    return deferredResponse();
  },
};

export async function executeTranslate(ctx) {
  const text = ctx.getOption('text');
  const language = ctx.getOption('language') || 'spanish';
  const botToken = ctx.env.DISCORD_BOT_TOKEN;
  const appId = ctx.env.DISCORD_APP_ID;

  try {
    // Search for translation using web results
    const langCode = LANGUAGES[language.toLowerCase()] || language;
    const searchData = await tfSearch(`translate "${text}" to ${langCode}`);

    if (!searchData?.results?.length) {
      // Try a broader search
      const fallback = await tfSearch(`"${text}" meaning in ${language}`);
      if (!fallback?.results?.length) {
        await editOriginal(appId, ctx.token, {
          embeds: [errorEmbed('Not Found', `Could not find a translation for "${text}" to ${language}.`)],
        }, botToken);
        return;
      }
    }

    const results = (searchData?.results || []).slice(0, 3);

    const embed = {
      color: 0x8B5CF6,
      title: `🌐 "${text}" → ${language}`,
      description: results.map((r, i) =>
        `${i + 1}. **[${r.title}](${r.url})**\n${(r.snippet || '').slice(0, 200)}`
      ).join('\n\n'),
      footer: {
        text: `TinyFish Search • Language: ${language}`,
      },
      timestamp: new Date().toISOString(),
    };

    await editOriginal(appId, ctx.token, { embeds: [embed] }, botToken);
  } catch (err) {
    console.error('Translate error:', err);
    try {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('Translate Failed', err.message)],
      }, botToken);
    } catch (e) {
      console.error('Failed to send error:', e);
    }
  }
}

function immediateResponse(embed) {
  return new Response(JSON.stringify({
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { embeds: [embed], flags: 1 << 6 },
  }), { headers: { 'Content-Type': 'application/json' } });
}

function deferredResponse() {
  return new Response(JSON.stringify({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    data: {
      embeds: [{ color: Colors.PRIMARY, description: '🌐 Looking up translation...' }],
    },
  }), { headers: { 'Content-Type': 'application/json' } });
}
