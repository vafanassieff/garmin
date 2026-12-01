#!/usr/bin/env bash
# On the VPS, as root (fed by deploy/deploy.sh): backs up, pulls or builds, starts, waits until the
# app is healthy, shows its revision; back on the previous image when the new one isn't healthy.
#   deploy.sh <dir> [--build]
set -euo pipefail

dir=$1
build=false
if [ "${2:-}" = --build ]; then build=true; fi
cd "$dir"
# The fork's public checkout, for --build
REPO=https://github.com/azurwastaken/garmin.git
BRANCH=jarvis

die() {
	printf 'deploy: %s\n' "$*" >&2
	exit 1
}

# The app's container, running or not (empty before the first deploy)
app_container() {
	docker compose ps -a -q app
}

app_running() {
	[ -n "$(docker compose ps -q --status running app)" ]
}

# Up to 3 minutes for the healthcheck: the migrations run at boot
wait_healthy() {
	local container status i
	container=$(app_container)
	[ -n "$container" ] || return 1
	for i in $(seq 90); do
		status=$(docker inspect --format '{{.State.Health.Status}}' "$container")
		case $status in
			healthy) return 0 ;;
			unhealthy) break ;;
		esac
		[ "$i" -lt 90 ] && sleep 2
	done
	printf 'deploy: the app is %s; its last lines:\n' "$status" >&2
	docker compose logs --tail 30 app >&2
	return 1
}

show_revision() {
	docker inspect --format 'running {{index .Config.Labels "org.opencontainers.image.revision"}} ({{.Image}})' \
		"$(app_container)"
}

chmod 755 backup.sh
chmod 600 .env
# Without a password the app offers /setup to whoever comes first
[ -s session/password ] || die "no session/password: run deploy/push-data.sh first"

previous=''
container=$(app_container)
if [ -n "$container" ]; then previous=$(docker inspect --format '{{.Image}}' "$container"); fi
# The migrations run at boot: this backup is the way back across a schema change
if app_running; then "$dir/backup.sh" "$dir"; fi

if $build; then
	if [ ! -d src/.git ]; then git clone --branch "$BRANCH" "$REPO" src; fi
	git -C src pull --ff-only
	GIT_REVISION=$(git -C src rev-parse HEAD)
	export GIT_REVISION
	start=(up -d --build)
else
	docker compose pull
	start=(up -d --no-build)
fi

if docker compose "${start[@]}" && wait_healthy; then
	show_revision
	exit 0
fi

if [ -n "$previous" ]; then
	printf 'deploy: rolling back to %s\n' "$previous" >&2
	docker tag "$previous" jarvis-app:rollback
	if IMAGE=jarvis-app:rollback docker compose up -d --no-build app && wait_healthy; then
		show_revision
		printf 'deploy: rolled back; the new image is not running\n' >&2
	fi
fi
exit 1
