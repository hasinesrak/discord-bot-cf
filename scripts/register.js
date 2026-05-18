// ──────────────────────────────────────────────
// Register slash commands with Discord
// ──────────────────────────────────────────────
//
// Usage:
//   node scripts/register.js              — register globally (takes up to 1h to propagate)
//   node scripts/register.js --guild      — register in your dev guild (instant)
//
// Requires these env vars:
//   DISCORD_APP_ID, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID (for --guild)
//

import { registerGlobalCommands, registerGuildCommands } from '../src/discord/api.js';
import { getAllDefinitions } from '../src/core/handler.js';

const commands = getAllDefinitions();

const APP_ID  = process.env.DISCORD_APP_ID;
const TOKEN   = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID;

if (!APP_ID || !TOKEN) {
  console.error('❌ Set DISCORD_APP_ID and DISCORD_BOT_TOKEN environment variables.');
  console.error('   Copy from Discord Developer Portal > App > Bot / General Information');
  process.exit(1);
}

const useGuild = process.argv.includes('--guild');

async function main() {
  console.log(`📝 Registering ${commands.length} command(s)...`);

  if (useGuild) {
    if (!GUILD_ID) {
      console.error('❌ --guild requires DISCORD_GUILD_ID to be set.');
      process.exit(1);
    }
    const result = await registerGuildCommands(APP_ID, GUILD_ID, TOKEN, commands);
    console.log(`✅ Registered ${result.length} guild commands (instant):`);
    for (const cmd of result) {
      console.log(`   /${cmd.name} — ${cmd.description}`);
    }
  } else {
    const result = await registerGlobalCommands(APP_ID, TOKEN, commands);
    console.log(`✅ Registered ${result.length} global commands (propagates up to 1h):`);
    for (const cmd of result) {
      console.log(`   /${cmd.name} — ${cmd.description}`);
    }
  }
}

main().catch(err => {
  console.error('❌ Registration failed:', err);
  process.exit(1);
});
