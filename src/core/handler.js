// ──────────────────────────────────────────────
// Command registry — plugin-style, extensible
// ──────────────────────────────────────────────

import { searchCommand } from '../commands/search.js';
import { pingCommand } from '../commands/ping.js';
import { defineCommand } from '../commands/define.js';

/**
 * Registry of all commands.
 * Each entry: { data: SlashCommandDefinition, handler: (ctx) => Promise<Response> }
 *
 * To add a new command:
 *   1. Create src/commands/mycommand.js exporting { definition, handler }
 *   2. Import it below
 *   3. Add to the registry
 *
 * That's it — no wiring changes needed anywhere else.
 */
const registry = new Map();

// ── Register built-in commands ─────────────────
registry.set('search', searchCommand);
registry.set('ping', pingCommand);
registry.set('define', defineCommand);

// ── Registry helpers ───────────────────────────

/** Return all command definitions for registration with Discord. */
export function getAllDefinitions() {
  return Array.from(registry.values()).map(cmd => cmd.definition);
}

/**
 * Dispatch an incoming interaction to the right command handler.
 * Returns the response to send back to Discord (or null if no match).
 */
export async function dispatch(ctx) {
  const commandName = ctx.commandName;
  if (!commandName) return null;

  const entry = registry.get(commandName);
  if (!entry) return null;

  return entry.handler(ctx);
}
