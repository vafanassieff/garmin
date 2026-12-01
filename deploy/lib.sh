# shellcheck shell=bash
# Sourced by the scripts run on the Mac (bootstrap.sh, push-data.sh, deploy.sh). macOS's bash is
# 3.2: no ${x,,}, no mapfile, and an empty array is unbound under set -u.
set -euo pipefail
# Every file made here (the database snapshots) is the user's alone
umask 077

# deploy/, wherever the script is run from (these globals are the sourcing scripts')
# shellcheck disable=SC2034
DEPLOY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# The Mac's Jarvis: data/, .tokens/, withings.env (a test points it at a temp copy)
# shellcheck disable=SC2034
ROOT=${JARVIS_ROOT:-$(dirname "$DEPLOY")}
# Jarvis on the VPS
# shellcheck disable=SC2034
REMOTE_DIR=/opt/jarvis

die() {
	printf '%s: %s\n' "$(basename "$0")" "$*" >&2
	exit 1
}

# parse_args <allowed --flags...> -- "$@": sets host and dry_run, and for each allowed --name
# given sets `name=true` (the script sets it false first). An unknown flag, no host or two hosts
# stop the script: a typo never runs for real.
parse_args() {
	local allowed=() flag
	while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
		allowed+=("$1")
		shift
	done
	[ "$#" -gt 0 ] || die "parse_args: no --"
	shift
	host='' dry_run=false
	while [ "$#" -gt 0 ]; do
		case $1 in
			--dry-run) dry_run=true ;;
			--*)
				for flag in ${allowed[@]+"${allowed[@]}"}; do
					if [ "$1" = "$flag" ]; then
						eval "${flag#--}=true"
						shift
						continue 2
					fi
				done
				die "unknown option $1 (allowed: --dry-run ${allowed[*]+"${allowed[*]}"})"
				;;
			*)
				[ -z "$host" ] || die "one ssh host only (got $host and $1)"
				host=$1
				;;
		esac
		shift
	done
	[ -n "$host" ] || die "usage: $(basename "$0") [--dry-run ${allowed[*]+"${allowed[*]}"}] <ssh-host>"
}

# A command whose output nobody reads: printed under --dry-run, else run
run() {
	if $dry_run; then
		printf '+'
		printf ' %q' "$@"
		printf '\n'
	else
		"$@"
	fi
}

# A guard: printed under --dry-run (and taken as passed), else run for its status
check() {
	local what=$1
	shift
	if $dry_run; then
		printf '+'
		printf ' %q' "$@"
		printf '   # check: %s\n' "$what"
	else
		"$@"
	fi
}

# remote <host> <script> [args...]: the script run as root on the host, sent over ssh. The remote
# shell reads all of it first and runs it as `bash -c`: run from stdin (`bash -s`), any command in
# it that reads stdin (docker compose exec, apt) would swallow the rest of the script.
remote() {
	local to=$1 script=$2 command
	shift 2
	# shellcheck disable=SC2016
	command='sudo bash -c "$(cat)" remote'$(printf ' %q' "$@")
	if $dry_run; then
		printf "+ ssh %q '%s' < %q\n" "$to" "$command" "$script"
	else
		# shellcheck disable=SC2029 # the arguments are quoted here on purpose, for the remote shell
		ssh "$to" "$command" <"$script"
	fi
}

# The file is readable by its owner only (macOS stat)
private() {
	[ "$(stat -f %Lp "$1")" = 600 ]
}

# require_private <file> <how to make it>
require_private() {
	[ -f "$1" ] || die "$1 missing: $2"
	private "$1" || die "$1 is not 0600: chmod 600 $1"
}
