#!/usr/bin/env bash
# The Mac's Jarvis to the VPS, over ssh only: data/ (incremental), a consistent snapshot of each
# SQLite database, the app's password and, with --final, the live Garmin and Withings tokens.
#   deploy/push-data.sh [--dry-run] [--final] <ssh-host>
# Without --final it can run while the Mac's server runs (the big tiles go first, the last pass is
# quick). --final is the cut-over: the Mac's server must be stopped and disabled, since the tokens
# rotate at each refresh and two instances would log each other out. After it the VPS owns data/
# and this script refuses to run again.
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

final=false
parse_args --final -- "$@"

LABEL=com.garmin.jarvis

# Nothing serves Jarvis on the Mac, and launchd won't start it again at the next login
mac_stopped() {
	local status=0
	if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then return 1; fi
	launchctl print-disabled "gui/$(id -u)" | grep -Eq "\"${LABEL//./\\.}\" => (disabled|true)" || return 1
	curl -s -m 3 -o /dev/null http://localhost:3100/healthz || status=$?
	# 7 = couldn't connect: only a refused connection proves nothing listens; a timeout or an HTTP
	# error may be a live server
	[ "$status" -eq 7 ]
}

# The VPS's app isn't running (or restarting): rsync --delete under a live writer destroys its files.
# Asked of docker itself, so it works before deploy.sh has sent compose.yaml.
vps_app_stopped() {
	local out
	out=$(ssh "$host" sudo docker ps -q \
		--filter label=com.docker.compose.project=jarvis \
		--filter label=com.docker.compose.service=app \
		--filter status=running --filter status=restarting --filter status=paused) ||
		die "cannot ask the VPS's docker"
	[ -z "$out" ]
}

# The cut-over hasn't happened: the Mac's data is still the reference
vps_not_cut_over() {
	local status=0
	ssh "$host" test -e "$REMOTE_DIR/.cut-over" || status=$?
	case $status in
		0) return 1 ;;
		1) return 0 ;;
		*) die "cannot ask the VPS (ssh exit $status)" ;;
	esac
}

# A consistent copy of a live SQLite database (WAL included), made one self-contained file (the copy
# keeps the WAL mode, which needs a -shm beside it), checked: never half a file
snapshot() {
	sqlite3 -readonly "$1" ".backup '$2'" &&
		[ "$(sqlite3 "$2" 'PRAGMA journal_mode = DELETE')" = delete ] &&
		[ "$(sqlite3 -readonly "$2" 'PRAGMA integrity_check')" = ok ] &&
		[ "$(sqlite3 -readonly "$2" 'SELECT count(*) FROM sqlite_schema')" -gt 0 ]
}

# The session files to send (auth.db goes as its snapshot), into the array `session`
session_files() {
	local name
	[ -f "$ROOT/.tokens/password" ] || die "no .tokens/password to push"
	session=("$ROOT/.tokens/password")
	if [ -f "$ROOT/.tokens/logged-out" ]; then session+=("$ROOT/.tokens/logged-out"); fi
	if $final; then
		for name in garmin.json withings.json; do
			if [ -f "$ROOT/.tokens/$name" ]; then session+=("$ROOT/.tokens/$name"); fi
		done
	fi
}

if $final; then
	check "the Mac's server is stopped and disabled" mac_stopped ||
		die "the Mac still runs Jarvis: launchctl bootout gui/$(id -u)/$LABEL && launchctl disable gui/$(id -u)/$LABEL"
fi
check "the VPS's app is stopped" vps_app_stopped ||
	die "the VPS's app runs: stop it first (sudo docker compose --project-directory $REMOTE_DIR stop app)"
check "the VPS doesn't own the data yet" vps_not_cut_over ||
	die "the VPS is the writer since the cut-over: copy new files by hand (rsync --ignore-existing)"

session_files
withings=()
if [ -f "$ROOT/withings.env" ]; then withings=("$ROOT/withings.env"); fi
for file in "${session[@]}" ${withings[@]+"${withings[@]}"}; do
	private "$file" || die "$file is not 0600: chmod 600 it first"
done

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
check "garmin.db's snapshot is intact" snapshot "$ROOT/data/garmin.db" "$stage/.incoming-garmin.db" ||
	die "garmin.db's snapshot failed"
check "auth.db's snapshot is intact" snapshot "$ROOT/.tokens/auth.db" "$stage/.incoming-auth.db" ||
	die "auth.db's snapshot failed"

# No -v: rsync names no file, shows no content. No -p/-o/-g for data/: settle-data sets the owner
# and the modes; -p for the secrets, already 0600 here, so they land 0600.
to_vps=(rsync -rltz --rsync-path='sudo rsync')
run "${to_vps[@]}" --delete \
	--exclude /garmin.db --exclude '/garmin.db-*' --exclude /server.log --exclude .DS_Store \
	"$ROOT/data/" "$host:$REMOTE_DIR/data/"
run "${to_vps[@]}" "$stage/.incoming-garmin.db" "$host:$REMOTE_DIR/data/"
run "${to_vps[@]}" -p "${session[@]}" "$stage/.incoming-auth.db" "$host:$REMOTE_DIR/session/"
if [ "${#withings[@]}" -gt 0 ]; then
	run "${to_vps[@]}" -p "${withings[@]}" "$host:$REMOTE_DIR/"
fi

settle=("$REMOTE_DIR")
if $final; then settle+=(--final); fi
remote "$host" "$DEPLOY/remote/settle-data.sh" "${settle[@]}"
