// ──────────────────────────────────────────────
// Command context — wraps Discord interaction data
// ──────────────────────────────────────────────

/**
 * Lightweight context object passed to every command handler.
 * In the future, this can be extended for prefix-command transport
 * without changing the command implementations.
 */
export class CommandContext {
  /**
   * @param {object} interaction — The raw Discord interaction payload
   * @param {object} env  — Cloudflare Worker env bindings
   * @param {object} ctx  — Cloudflare Worker execution context
   */
  constructor(interaction, env, ctx) {
    this.interaction = interaction;
    this.env = env;
    this.ctx = ctx;

    /** Discord interaction metadata */
    this.id = interaction.id;
    this.token = interaction.token;
    this.applicationId = interaction.application_id;
    this.guildId = interaction.guild_id;
    this.channelId = interaction.channel_id;
    this.user = interaction.member?.user ?? interaction.user;
    this.member = interaction.member;
  }

  /** Convenience: the invoked command name */
  get commandName() {
    return this.interaction.data?.name;
  }

  /** Get a slash command option value by name */
  getOption(name) {
    const options = this.interaction.data?.options ?? [];
    return options.find(o => o.name === name)?.value;
  }
}
