// ──────────────────────────────────────────────
// Discord interaction request verification (Ed25519)
// ──────────────────────────────────────────────

import { verifyKey } from 'discord-interactions';

/**
 * Verify that an incoming HTTP request is genuinely from Discord.
 *
 * @param {Request} request
 * @param {string}  publicKey — Discord application public key
 * @returns {Promise<boolean>}
 */
export async function verifyDiscordRequest(request, publicKey) {
  const signature = request.headers.get('X-Signature-Ed25519');
  const timestamp = request.headers.get('X-Signature-Timestamp');
  const body = await request.clone().text();

  if (!signature || !timestamp) return false;

  try {
    return verifyKey(body, signature, timestamp, publicKey);
  } catch {
    return false;
  }
}
