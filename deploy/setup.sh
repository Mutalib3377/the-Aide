#!/usr/bin/env bash
# One-time setup of Lunga on a fresh Ubuntu 22.04/24.04 server. Run from the repo folder:
#   sudo bash deploy/setup.sh
# It installs Docker and a firewall, asks for your settings, generates the secrets, starts Lunga with
# HTTPS and schedules nightly backups. Safe to run again: an existing .env is kept (delete it to start over).
# Every question can also be answered with an environment variable of the same name (for scripted installs).
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Please run with sudo: sudo bash deploy/setup.sh"; exit 1; }

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ask() { # ask VAR "Question" [default] [secret]
  local var=$1 q=$2 def=${3:-} secret=${4:-} val=${!1:-}
  if [ -z "$val" ]; then
    if [ -n "$secret" ]; then read -r -s -p "$q: " val; echo; else read -r -p "$q${def:+ [$def]}: " val; fi
    val=${val:-$def}
  fi
  printf -v "$var" '%s' "$val"
}

say "1/5  Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
else
  echo "Docker already installed."
fi

say "2/5  Firewall (allow SSH, HTTP, HTTPS only)"
if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null && ufw allow 80/tcp >/dev/null && ufw allow 443 >/dev/null && ufw --force enable >/dev/null && echo "Firewall on."
else
  echo "ufw not found; make sure only ports 22, 80 and 443 are open in your provider's firewall."
fi

# Small servers (4 GB or less) can run out of memory during the first build: add 2 GB of swap once.
if [ "$(swapon --noheadings | wc -l)" = 0 ] && [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 6000000 ]; then
  if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo "Added 2 GB of swap."
  else
    echo "Couldn't add swap; carrying on."
  fi
fi

say "3/5  Settings"
if [ -f .env ]; then
  echo "Keeping the existing .env (delete it and run again to start over)."
else
  ask DOMAIN "Domain for Lunga (e.g. aide.example.com, already pointing at this server)"
  ask CONTACT_EMAIL "Contact email shown on the privacy policy"
  ask LEGAL_NAME "Company or person running this service (shown on the privacy policy)"
  ask GOOGLE_CLIENT_ID "Google OAuth client ID"
  ask GOOGLE_CLIENT_SECRET "Google OAuth client secret" "" secret
  ask AI_PROVIDER "AI service: claude, gemini, groq, xai, deepseek or openrouter (see docs/ai-providers.md)" "claude"
  if [ "$AI_PROVIDER" = claude ]; then
    ask ANTHROPIC_API_KEY "Claude API key (leave empty to add later)" "" secret
    AI_API_KEY=; AI_MODEL=; AI_MODEL_FAST=
  else
    ANTHROPIC_API_KEY=
    ask AI_API_KEY "$AI_PROVIDER API key (leave empty to add later)" "" secret
    ask AI_MODEL "Model name for drafting and chat (see docs/ai-providers.md)"
    ask AI_MODEL_FAST "Cheaper model for sorting email (optional, leave empty to use the same)"
  fi
  ask RECALL_API_KEY "Recall.ai API key for the note-taker (leave empty to add later)" "" secret
  ask RECALL_REGION "Recall.ai region (us-east-1, us-west-2, eu-central-1, ap-northeast-1)" "us-east-1"
  ask ALERT_WEBHOOK_URL "Slack/Discord webhook for error alerts (optional)"
  gen() { openssl rand -base64 "$1" | tr -d '\n/+=' ; }
  umask 077
  cat > .env <<ENV
DOMAIN=$DOMAIN
APP_URL=https://$DOMAIN
CONTACT_EMAIL=$CONTACT_EMAIL
LEGAL_NAME=$LEGAL_NAME
GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=$GOOGLE_CLIENT_SECRET
AI_PROVIDER=$AI_PROVIDER
ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY
AI_API_KEY=$AI_API_KEY
AI_MODEL=$AI_MODEL
AI_MODEL_FAST=$AI_MODEL_FAST
RECALL_API_KEY=$RECALL_API_KEY
RECALL_REGION=$RECALL_REGION
ALERT_WEBHOOK_URL=$ALERT_WEBHOOK_URL
POSTGRES_PASSWORD=$(gen 24)
AIDE_APP_PASSWORD=$(gen 24)
SESSION_SECRET=$(gen 48)
TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32)
ENV
  # Empty optional values must be removed, not left blank (the app treats blank as "set").
  sed -i -E '/^(ANTHROPIC_API_KEY|AI_API_KEY|AI_MODEL|AI_MODEL_FAST|RECALL_API_KEY|ALERT_WEBHOOK_URL|CONTACT_EMAIL|LEGAL_NAME)=$/d' .env
  echo "Wrote .env (readable by root only)."
  echo "IMPORTANT: copy TOKEN_ENCRYPTION_KEY from .env to your password manager. Without it, everyone must reconnect Google after a restore."
fi

say "4/5  Building and starting Lunga (first build takes a few minutes)"
docker compose --profile https up -d --build

say "5/5  Nightly backups"
CRON="17 3 * * * root $(pwd)/deploy/backup.sh >> /var/log/aide-backup.log 2>&1"
echo "$CRON" > /etc/cron.d/aide-backup
chmod 644 /etc/cron.d/aide-backup
echo "Backups run at 03:17 every night into /var/backups/aide (14 days kept)."

DOMAIN_NOW=$(grep '^DOMAIN=' .env | cut -d= -f2)
say "Waiting for Lunga to answer on https://$DOMAIN_NOW ..."
for i in $(seq 1 30); do
  if curl -fsS "https://$DOMAIN_NOW/api/health" >/dev/null 2>&1; then
    say "Lunga is up: https://$DOMAIN_NOW"
    echo "Next: add https://$DOMAIN_NOW/api/auth/google/callback as a redirect URI in Google Cloud, then sign in."
    exit 0
  fi
  sleep 5
done
echo "Lunga started, but https://$DOMAIN_NOW isn't answering yet. Usually the domain doesn't point at this server yet"
echo "(check with: dig +short $DOMAIN_NOW), or ports 80/443 are blocked. Logs: docker compose logs caddy web"
