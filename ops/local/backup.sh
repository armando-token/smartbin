#!/usr/bin/env bash
# Consistent PostgreSQL pg_dump + object store archive + SHA-256 manifest backup.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/local/env.sh
source "$SCRIPT_DIR/env.sh"

for bin in pg_dump psql tar shasum node; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "[backup.sh] ERROR: Required binary '$bin' not found." >&2
    exit 1
  fi
done

"$SCRIPT_DIR/pg.sh" start >/dev/null

mkdir -p "$OBJECT_ROOT"/{staging,originals,sanitized,exports,backups}

STAMP="${BACKUP_STAMP:-$(date -u +"%Y%m%dT%H%M%SZ")}"
BACKUP_DIR="$OBJECT_ROOT/backups/$STAMP"
if [[ -e "$BACKUP_DIR" ]]; then
  STAMP="${STAMP}_$$"
  BACKUP_DIR="$OBJECT_ROOT/backups/$STAMP"
fi
mkdir -p "$BACKUP_DIR"

DUMP_FILE="$BACKUP_DIR/veriwaste.dump"
TAR_FILE="$BACKUP_DIR/objects.tar.gz"
MANIFEST_FILE="$BACKUP_DIR/manifest.json"
MANIFEST_TMP="$BACKUP_DIR/.manifest.json.tmp"
ROW_COUNTS_TMP="$BACKUP_DIR/.row_counts.json"
MANIFEST_COMPLETED=false

cleanup_partial_backup() {
  local rc=$?
  if [[ "$MANIFEST_COMPLETED" != "true" || "$rc" -ne 0 ]]; then
    rm -f "$MANIFEST_TMP" "$ROW_COUNTS_TMP" "$MANIFEST_FILE" 2>/dev/null || true
    # Mark incomplete directory clearly so restore-check never treats it as complete
    rm -f "$DUMP_FILE" "$TAR_FILE" 2>/dev/null || true
    rmdir "$BACKUP_DIR" 2>/dev/null || true
  fi
}
trap cleanup_partial_backup EXIT INT TERM

if [[ -n "${BACKUP_MIN_FREE_KB:-}" ]]; then
  AVAIL_KB="$(df -k "$OBJECT_ROOT" | awk 'NR==2 {print $4}')"
  if [[ -n "$AVAIL_KB" && "$AVAIL_KB" -lt "$BACKUP_MIN_FREE_KB" ]]; then
    echo "[backup.sh] ERROR: Insufficient disk space (ENOSPC): available=${AVAIL_KB}KB < required=${BACKUP_MIN_FREE_KB}KB" >&2
    exit 28
  fi
fi

APP_DB_NAME="$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.replace(/^\//, "") || "veriwaste")')"

echo "[backup.sh] Dumping PostgreSQL database ($APP_DB_NAME) to $DUMP_FILE..."
pg_dump -h "$PGRUN" -p "$PGPORT" -U postgres -d "$APP_DB_NAME" --format=custom --file="$DUMP_FILE"

echo "[backup.sh] Capturing exact table row counts..."
psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$APP_DB_NAME" -At -v ON_ERROR_STOP=1 <<'SQL' > "$ROW_COUNTS_TMP"
SELECT jsonb_object_agg(tbl, cnt)::text
FROM (
  SELECT
    c.relname AS tbl,
    (xpath('/row/cnt/text()', xmlforest(query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', n.nspname, c.relname), false, true, '') AS row)))[1]::text::bigint AS cnt
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
  ORDER BY c.relname
) t;
SQL

echo "[backup.sh] Archiving object store ($OBJECT_ROOT, excluding backups/ and staging/)..."
tar -czf "$TAR_FILE" \
  -C "$OBJECT_ROOT" \
  --exclude='./backups' \
  --exclude='backups' \
  --exclude='./staging' \
  --exclude='staging' \
  .

echo "[backup.sh] Computing SHA-256 manifest..."
node - "$OBJECT_ROOT" "$DUMP_FILE" "$TAR_FILE" "$ROW_COUNTS_TMP" "$MANIFEST_TMP" "$STAMP" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [objectRoot, dumpFile, tarFile, rowCountsFile, manifestFile, stamp] = process.argv.slice(2);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(65536);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const objects = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(objectRoot, full);
    if (rel === 'backups' || rel.startsWith('backups/') || rel === 'staging' || rel.startsWith('staging/')) {
      continue;
    }
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      const st = fs.statSync(full);
      objects.push({
        rel_path: rel,
        byte_size: st.size,
        sha256: sha256File(full)
      });
    }
  }
}

walk(objectRoot);
objects.sort((a, b) => a.rel_path.localeCompare(b.rel_path));

const rowCountsRaw = fs.readFileSync(rowCountsFile, 'utf8').trim();
const rowCounts = rowCountsRaw ? JSON.parse(rowCountsRaw) : {};

const manifest = {
  schema_version: '1.0.0',
  created_at_utc: new Date().toISOString(),
  backup_id: stamp,
  dump_file: path.basename(dumpFile),
  dump_sha256: sha256File(dumpFile),
  objects_archive: path.basename(tarFile),
  objects_archive_sha256: sha256File(tarFile),
  object_count: objects.length,
  objects,
  row_counts: rowCounts
};

fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
NODE

mv "$MANIFEST_TMP" "$MANIFEST_FILE"
rm -f "$ROW_COUNTS_TMP"
MANIFEST_COMPLETED=true
echo "[backup.sh] Backup complete: $BACKUP_DIR"
