#!/usr/bin/env bash
# Prepares a stock Ubuntu or Debian VPS for Jarvis, from the Mac: Docker, the directories with
# their owner and modes, the nightly backup, the firewall. Run it again any time: each step only
# does what is missing. The ssh user needs sudo without a password prompt (or is root with sudo).
#   deploy/bootstrap.sh [--dry-run] <ssh-host>
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

parse_args -- "$@"

require_private "$DEPLOY/.env" "cp deploy/.env.example deploy/.env && chmod 600 deploy/.env"
# Ports 80 and 443 for Caddy only when it runs
public=false
if grep -Eq '^COMPOSE_PROFILES=.*public' "$DEPLOY/.env"; then public=true; fi

remote "$host" "$DEPLOY/remote/bootstrap.sh" "$REMOTE_DIR" "$public"
