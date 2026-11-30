#!/bin/sh
# Local Orbit installer: downloads, builds, connects your AI apps, and starts the servers at login (macOS).
# Usage: curl -fsSL https://raw.githubusercontent.com/Akshat-Gurnani/local-orbit/main/install.sh | sh
set -e

REPO="${LOCAL_ORBIT_REPO:-https://github.com/Akshat-Gurnani/local-orbit.git}"
DIR="${LOCAL_ORBIT_DIR:-$HOME/local-orbit}"

fail() { printf '\n✗ %s\n' "$1" >&2; exit 1; }

command -v git >/dev/null 2>&1 || fail "git is required. On macOS, run: xcode-select --install"
command -v node >/dev/null 2>&1 || fail "Node.js 22 or later is required. Install it from https://nodejs.org"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || fail "Node.js 22 or later is required (you have $(node -v)). Update it from https://nodejs.org"

echo "→ Installing Local Orbit into $DIR"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only --quiet
else
  git clone --depth 1 --quiet "$REPO" "$DIR"
fi
cd "$DIR"

echo "→ Installing dependencies (this takes a minute)"
npm ci --no-audit --no-fund --loglevel=error

echo "→ Building"
npm run build --silent >/dev/null

echo "→ Connecting your AI apps (each changed config file is backed up first)"
node dist/cli.js init

if [ "$(uname)" = "Darwin" ] && [ -z "$LOCAL_ORBIT_NO_SERVICE" ]; then
  echo "→ Starting Local Orbit at login"
  node dist/cli.js service install
  sleep 3
fi

echo "→ Checking the install"
node dist/cli.js doctor || true

printf '\nDone. Restart your AI apps, then open http://localhost:3100\n'
printf 'Keep %s where it is: your apps run Local Orbit from that folder.\n' "$DIR"
