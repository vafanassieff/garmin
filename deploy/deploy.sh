#!/usr/bin/env bash
# Deploys Jarvis on the VPS, from the Mac: sends compose.yaml, the Caddyfile, backup.sh and .env,
# then pulls CI's image (or, with --build, builds it from a checkout of the fork on the VPS),
# starts it, waits until it is healthy and shows its revision; rolls back to the previous image
# when it doesn't get healthy.
#   deploy/deploy.sh [--dry-run] [--build] <ssh-host>
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

build=false
parse_args --build -- "$@"

require_private "$DEPLOY/.env" "cp deploy/.env.example deploy/.env && chmod 600 deploy/.env"

# -p: .env stays 0600, backup.sh executable
run rsync -rlptz --rsync-path='sudo rsync' \
	"$DEPLOY/compose.yaml" "$DEPLOY/Caddyfile" "$DEPLOY/backup.sh" "$DEPLOY/.env" "$host:$REMOTE_DIR/"

args=("$REMOTE_DIR")
if $build; then args+=(--build); fi
remote "$host" "$DEPLOY/remote/deploy.sh" "${args[@]}"
