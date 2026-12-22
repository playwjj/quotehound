#!/usr/bin/env bash
# Proves that a backup can be restored: loads it into a throwaway database
# container and checks that every image and payment slip is in the archive.
# The running installation is not touched.
#   scripts/check-backup.sh [folder or .sql.gz file]        default: ./backups, newest
set -euo pipefail

from=${1:-backups}
if [[ -d $from ]]; then
  newest=''
  for f in "$from"/quotehound-*.sql.gz; do [[ -e $f ]] && newest=$f; done # names sort by date
  [[ -n $newest ]] || { echo "No backup in $from" >&2; exit 1; }
  from=$newest
fi
data=${from%.sql.gz}.data.tar.gz
[[ -f $from && -f $data ]] || { echo "Need both $from and $data" >&2; exit 1; }
echo "Checking $from"

box="quotehound-check-$$"
files=$(mktemp)
trap 'rm -f "$files"; docker rm -fv "$box" > /dev/null 2>&1 || true' EXIT
docker run -d --name "$box" -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 -e MARIADB_DATABASE=quotehound "${MARIADB_IMAGE:-mariadb:11}" > /dev/null
for i in $(seq 1 60); do
  docker exec "$box" healthcheck.sh --connect --innodb_initialized > /dev/null 2>&1 && break
  [[ $i -lt 60 ]] || { echo "The test database did not start" >&2; exit 1; }
  sleep 1
done
sql() { docker exec -i "$box" mariadb -uroot -N quotehound "$@"; }
gzip -dc "$from" | sql
echo "Restored: $(sql -e "SELECT CONCAT((SELECT COUNT(*) FROM products), ' products, ', (SELECT COUNT(*) FROM customers), ' customers, ', (SELECT COUNT(*) FROM quote_requests), ' inquiries, ', (SELECT COUNT(*) FROM invoices), ' invoices')")"
[[ $(sql -e "SELECT COUNT(*) FROM admins") -gt 0 ]] || { echo "No administrator in the backup" >&2; exit 1; }

tar -tzf "$data" | sed 's|^\./||' > "$files"
missing=0
while IFS= read -r path; do
  [[ -z $path ]] || grep -qxF "$path" "$files" || { echo "Missing file: $path" >&2; missing=$((missing + 1)); }
done < <(sql -e "SELECT CONCAT('files/', path) FROM media WHERE kind = 'file'
  UNION ALL SELECT CONCAT('media/', m.path, '/w', s.w, '.webp') FROM media m, JSON_TABLE(m.widths, '\$[*]' COLUMNS (w INT PATH '\$')) s WHERE m.kind = 'image'")
[[ $missing -eq 0 ]] || { echo "$missing files are missing from $data" >&2; exit 1; }
# Not an error: with SECRET_KEY set in .env there is no key file.
if [[ $(sql -e "SELECT COUNT(*) FROM admins WHERE totp_secret LIKE 'v1.%'" 2> /dev/null || true) -gt 0 ]] && ! grep -qxF secret.key "$files"; then
  echo "Note: no secret.key in $data. Keep SECRET_KEY from .env with your backups, or accounts with two-step sign-in must be reset after restoring."
fi
echo "OK: the backup can be restored and all files are there"
