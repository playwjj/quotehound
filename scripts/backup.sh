#!/usr/bin/env bash
# Backs up the database and /data (images, payment slips) of the docker compose
# installation, then deletes backups older than KEEP_DAYS.
#   scripts/backup.sh [folder]        default folder: ./backups
# Nightly at 3:00 (crontab -e):
#   0 3 * * * cd /opt/quotehound && scripts/backup.sh /backup/quotehound >> /var/log/quotehound-backup.log 2>&1
set -euo pipefail
umask 077 # customer data and password hashes: readable by the owner only

target=${1:-backups}
keep=${KEEP_DAYS:-14}
[[ $keep =~ ^[0-9]+$ ]] || { echo "KEEP_DAYS must be a number" >&2; exit 1; }
mkdir -p "$target"
target=$(cd "$target" && pwd)
cd "$(dirname "$0")/.."

name="$target/quotehound-$(date +%Y%m%d-%H%M%S)"
trap 'rm -f "$name.sql.gz.part" "$name.data.tar.gz.part"' EXIT

docker compose exec -T mariadb sh -c 'mariadb-dump --single-transaction -uroot -p"$MARIADB_ROOT_PASSWORD" quotehound' | gzip > "$name.sql.gz.part"
# mariadb-dump writes this line last, so a dump without it is incomplete.
gzip -dc "$name.sql.gz.part" | tail -n 5 | grep -q '^-- Dump completed' || { echo "The database dump is incomplete" >&2; exit 1; }
docker compose exec -T quotehound tar -C /data -cf - . | gzip > "$name.data.tar.gz.part"
tar -tzf "$name.data.tar.gz.part" > /dev/null

# Both parts are good: only now do they count as a backup, and only now may old ones go.
mv "$name.data.tar.gz.part" "$name.data.tar.gz"
mv "$name.sql.gz.part" "$name.sql.gz"
find "$target" -maxdepth 1 -type f \( -name 'quotehound-*.sql.gz' -o -name 'quotehound-*.data.tar.gz' \) -mtime +"$keep" -delete
echo "$(date '+%F %T') $name.sql.gz ($(du -h "$name.sql.gz" | cut -f1)), $name.data.tar.gz ($(du -h "$name.data.tar.gz" | cut -f1))"
