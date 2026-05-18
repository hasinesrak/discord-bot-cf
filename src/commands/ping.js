// ──────────────────────────────────────────────
// /ping command — minimal example of the modular system
// ──────────────────────────────────────────────
//
// This is the simplest possible command. Shows the bare minimum pattern:
//   1. A `definition` object (name, description, options)
//   2. A `handler` function (returns a Response)
//
// Copy this pattern to add your own tools.

export const pingCommand = {
  definition: {
    name: 'ping',
    description: 'Check if the bot is responsive',
    options: [],
  },

  async handler(ctx) {
    const latency = Date.now() - new Date(ctx.interaction?.id?.slice(0, -4) / 1000 || 0).getTime();

    return new Response(JSON.stringify({
      type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
      data: {
        embeds: [{
          color: 0x5865F2,
          title: '🏓 Pong!',
          fields: [
            { name: 'Latency', value: `${Math.abs(latency)}ms`, inline: true },
            { name: 'Node', value: 'Cloudflare Workers', inline: true },
          ],
          footer: { text: `Requested by @${ctx.user?.username || 'unknown'}` },
          timestamp: new Date().toISOString(),
        }],
      },
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
