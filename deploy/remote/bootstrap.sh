#!/usr/bin/env bash
# On the VPS, as root (fed by deploy/bootstrap.sh): Docker with compose, rsync, cron and ufw, the
# directories, the nightly backup, the firewall. Each step only does what is missing.
#   bootstrap.sh <dir> <public: true|false>
set -euo pipefail

dir=$1
public=$2
export DEBIAN_FRONTEND=noninteractive

die() {
	printf 'bootstrap: %s\n' "$*" >&2
	exit 1
}

# Docker's own packages (the distributions' lag behind compose's features: profiles, optional
# env files), from its apt repository for this release
install_docker() {
	# shellcheck source=/dev/null
	. /etc/os-release
	apt-get install -y ca-certificates curl
	install -d -m 755 /etc/apt/keyrings
	curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
	chmod 644 /etc/apt/keyrings/docker.asc
	printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
		"$(dpkg --print-architecture)" "$ID" "$VERSION_CODENAME" >/etc/apt/sources.list.d/docker.list
	apt-get update
	apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
}

apt-get update
apt-get install -y rsync cron ufw git
if ! docker compose version >/dev/null 2>&1; then
	if command -v docker >/dev/null; then
		die "docker is installed without its compose plugin: install docker-compose-plugin"
	fi
	install_docker
fi

# The app runs as uid 1000 (the image's node user): data/ and session/ are its own, 0700
install -d -m 755 "$dir"
install -d -m 700 -o 1000 -g 1000 "$dir/data" "$dir/session"
install -d -m 700 "$dir/backups"

printf '# Jarvis: SQLite snapshots, data/ without its map tiles, the session (see backup.sh)\n30 3 * * * root %s/backup.sh %s >> %s/backups/backup.log 2>&1\n' \
	"$dir" "$dir" "$dir" >/etc/cron.d/jarvis-backup
chmod 644 /etc/cron.d/jarvis-backup

# SSH on whatever port sshd listens on: a custom port must not lock us out
ports=$(sshd -T | awk '$1 == "port" { print $2 }') || die "sshd -T failed: ufw left as it is"
[ -n "$ports" ] || die "no sshd port found: ufw left as it is"
for port in $ports; do ufw allow "$port/tcp"; done
if [ "$public" = true ]; then
	ufw allow 80/tcp
	ufw allow 443/tcp
	# HTTP/3
	ufw allow 443/udp
fi
ufw --force enable
ufw status verbose
