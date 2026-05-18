// ──────────────────────────────────────────────
// Discord REST API helpers
// ──────────────────────────────────────────────

const DISCORD_API = 'https://discord.com/api/v10';

function headers(token) {
  return {
    'Authorization': `Bot ${token}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };
}

/**
 * Create a follow-up message to a deferred interaction.
 * This is how we send the actual search results after acknowledging.
 *
 * @param {string} applicationId
 * @param {string} interactionToken
 * @param {object} payload — Message payload (embeds, content, etc.)
 * @param {string} botToken
 * @returns {Promise<object>}
 */
export async function followUp(applicationId, interactionToken, payload, botToken) {
  const res = await fetch(
    `${DISCORD_API}/webhooks/${applicationId}/${interactionToken}`,
    {
      method: 'POST',
      headers: headers(botToken),
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord followUp error (${res.status}): ${body}`);
  }

  return res.json();
}

/**
 * Edit the original interaction response.
 * Use this to update a deferred message with the final content.
 *
 * @param {string} applicationId
 * @param {string} interactionToken
 * @param {object} payload
 * @param {string} botToken
 * @returns {Promise<object>}
 */
export async function editOriginal(applicationId, interactionToken, payload, botToken) {
  const res = await fetch(
    `${DISCORD_API}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
    {
      method: 'PATCH',
      headers: headers(botToken),
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord editOriginal error (${res.status}): ${body}`);
  }

  return res.json();
}

/**
 * Register global slash commands with Discord.
 * @param {string} appId
 * @param {string} botToken
 * @param {object[]} commands — Array of command definitions
 * @returns {Promise<object[]>}
 */
export async function registerGlobalCommands(appId, botToken, commands) {
  const res = await fetch(`${DISCORD_API}/applications/${appId}/commands`, {
    method: 'PUT',
    headers: headers(botToken),
    body: JSON.stringify(commands),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord register error (${res.status}): ${body}`);
  }

  return res.json();
}

/**
 * Register guild-only slash commands (instant, for testing).
 * @param {string} appId
 * @param {string} guildId
 * @param {string} botToken
 * @param {object[]} commands
 * @returns {Promise<object[]>}
 */
export async function registerGuildCommands(appId, guildId, botToken, commands) {
  const res = await fetch(
    `${DISCORD_API}/applications/${appId}/guilds/${guildId}/commands`,
    {
      method: 'PUT',
      headers: headers(botToken),
      body: JSON.stringify(commands),
    },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord registerGuild error (${res.status}): ${body}`);
  }

  return res.json();
}
