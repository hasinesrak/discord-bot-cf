// ──────────────────────────────────────────────
// /news command — TinyFish for recent news
// ──────────────────────────────────────────────

import { InteractionResponseType } from '../utils/helpers.js';
import { search as tfSearch } from '../providers/tinyfish.js';
import { editOriginal } from '../discord/api.js';
import { errorEmbed, Colors } from '../utils/embed.js';

export const newsCommand = {
  definition: {
    name: 'news',
    description: 'Get the latest news on a topic',
    options: [
      {
        type: 3, // STRING
        name: 'topic',
        description: 'News topic (e.g. AI, space, climate)',
        required: true,
      },
      {
        type: 3, // STRING
        name: 'location',
        description: 'Country code (e.g. US, GB)',
        required: false,
      },
    ],
  },

  async handler(ctx) {
    const topic = ctx.getOption('topic');
    if (!topic?.trim()) {
      return immediateResponse(errorEmbed('Missing Topic', 'Please provide a news topic.'));
    }

    return deferredResponse();
  },
};

export async function executeNews(ctx) {
  const topic = ctx.getOption('topic');
  const location = ctx.getOption('location') || undefined;
  const botToken = ctx.env.DISCORD_BOT_TOKEN;
  const appId = ctx.env.DISCORD_APP_ID;

  try {
    // Search with news-focused query
    const searchData = await tfSearch(`${topic} news`, {
      location,
      language: 'en',
    });

    if (!searchData?.results?.length) {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('No News', `No recent news found for "${topic}".`)],
      }, botToken);
      return;
    }

    const articles = searchData.results.slice(0, 5);

    const embed = {
      color: 0xDC2626,
      title: `📰 ${topic.charAt(0).toUpperCase() + topic.slice(1)} — Latest News`,
      description: articles.map((a, i) =>
        `${i + 1}. **[${a.title}](${a.url})**\n${(a.snippet || '').slice(0, 150)}`
      ).join('\n\n'),
      footer: {
        text: `TinyFish Search • ${searchData.total_results} articles found`,
      },
      timestamp: new Date().toISOString(),
    };

    await editOriginal(appId, ctx.token, { embeds: [embed] }, botToken);
  } catch (err) {
    console.error('News handler error:', err);
    try {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('News Failed', err.message)],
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
      embeds: [{ color: Colors.PRIMARY, description: '📰 Fetching latest news...' }],
    },
  }), { headers: { 'Content-Type': 'application/json' } });
}
