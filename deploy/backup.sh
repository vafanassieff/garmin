#!/usr/bin/env bash
# Jarvis's backup, on the VPS (root's cron at 03:30, and deploy.sh before each deploy): a consistent
# snapshot of each SQLite database, taken by the running app's container, with data/ (without the
# map tiles and the exercises' animations, downloaded again when needed), session/, .env and
# withings.env, in
# backups/jarvis-<date>.tar.gz (0600). Keeps KEEP_DAYS days (14).
#   backup.sh [--dry-run] [dir]
# Restore: see README.md here.
set -euo pipefail

dry_run=false
if [ "${1:-}" = --dry-run ]; then
	dry_run=true
	shift
fi
dir=${1:-/opt/jarvis}
keep=${KEEP_DAYS:-14}
umask 077
cd "$dir"

run() {
	if $dry_run; then
		printf '+'
		printf ' %q' "$@"
		printf '\n'
	else
		"$@"
	fi
}

# node:sqlite's backup of argv[1] into argv[2], made one self-contained file (the copy keeps the
# source's WAL mode, which needs a -shm beside it), then checked; as the app's user (uid 1000), so
# no file beside the live database (its -shm) ever ends up root's
# shellcheck disable=SC2016
SNAPSHOT_JS='
process.umask(0o077)
const { DatabaseSync, backup } = require("node:sqlite")
const [, from, to] = process.argv
const source = new DatabaseSync(from, { readOnly: true })
backup(source, to).then(() => {
  source.close()
  const copy = new DatabaseSync(to)
  copy.exec("PRAGMA journal_mode = DELETE")
  const check = copy.prepare("PRAGMA integrity_check").get().integrity_check
  const tables = copy.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n
  copy.close()
  if (check !== "ok" || tables === 0) throw new Error(`${to}: ${check}, ${tables} table(s)`)
})
'

# snapshot <path in the container> <file here>
snapshot() {
	local inside="/tmp/jarvis-backup.$$.db" status=0
	# </dev/null: exec forwards stdin, which may be the rest of a script being read (deploy.sh's)
	{ run docker compose exec -T app node -e "$SNAPSHOT_JS" "$1" "$inside" </dev/null &&
		run docker compose cp "app:$inside" "$2"; } || status=$?
	run docker compose exec -T app rm -f "$inside" "$inside-wal" "$inside-shm" </dev/null
	return "$status"
}

stamp=$(date +%F-%H%M%S)
if $dry_run; then
	tmp="$dir/backups/.tmp.DRYRUN"
else
	mkdir -p backups
	tmp=$(mktemp -d "$dir/backups/.tmp.XXXXXX")
	trap 'rm -rf "$tmp"' EXIT
fi

run mkdir -p "$tmp/data" "$tmp/session"
snapshot /data/garmin.db "$tmp/data/garmin.db"
snapshot /session/auth.db "$tmp/session/auth.db"

extras=()
if [ -f withings.env ]; then extras+=(withings.env); fi
# The live databases come from their snapshots, appended at the same paths
run tar -cf "$tmp/backup.tar" \
	--exclude data/terrain --exclude data/ortho --exclude data/demos \
	--exclude 'data/garmin.db*' --exclude 'session/auth.db*' \
	data session .env ${extras[@]+"${extras[@]}"}
run tar -rf "$tmp/backup.tar" -C "$tmp" data/garmin.db session/auth.db
run gzip "$tmp/backup.tar"
run mv "$tmp/backup.tar.gz" "backups/jarvis-$stamp.tar.gz"
run find backups -maxdepth 1 -name 'jarvis-*.tar.gz' -mtime +"$keep" -delete
