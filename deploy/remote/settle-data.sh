#!/usr/bin/env bash
# On the VPS, as root, after push-data.sh's transfers: each database snapshot replaces its target,
# then data/ and session/ get the app's owner (uid 1000) and owner-only modes.
#   settle-data.sh <dir> [--final]
# --final marks the cut-over: from now on the VPS owns data/, and push-data.sh refuses to run.
set -euo pipefail

dir=$1
cd "$dir"

for db in data/garmin.db session/auth.db; do
	incoming="$(dirname "$db")/.incoming-$(basename "$db")"
	if [ -f "$incoming" ]; then
		# A WAL left beside it would be replayed into the new file: another database's pages
		rm -f "$db-wal" "$db-shm"
		mv "$incoming" "$db"
	fi
done

chown -R 1000:1000 data session
chmod -R u=rwX,go= data session
if [ -f withings.env ]; then
	chown root:root withings.env
	chmod 600 withings.env
fi

if [ "${2:-}" = --final ]; then
	date -u +%FT%TZ >.cut-over
fi
