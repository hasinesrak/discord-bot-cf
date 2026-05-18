// ──────────────────────────────────────────────
// /help command — auto-generated from registry
// ──────────────────────────────────────────────

import { getHelpData } from '../core/handler.js';
import { Colors } from '../utils/embed.js';

export const helpCommand = {
  definition: {
    name: 'help',
    description: 'Show all available commands or details for a specific one',
    options: [
      {
        type: 3, // STRING
        name: 'command',
        description: 'Get details for a specific command',
        required: false,
        autocomplete: false,
      },
    ],
  },

  async handler(ctx) {
    const cmdName = ctx.getOption('command');
    const data = getHelpData();

    if (cmdName) {
      // Show details for a specific command
      for (const group of data) {
        const match = group.commands.find(c => c.name === cmdName);
        if (match) {
          return buildResponse({
            color: Colors.PRIMARY,
            title: `/${match.name}`,
            description: match.description,
            fields: [
              { name: 'Category', value: group.category, inline: true },
              { name: 'Cooldown', value: match.cooldown ? `${match.cooldown}s` : 'None', inline: true },
              { name: 'Usage', value: `\`${match.usage}\``, inline: false },
            ],
            footer: { text: `${data.length} categories • ${countCommands(data)} commands total` },
          });
        }
      }

      return buildResponse({
        color: Colors.ERROR,
        description: `Unknown command: \`/${cmdName}\`. Use \`/help\` to see all commands.`,
      });
    }

    // Show all commands grouped by category
    const embeds = data.map(group => ({
      color: Colors.PRIMARY,
      title: group.category,
      description: group.commands.map(c =>
        `\`/${c.name}\` — ${c.description}`
      ).join('\n'),
      fields: group.commands.map(c => ({
        name: `/${c.name}`,
        value: `${c.description}\nUsage: \`${c.usage}\``,
        inline: false,
      })),
    }));

    return buildResponse({
      embeds,
      content: `🤖 **Discord Bot CF** — ${countCommands(data)} commands available\nType \`/help <command>\` for details on a specific command.`,
    });
  },
};

function countCommands(data) {
  return data.reduce((sum, g) => sum + g.commands.length, 0);
}

function buildResponse(data) {
  const payload = {
    type: 4,
    data: {},
  };

  if (data.content) payload.data.content = data.content;
  if (data.embeds) payload.data.embeds = data.embeds;
  if (data.color || data.title || data.description || data.fields) {
    payload.data.embeds = [{
      color: data.color,
      title: data.title,
      description: data.description,
      fields: data.fields,
      footer: data.footer,
      timestamp: new Date().toISOString(),
    }];
  }

  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
  });
}
