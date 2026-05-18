// ──────────────────────────────────────────────
// Command registry — plugin-style, extensible
// Supports categories, cooldowns, permissions
// ──────────────────────────────────────────────

import { searchCommand } from '../commands/search.js';
import { pingCommand } from '../commands/ping.js';
import { defineCommand } from '../commands/define.js';
import { helpCommand } from '../commands/help.js';
import { newsCommand } from '../commands/news.js';
import { summarizeCommand } from '../commands/summarize.js';
import { translateCommand } from '../commands/translate.js';

// ── Cooldown tracker ─────────────────────────
const cooldowns = new Map();

/**
 * @typedef {Object} CommandEntry
 * @property {object}   definition     — Slash command definition
 * @property {Function} handler        — (ctx) => Promise<Response>
 * @property {string}   category       — Group name for /help
 * @property {number}   cooldown       — Seconds between uses per user (0 = no limit)
 * @property {string[]} permissions    — Required Discord permissions
 * @property {string}   usage          — Example usage string
 */

const registry = new Map();

// ── Register built-in commands ─────────────────
registry.set('search', {
  ...searchCommand,
  category: '🔍 Search',
  cooldown: 5,
  permissions: [],
  usage: '/search <query> [location:US] [language:en]',
});

registry.set('define', {
  ...defineCommand,
  category: '📖 Reference',
  cooldown: 3,
  permissions: [],
  usage: '/define <term>',
});

registry.set('ping', {
  ...pingCommand,
  category: '🛠️ Utility',
  cooldown: 0,
  permissions: [],
  usage: '/ping',
});

registry.set('help', {
  ...helpCommand,
  category: '🛠️ Utility',
  cooldown: 0,
  permissions: [],
  usage: '/help [command]',
});

registry.set('news', {
  ...newsCommand,
  category: '🔍 Search',
  cooldown: 10,
  permissions: [],
  usage: '/news <topic>',
});

registry.set('summarize', {
  ...summarizeCommand,
  category: '📖 Reference',
  cooldown: 8,
  permissions: [],
  usage: '/summarize <url>',
});

registry.set('translate', {
  ...translateCommand,
  category: '📖 Reference',
  cooldown: 5,
  permissions: [],
  usage: '/translate <text> [language:French]',
});

// ── Registry helpers ──────────────────────────

/** Return all command definitions for registration with Discord. */
export function getAllDefinitions() {
  return Array.from(registry.values()).map(cmd => cmd.definition);
}

/** Return all commands grouped by category. */
export function getByCategory() {
  const groups = {};
  for (const [name, cmd] of registry) {
    const cat = cmd.category || '📦 Other';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push({ name, ...cmd });
  }
  return groups;
}

/** Get a single command entry by name. */
export function getCommand(name) {
  return registry.get(name);
}

/** Get all command names. */
export function getCommandNames() {
  return Array.from(registry.keys());
}

/**
 * Check if a user is on cooldown for a command.
 * @returns {{ onCooldown: boolean, remaining: number }}
 */
export function checkCooldown(commandName, userId) {
  const cmd = registry.get(commandName);
  if (!cmd || cmd.cooldown <= 0) return { onCooldown: false, remaining: 0 };

  const key = `${commandName}:${userId}`;
  const now = Date.now();
  const entry = cooldowns.get(key);

  if (entry) {
    const elapsed = (now - entry) / 1000;
    if (elapsed < cmd.cooldown) {
      return { onCooldown: true, remaining: Math.ceil(cmd.cooldown - elapsed) };
    }
  }

  cooldowns.set(key, now);
  // Clean up old entries every 100 sets
  if (cooldowns.size > 1000) {
    const cutoff = now - 60000;
    for (const [k, v] of cooldowns) {
      if (v < cutoff) cooldowns.delete(k);
    }
  }

  return { onCooldown: false, remaining: 0 };
}

/**
 * Dispatch an incoming interaction to the right command handler.
 * Returns the response (or null if no match).
 */
export async function dispatch(ctx) {
  const commandName = ctx.commandName;
  if (!commandName) return null;

  const entry = registry.get(commandName);
  if (!entry) return null;

  // Check cooldown
  const userId = ctx.user?.id;
  if (userId) {
    const cd = checkCooldown(commandName, userId);
    if (cd.onCooldown) {
      return new Response(JSON.stringify({
        type: 4,
        data: {
          embeds: [{
            color: 0xF59E0B,
            description: `⏳ Please wait ${cd.remaining}s before using \`/${commandName}\` again.`,
          }],
          flags: 1 << 6, // ephemeral
        },
      }), { headers: { 'Content-Type': 'application/json' } });
    }
  }

  return entry.handler(ctx);
}

/** Get a summary of all commands for the help command. */
export function getHelpData() {
  const groups = getByCategory();
  const result = [];
  for (const [cat, cmds] of Object.entries(groups)) {
    result.push({
      category: cat,
      commands: cmds.map(c => ({
        name: c.definition?.name || 'unknown',
        description: c.definition?.description || '',
        usage: c.usage || '',
        cooldown: c.cooldown || 0,
      })),
    });
  }
  return result;
}
