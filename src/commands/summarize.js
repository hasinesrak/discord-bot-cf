// ──────────────────────────────────────────────
// /summarize command — TinyFish Fetch to summarize a URL
// ──────────────────────────────────────────────

import { InteractionResponseType } from '../utils/helpers.js';
import { fetchContents } from '../providers/tinyfish.js';
import { editOriginal } from '../discord/api.js';
import { errorEmbed, Colors } from '../utils/embed.js';

export const summarizeCommand = {
  definition: {
    name: 'summarize',
    description: 'Summarize a web page using TinyFish Fetch',
    options: [
      {
        type: 3, // STRING
        name: 'url',
        description: 'URL of the page to summarize',
        required: true,
      },
    ],
  },

  async handler(ctx) {
    const url = ctx.getOption('url');
    if (!url?.trim()) {
      return immediateResponse(errorEmbed('Missing URL', 'Please provide a URL to summarize.'));
    }

    // Basic URL validation
    try {
      new URL(url);
    } catch {
      return immediateResponse(errorEmbed('Invalid URL', 'Please provide a valid URL (e.g. https://example.com).'));
    }

    return deferredResponse();
  },
};

export async function executeSummarize(ctx) {
  const url = ctx.getOption('url');
  const botToken = ctx.env.DISCORD_BOT_TOKEN;
  const appId = ctx.env.DISCORD_APP_ID;

  try {
    const data = await fetchContents(url, { format: 'markdown' });
    const page = data.results?.[0];

    if (!page || !page.text) {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('No Content', 'Could not extract content from that URL. The page might be blocked or require JavaScript.')],
      }, botToken);
      return;
    }

    // Simple summarization: extract title, description, and first meaningful content
    const title = page.title || url;
    const description = page.description || '';

    // Get first ~500 chars of content as summary
    const text = (page.text || '')
      .replace(/#{1,6}\s/g, '')       // strip markdown headers
      .replace(/\n{3,}/g, '\n\n')      // normalize whitespace
      .trim();

    const summary = text.slice(0, 800);
    const truncated = text.length > 800;

    const embed = {
      color: 0x10B981,
      title: `📄 ${title.slice(0, 100)}`,
      url: page.final_url || url,
      description: description.slice(0, 200),
      fields: [
        {
          name: '📝 Summary',
          value: summary.slice(0, 1024) + (truncated ? '…' : ''),
          inline: false,
        },
        {
          name: '🌐 Source',
          value: `[Open page](${page.final_url || url})`,
          inline: true,
        },
        {
          name: '📏 Length',
          value: `${text.length} chars`,
          inline: true,
        },
      ],
      footer: {
        text: `TinyFish Fetch • ${page.language || 'en'}`,
      },
      timestamp: new Date().toISOString(),
    };

    await editOriginal(appId, ctx.token, { embeds: [embed] }, botToken);
  } catch (err) {
    console.error('Summarize error:', err);
    try {
      await editOriginal(appId, ctx.token, {
        embeds: [errorEmbed('Summarize Failed', err.message)],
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
      embeds: [{ color: Colors.PRIMARY, description: '📄 Fetching and summarizing page...' }],
    },
  }), { headers: { 'Content-Type': 'application/json' } });
}
