// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

/**
 * Get a Discord interaction response type value.
 * See: https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object
 */
export const InteractionResponseType = {
  PONG:                                     1,
  CHANNEL_MESSAGE_WITH_SOURCE:             4,
  DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE:     5,
  DEFERRED_UPDATE_MESSAGE:                  6,
  UPDATE_MESSAGE:                           7,
  APPLICATION_COMMAND_AUTOCOMPLETE_RESULT: 8,
  MODAL:                                    9,
};

/**
 * Get the application public key from env.
 */
export function getPublicKey(env) {
  return env.DISCORD_PUBLIC_KEY;
}

/**
 * Get the bot token from env.
 */
export function getBotToken(env) {
  return env.DISCORD_BOT_TOKEN;
}

/**
 * Get the application ID from env.
 */
export function getAppId(env) {
  return env.DISCORD_APP_ID;
}
