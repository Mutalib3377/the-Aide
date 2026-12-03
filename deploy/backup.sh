#!/usr/bin/env bash
# Nightly database backup (installed as a cron job by setup.sh). Keeps 14 days, which stays inside the
# 30 days the privacy policy promises for deleted data. Copy /var/backups/aide off the server too
# (e.g. with rclone to object storage) so a lost server doesn't mean lost data.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=${BACKUP_DIR:-/var/backups/aide}
mkdir -p "$DIR"
chmod 700 "$DIR"
FILE="$DIR/aide-$(date -u +%Y%m%d-%H%M).sql.gz"
docker compose exec -T db pg_dump -U postgres -d aide --no-owner | gzip > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
find "$DIR" -name 'aide-*.sql.gz' -mtime +14 -delete
echo "backup written: $FILE ($(du -h "$FILE" | cut -f1))"
