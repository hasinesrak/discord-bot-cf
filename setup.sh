#!/usr/bin/env bash
# ──────────────────────────────────────────────
# setup.sh — One-command Discord Bot CF setup
# ──────────────────────────────────────────────
set -euo pipefail

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

info()  { echo -e "${CYAN}ℹ${NC} $1"; }
ok()    { echo -e "${GREEN}✓${NC} $1"; }
warn()  { echo -e "${YELLOW}⚠${NC} $1"; }
err()   { echo -e "${RED}✗${NC} $1"; }

cd "$(dirname "$0")"

info "Discord Bot CF — Setup"
echo ""

# ── 1. Check Node.js ─────────────────────────
info "Checking Node.js..."
if ! command -v node &>/dev/null; then
  err "Node.js is required. Install from https://nodejs.org/"
  exit 1
fi
NODE_VER=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VER" -lt 18 ]; then
  err "Node.js 18+ required (found: $(node -v))"
  exit 1
fi
ok "Node.js $(node -v)"

# ── 2. Install dependencies ──────────────────
info "Installing npm dependencies..."
npm install --silent 2>&1 | tail -1
ok "Dependencies installed"

# ── 3. Check Wrangler ────────────────────────
info "Checking Wrangler..."
if ! command -v npx wrangler &>/dev/null; then
  warn "Wrangler not found. Installing..."
  npm install -g wrangler
fi
ok "Wrangler $(npx wrangler --version 2>&1 | head -1)"

# ── 4. Check credentials ─────────────────────
echo ""
info "Checking credentials..."

MISSING=""
check_secret() {
  local var=$1
  local label=$2
  local url=$3
  local val
  val=$(echo "$var" | sed 's/^/D/')  # placeholder - actually check env
  # We check via wrangler secret list output
}

has_discord_app_id=$(npx wrangler secret list 2>/dev/null | grep -c "DISCORD_APP_ID" 2>/dev/null || true)
has_discord_pubkey=$(npx wrangler secret list 2>/dev/null | grep -c "DISCORD_PUBLIC_KEY" 2>/dev/null || true)
has_discord_token=$(npx wrangler secret list 2>/dev/null | grep -c "DISCORD_BOT_TOKEN" 2>/dev/null || true)
has_tinyfish_key=$(npx wrangler secret list 2>/dev/null | grep -c "TINYFISH_API_KEY" 2>/dev/null || true)

if [ "$has_discord_app_id" -eq 0 ]; then MISSING="$MISSING DISCORD_APP_ID"; fi
if [ "$has_discord_pubkey" -eq 0 ]; then MISSING="$MISSING DISCORD_PUBLIC_KEY"; fi
if [ "$has_discord_token" -eq 0 ]; then MISSING="$MISSING DISCORD_BOT_TOKEN"; fi
if [ "$has_tinyfish_key" -eq 0 ]; then MISSING="$MISSING TINYFISH_API_KEY"; fi

if [ -n "$MISSING" ]; then
  echo ""
  warn "Missing secrets:$MISSING"
  echo ""
  info "You need to set these before deploying:"
  echo ""
  echo "  ${CYAN}DISCORD_APP_ID${NC}      — Discord Developer Portal > General > Application ID"
  echo "  ${CYAN}DISCORD_PUBLIC_KEY${NC}   — Discord Developer Portal > General > Public Key"
  echo "  ${CYAN}DISCORD_BOT_TOKEN${NC}    — Discord Developer Portal > Bot > Token"
  echo "  ${CYAN}TINYFISH_API_KEY${NC}     — https://agent.tinyfish.ai/api-keys"
  echo ""
  echo "  Set each with:  npx wrangler secret put <NAME>"
  echo ""
  echo "  Or set them all at once:"
  echo "  ${YELLOW}npx wrangler secret put DISCORD_APP_ID${NC}"
  echo "  ${YELLOW}npx wrangler secret put DISCORD_PUBLIC_KEY${NC}"
  echo "  ${YELLOW}npx wrangler secret put DISCORD_BOT_TOKEN${NC}"
  echo "  ${YELLOW}npx wrangler secret put TINYFISH_API_KEY${NC}"
  echo ""
  warn "After setting secrets, run this script again to deploy."
  exit 0
fi
ok "All secrets configured"

# ── 5. Check Discord Gateway setup ───────────
echo ""
info "Checking Durable Objects setup..."
if grep -q "DISCORD_GATEWAY_DO" wrangler.toml 2>/dev/null; then
  warn "Durable Objects enabled — requires Workers Paid plan for .search prefix support"
  warn "Remove [[durable_objects.bindings]] and [[migrations]] from wrangler.toml if on free plan"
else
  info "Durable Objects not configured — .search prefix disabled, /search slash only"
fi

# ── 6. Build check ───────────────────────────
echo ""
info "Running build check..."
if npx wrangler deploy --dry-run 2>&1 | grep -q "ERROR"; then
  err "Build failed. Check your code."
  npx wrangler deploy --dry-run 2>&1
  exit 1
fi
ok "Build passes"

# ── 7. Register slash commands ───────────────
echo ""
if [ -n "${DISCORD_APP_ID:-}" ] && [ -n "${DISCORD_BOT_TOKEN:-}" ]; then
  info "Registering slash commands..."
  node scripts/register.js 2>&1 | tail -5
  ok "Commands registered"
else
  warn "DISCORD_APP_ID or DISCORD_BOT_TOKEN not in environment"
  warn "Run: DISCORD_APP_ID=xxx DISCORD_BOT_TOKEN=yyy node scripts/register.js"
fi

# ── 8. Deploy ────────────────────────────────
echo ""
info "Deploying to Cloudflare Workers..."
npx wrangler deploy 2>&1 | tail -5

WORKER_URL=$(npx wrangler deploy --dry-run 2>&1 | grep -oP 'https://\S+' | head -1 || echo "https://discord-bot-cf.<your-subdomain>.workers.dev")

echo ""
ok "${GREEN}Deployment complete!${NC}"
echo ""
info "Next steps:"
echo ""
echo "  1. ${CYAN}Discord Developer Portal${NC} → App → General Information"
echo "     Set Interactions Endpoint URL to:  ${YELLOW}${WORKER_URL:-https://your-worker.workers.dev}${NC}"
echo ""
echo "  2. ${CYAN}Discord Developer Portal${NC} → App → Bot"
echo "     Enable Message Content Intent (for .search prefix)"
echo ""
echo "  3. ${CYAN}Invite bot${NC} via OAuth2 URL Generator:"
echo "     Scopes: bot, applications.commands"
echo "     Permissions: Send Messages, Embed Links, Read Message History"
echo ""
echo "  4. ${CYAN}Test it:${NC}"
echo "     Visit:  ${WORKER_URL:-your-worker-url}/?q=test"
echo "     In Discord:  /search cats   or   .search cats"
echo ""
info "Add new commands by creating files in src/commands/ and registering in src/core/handler.js"
