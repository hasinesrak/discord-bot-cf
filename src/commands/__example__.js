// ──────────────────────────────────────────────
// Example command — template for adding new tools
// ──────────────────────────────────────────────
//
// To add a new command:
//   1. Copy this file to commands/yourcommand.js
//   2. Replace the definition and handler
//   3. Import + register in core/handler.js
//
// No changes needed to index.js, the registry,
// or any other file. That's the whole point.
//

export const exampleCommand = {
  // ── Slash command definition ──────────────────
  // See: https://discord.com/developers/docs/interactions/application-commands#application-command-object
  definition: {
    name: 'example',
    description: 'An example command — remove and replace with your tool',
    options: [
      {
        type: 3, // STRING
        name: 'input',
        description: 'Some input for the tool',
        required: true,
      },
    ],
  },

  // ── Command handler ───────────────────────────
  /**
   * @param {import('../core/context.js').CommandContext} ctx
   * @returns {Promise<Response>}
   */
  async handler(ctx) {
    const input = ctx.getOption('input');

    return new Response(JSON.stringify({
      type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
      data: {
        content: `You said: ${input}`,
      },
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
