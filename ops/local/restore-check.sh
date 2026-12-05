#!/usr/bin/env bash
# Isolated restore verification (E16):
# Restores latest backup into temporary DB + object directory with DISPATCH_ENABLED=false,
# verifies SHA-256 digests, table row counts, veriwaste_app RLS isolation, financial balances,
# and zero outbox dispatches. Cleans up temp DB and temp directory on exit.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Force zero outbound dispatches during restore verification
export DISPATCH_ENABLED=false
# shellcheck source=ops/local/env.sh
source "$SCRIPT_DIR/env.sh"

for bin in pg_restore psql tar node createdb dropdb; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "[restore-check.sh] ERROR: Required binary '$bin' not found." >&2
    exit 1
  fi
done

"$SCRIPT_DIR/pg.sh" start >/dev/null

BACKUPS_DIR="$OBJECT_ROOT/backups"
if [[ ! -d "$BACKUPS_DIR" ]]; then
  echo "[restore-check.sh] ERROR: No backups directory at $BACKUPS_DIR. Run 'make backup' first." >&2
  exit 1
fi

LATEST_BACKUP="${RESTORE_BACKUP_DIR:-$(find "$BACKUPS_DIR" -mindepth 1 -maxdepth 1 -type d | sort | tail -n 1)}"
if [[ -z "$LATEST_BACKUP" || ! -f "$LATEST_BACKUP/manifest.json" ]]; then
  echo "[restore-check.sh] ERROR: No valid backup with manifest.json found in $BACKUPS_DIR." >&2
  exit 1
fi

echo "[restore-check.sh] Verifying backup: $LATEST_BACKUP (DISPATCH_ENABLED=$DISPATCH_ENABLED)"

TMP_DB="veriwaste_restore_check_$$"
TMP_OBJ_DIR="$(mktemp -d "${TMPDIR:-/tmp}/veriwaste_restore_$$.XXXXXX")"

cleanup() {
  set +e
  dropdb -h "$PGRUN" -p "$PGPORT" -U postgres --if-exists "$TMP_DB" >/dev/null 2>&1
  rm -rf "$TMP_OBJ_DIR"
}
trap cleanup EXIT

# Parse app & migrator credentials for temp DB URLs
eval "$(node -e '
  const appUrl = new URL(process.env.DATABASE_URL);
  const migUrl = new URL(process.env.MIGRATOR_DATABASE_URL);
  const esc = (s) => String(s).replace(/\x27/g, "\x27\\\x27\x27");
  const primaryDb = appUrl.pathname.replace(/^\//, "") || "veriwaste";
  appUrl.pathname = "/" + process.argv[1];
  migUrl.pathname = "/" + process.argv[1];
  console.log("PRIMARY_DB=\x27" + esc(primaryDb) + "\x27");
  console.log("TMP_APP_URL=\x27" + esc(appUrl.toString()) + "\x27");
  console.log("TMP_MIG_URL=\x27" + esc(migUrl.toString()) + "\x27");
  console.log("MIG_USER=\x27" + esc(decodeURIComponent(migUrl.username || "veriwaste_migrator")) + "\x27");
' "$TMP_DB")"

# 1. Verify backup archive & dump SHA-256 against manifest before restore
node - "$LATEST_BACKUP" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const backupDir = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

const dumpSha = sha256File(path.join(backupDir, manifest.dump_file));
if (dumpSha !== manifest.dump_sha256) {
  throw new Error(`Dump SHA-256 mismatch: expected ${manifest.dump_sha256}, got ${dumpSha}`);
}
const tarSha = sha256File(path.join(backupDir, manifest.objects_archive));
if (tarSha !== manifest.objects_archive_sha256) {
  throw new Error(`Archive SHA-256 mismatch: expected ${manifest.objects_archive_sha256}, got ${tarSha}`);
}
console.log(`[restore-check] Backup archive checksums verified (${manifest.backup_id}).`);
NODE

# 2. Create isolated temporary database & restore dump
createdb -h "$PGRUN" -p "$PGPORT" -U postgres -O "$MIG_USER" "$TMP_DB"
pg_restore -h "$PGRUN" -p "$PGPORT" -U postgres --exit-on-error --dbname="$TMP_DB" "$LATEST_BACKUP/veriwaste.dump"

# 3. Extract object store archive into isolated temporary directory and verify every SHA-256
tar -xzf "$LATEST_BACKUP/objects.tar.gz" -C "$TMP_OBJ_DIR"

node - "$LATEST_BACKUP/manifest.json" "$TMP_OBJ_DIR" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [manifestPath, tmpObjDir] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(65536);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

for (const obj of manifest.objects) {
  const restoredPath = path.join(tmpObjDir, obj.rel_path);
  if (!fs.existsSync(restoredPath)) {
    throw new Error(`Missing restored object: ${obj.rel_path}`);
  }
  const actualSha = sha256File(restoredPath);
  if (actualSha !== obj.sha256) {
    throw new Error(`Object SHA-256 mismatch for ${obj.rel_path}: expected ${obj.sha256}, got ${actualSha}`);
  }
}
console.log(`[restore-check] Verified ${manifest.objects.length} restored objects against SHA-256 manifest.`);
NODE

# 4. Verify restored DB table row counts match manifest.json
RESTORED_COUNTS_JSON="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -At -v ON_ERROR_STOP=1 <<'SQL'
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
)"

node - "$LATEST_BACKUP/manifest.json" "$RESTORED_COUNTS_JSON" <<'NODE'
import fs from 'node:fs';

const [manifestPath, restoredCountsRaw] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const expected = manifest.row_counts || {};
const actual = JSON.parse(restoredCountsRaw || '{}');

for (const [tbl, expCnt] of Object.entries(expected)) {
  if (actual[tbl] !== expCnt) {
    throw new Error(`Row count mismatch on table ${tbl}: expected ${expCnt}, got ${actual[tbl]}`);
  }
}
for (const tbl of Object.keys(actual)) {
  if (!(tbl in expected)) {
    throw new Error(`Unexpected extra table in restored DB: ${tbl}`);
  }
}
const requiredM01M04Tables = [
  'contract_reviews',
  'audit_revalidations',
  'field_capture_sessions',
  'capture_events',
  'capture_artifacts',
  'field_observations',
  'weight_ticket_revisions',
  'rsco_measured_samples',
  'deposit_bond_claims',
  'deposit_bond_payments',
  'provider_runs',
];
for (const reqTbl of requiredM01M04Tables) {
  if (!(reqTbl in actual)) {
    throw new Error(`Missing required M01-M04 table in restored DB: ${reqTbl}`);
  }
}
console.log(`[restore-check] Verified exact row counts across ${Object.keys(expected).length} tables (including all M01-M04 tables).`);
NODE

# 4b. Verify deterministic content digest parity across M01-M04 & financial tables
DIGEST_SQL="SELECT string_agg(tbl || ':' || digest, '|' ORDER BY tbl) FROM (
  SELECT 'invoice_audits' AS tbl, md5(COALESCE(string_agg(id::text || ':' || status || ':' || COALESCE(total_delta_minor::text,'null'), ',' ORDER BY id), '')) AS digest FROM invoice_audits
  UNION ALL SELECT 'contract_reviews', md5(COALESCE(string_agg(id::text || ':' || status, ',' ORDER BY id), '')) FROM contract_reviews
  UNION ALL SELECT 'audit_revalidations', md5(COALESCE(string_agg(id::text || ':' || revalidation_status, ',' ORDER BY id), '')) FROM audit_revalidations
  UNION ALL SELECT 'field_capture_sessions', md5(COALESCE(string_agg(id::text || ':' || status, ',' ORDER BY id), '')) FROM field_capture_sessions
  UNION ALL SELECT 'capture_events', md5(COALESCE(string_agg(id::text || ':' || seq::text || ':' || event_type, ',' ORDER BY id), '')) FROM capture_events
  UNION ALL SELECT 'capture_artifacts', md5(COALESCE(string_agg(id::text || ':' || sha256, ',' ORDER BY id), '')) FROM capture_artifacts
  UNION ALL SELECT 'field_observations', md5(COALESCE(string_agg(id::text || ':' || status, ',' ORDER BY id), '')) FROM field_observations
  UNION ALL SELECT 'weight_ticket_revisions', md5(COALESCE(string_agg(id::text || ':' || revision_number::text, ',' ORDER BY id), '')) FROM weight_ticket_revisions
  UNION ALL SELECT 'rsco_measured_samples', md5(COALESCE(string_agg(id::text || ':' || observed_contamination_pct::text, ',' ORDER BY id), '')) FROM rsco_measured_samples
  UNION ALL SELECT 'deposit_bond_claims', md5(COALESCE(string_agg(id::text || ':' || readiness_status, ',' ORDER BY id), '')) FROM deposit_bond_claims
  UNION ALL SELECT 'deposit_bond_payments', md5(COALESCE(string_agg(id::text || ':' || claim_id::text || ':' || received_amount_minor::text || ':' || payment_proof_ref, ',' ORDER BY id), '')) FROM deposit_bond_payments
  UNION ALL SELECT 'provider_runs', md5(COALESCE(string_agg(id::text || ':' || status, ',' ORDER BY id), '')) FROM provider_runs
) d;"
PRIMARY_DIGEST="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$PRIMARY_DB" -XAtq -v ON_ERROR_STOP=1 -c "$DIGEST_SQL")"
RESTORED_DIGEST="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c "$DIGEST_SQL")"
if [[ "$PRIMARY_DIGEST" != "$RESTORED_DIGEST" ]]; then
  echo "[restore-check.sh] ERROR: M01-M04 table digest parity mismatch between primary and restored DB." >&2
  exit 1
fi
echo "[restore-check] Verified M01-M04 table digest parity between primary and restored DB."

# 5. Verify veriwaste_app RLS isolation, financial balance parity & zero outbox dispatches
# Check fail-closed when app.org_id is unset across financial & M01-M04 tables
UNSCOPED_AUDITS="$(psql "$TMP_APP_URL" -XAtq -v ON_ERROR_STOP=1 -c "SELECT (SELECT count(*) FROM invoice_audits) + (SELECT count(*) FROM field_capture_sessions) + (SELECT count(*) FROM field_observations) + (SELECT count(*) FROM contract_reviews) + (SELECT count(*) FROM rsco_measured_samples) + (SELECT count(*) FROM deposit_bond_payments);")"
if [[ "$UNSCOPED_AUDITS" != "0" ]]; then
  echo "[restore-check.sh] ERROR: RLS leak — unscoped veriwaste_app read $UNSCOPED_AUDITS rows." >&2
  exit 1
fi

# Verify org_soma vs org_bayview isolation if seeded, plus financial totals parity against primary DB
SOMA_ID="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -c "SELECT id FROM organizations WHERE slug = 'org_soma' LIMIT 1;")"
BAYVIEW_ID="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -c "SELECT id FROM organizations WHERE slug = 'org_bayview' LIMIT 1;")"

if [[ -n "$SOMA_ID" && -n "$BAYVIEW_ID" ]]; then
  CROSS_LEAK_SOMA="$(psql "$TMP_APP_URL" -XAtq -v ON_ERROR_STOP=1 <<SQL | tail -n 1
BEGIN;
SELECT set_config('app.org_id', '${SOMA_ID}', true), set_config('app.role', 'client_cfo', true);
SELECT count(*) FROM invoice_audits WHERE org_id = '${BAYVIEW_ID}';
COMMIT;
SQL
)"
  CROSS_LEAK_BAYVIEW="$(psql "$TMP_APP_URL" -XAtq -v ON_ERROR_STOP=1 <<SQL | tail -n 1
BEGIN;
SELECT set_config('app.org_id', '${BAYVIEW_ID}', true), set_config('app.role', 'client_cfo', true);
SELECT count(*) FROM invoice_audits WHERE org_id = '${SOMA_ID}';
COMMIT;
SQL
)"
  if [[ "$CROSS_LEAK_SOMA" != "0" || "$CROSS_LEAK_BAYVIEW" != "0" ]]; then
    echo "[restore-check.sh] ERROR: Cross-org RLS leak (soma->bayview=$CROSS_LEAK_SOMA, bayview->soma=$CROSS_LEAK_BAYVIEW)." >&2
    exit 1
  fi

  # Also verify site_ops & zwf_partner role/site isolation in restored DB
  OPS_GRANTED_SITE="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -c \
    "SELECT sg.site_id FROM site_grants sg JOIN memberships m ON m.user_id = sg.user_id AND m.org_id = sg.org_id WHERE sg.org_id = '${SOMA_ID}' AND m.role = 'site_ops' LIMIT 1;")"
  if [[ -n "$OPS_GRANTED_SITE" ]]; then
    OPS_CHECK="$(psql "$TMP_APP_URL" -XAtq -v ON_ERROR_STOP=1 <<SQL | tail -n 1
BEGIN;
SELECT set_config('app.org_id', '${SOMA_ID}', true), set_config('app.role', 'site_ops', true), set_config('app.site_ids', '${OPS_GRANTED_SITE}', true);
SELECT (SELECT count(*) FROM invoice_audits)::text || '|' ||
       (SELECT count(*) FROM contract_reviews)::text || '|' ||
       (SELECT count(*) FROM sites WHERE id <> '${OPS_GRANTED_SITE}')::text || '|' ||
       (SELECT count(*) FROM bin_photo_evidence WHERE site_id <> '${OPS_GRANTED_SITE}')::text || '|' ||
       (SELECT count(*) FROM field_capture_sessions WHERE site_id <> '${OPS_GRANTED_SITE}')::text || '|' ||
       (SELECT count(*) FROM field_observations WHERE site_id <> '${OPS_GRANTED_SITE}')::text;
COMMIT;
SQL
)"
    if [[ "$OPS_CHECK" != "0|0|0|0|0|0" ]]; then
      echo "[restore-check.sh] ERROR: site_ops RLS leak in restored DB (audits|reviews|other_sites|other_photos|other_sessions|other_obs=$OPS_CHECK)." >&2
      exit 1
    fi
  fi

  ZWF_GRANTED_SITE="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -c \
    "SELECT pg.site_id FROM partner_grants pg JOIN memberships m ON m.user_id = pg.user_id AND m.org_id = pg.org_id WHERE pg.org_id = '${SOMA_ID}' AND m.role = 'zwf_partner' LIMIT 1;")"
  if [[ -n "$ZWF_GRANTED_SITE" ]]; then
    ZWF_CHECK="$(psql "$TMP_APP_URL" -XAtq -v ON_ERROR_STOP=1 <<SQL | tail -n 1
BEGIN;
SELECT set_config('app.org_id', '${SOMA_ID}', true), set_config('app.role', 'zwf_partner', true), set_config('app.site_ids', '${ZWF_GRANTED_SITE}', true);
SELECT (SELECT count(*) FROM invoice_audits)::text || '|' ||
       (SELECT count(*) FROM sites WHERE id <> '${ZWF_GRANTED_SITE}')::text || '|' ||
       (SELECT count(*) FROM bin_photo_evidence WHERE site_id <> '${ZWF_GRANTED_SITE}')::text;
COMMIT;
SQL
)"
    if [[ "$ZWF_CHECK" != "0|0|0" ]]; then
      echo "[restore-check.sh] ERROR: zwf_partner RLS leak in restored DB (audits|other_sites|other_photos=$ZWF_CHECK)." >&2
      exit 1
    fi
  fi

  echo "[restore-check.sh] Verified veriwaste_app RLS isolation across org_soma, org_bayview, site_ops, and zwf_partner."
else
  echo "[restore-check.sh] Verified veriwaste_app fail-closed RLS (unseeded database)."
fi

# Compare financial totals between primary DB and restored DB
PRIMARY_FIN="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$PRIMARY_DB" -XAtq -v ON_ERROR_STOP=1 -c \
  "SELECT COALESCE(SUM(total_billed_minor),0)||'|'||COALESCE(SUM(total_expected_minor),0)||'|'||COALESCE(SUM(total_delta_minor),0) FROM invoice_audits;")"
RESTORED_FIN="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c \
  "SELECT COALESCE(SUM(total_billed_minor),0)||'|'||COALESCE(SUM(total_expected_minor),0)||'|'||COALESCE(SUM(total_delta_minor),0) FROM invoice_audits;")"

if [[ "$PRIMARY_FIN" != "$RESTORED_FIN" ]]; then
  echo "[restore-check.sh] ERROR: Financial balance mismatch (primary=$PRIMARY_FIN, restored=$RESTORED_FIN)." >&2
  exit 1
fi

# Verify zero outbox dispatches occurred during restore (dispatching == 0, sent & mailbox parity)
RESTORED_DISPATCHING="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM outbox WHERE status = 'dispatching';")"
if [[ "$RESTORED_DISPATCHING" != "0" ]]; then
  echo "[restore-check.sh] ERROR: Expected 0 dispatching outbox rows in restored DB, got $RESTORED_DISPATCHING." >&2
  exit 1
fi

PRIMARY_OUTBOX_SENT="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$PRIMARY_DB" -XAtq -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM outbox WHERE status = 'sent';")"
RESTORED_OUTBOX_SENT="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM outbox WHERE status = 'sent';")"
PRIMARY_MAILBOX_CNT="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$PRIMARY_DB" -XAtq -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM mailbox_messages;")"
RESTORED_MAILBOX_CNT="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM mailbox_messages;")"

if [[ "$PRIMARY_OUTBOX_SENT" != "$RESTORED_OUTBOX_SENT" || "$PRIMARY_MAILBOX_CNT" != "$RESTORED_MAILBOX_CNT" ]]; then
  echo "[restore-check.sh] ERROR: Outbox/mailbox count mismatch (outbox_sent primary=$PRIMARY_OUTBOX_SENT vs restored=$RESTORED_OUTBOX_SENT; mailbox primary=$PRIMARY_MAILBOX_CNT vs restored=$RESTORED_MAILBOX_CNT)." >&2
  exit 1
fi

# 6. Golden fixture replay verification against restored DB & restored object store (when seeded)
GOLDEN_ROW="$(psql -h "$PGRUN" -p "$PGPORT" -U postgres -d "$TMP_DB" -XAtq -v ON_ERROR_STOP=1 -c \
  "SELECT ia.id || '|' || ia.total_billed_minor || '|' || ia.total_expected_minor || '|' || ia.total_delta_minor || '|' || ir.object_sha256 || '|' || so.storage_rel_path
   FROM invoice_audits ia
   JOIN invoice_revisions ir ON ir.org_id = ia.org_id AND ir.audit_id = ia.id AND ir.revision_number = ia.latest_revision
   JOIN stored_objects so ON so.org_id = ir.org_id AND so.id = ir.object_id
   WHERE ia.total_billed_minor = 70000 AND ia.total_expected_minor = 60000 AND ia.total_delta_minor = 10000
   ORDER BY ia.created_at ASC
   LIMIT 1;")"

if [[ -n "$GOLDEN_ROW" ]]; then
  IFS='|' read -r G_AUDIT_ID G_BILLED G_EXPECTED G_DELTA G_SHA256 G_REL_PATH <<< "$GOLDEN_ROW"
  G_OBJ_PATH="$TMP_OBJ_DIR/$G_REL_PATH"
  if [[ ! -f "$G_OBJ_PATH" ]]; then
    echo "[restore-check.sh] ERROR: Golden restored PDF missing at $G_OBJ_PATH." >&2
    exit 1
  fi
  if [[ -f "$ROOT_DIR/packages/domain/dist/index.js" && -f "$ROOT_DIR/packages/adapters/dist/index.js" ]]; then
    node - "$ROOT_DIR" "$G_OBJ_PATH" "$G_SHA256" "$G_BILLED" "$G_EXPECTED" "$G_DELTA" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [rootDir, objPath, expectedSha, billedStr, expectedStr, deltaStr] = process.argv.slice(2);
const pdfBytes = fs.readFileSync(objPath);
const actualSha = crypto.createHash('sha256').update(pdfBytes).digest('hex');
if (actualSha !== expectedSha) {
  throw new Error(`Golden PDF SHA-256 mismatch: expected ${expectedSha}, got ${actualSha}`);
}

const adapters = await import(pathToFileURL(path.join(rootDir, 'packages/adapters/dist/index.js')).href);
const domain = await import(pathToFileURL(path.join(rootDir, 'packages/domain/dist/index.js')).href);

const extracted = adapters.extractPdfSegments(new Uint8Array(pdfBytes));
if (extracted.page_count < 1 || extracted.segments.length < 1) {
  throw new Error(`Golden PDF extraction returned empty segments`);
}

const diversion = domain.computeDiversionDiscount({
  eligible_volumetric_base_minor: 100000,
  fixed_or_ancillary_minor: 10000,
  recycling_cy_week: 45,
  compost_cy_week: 30,
  trash_cy_week: 25,
  diversion_separation_verified: true
});
if (diversion.discount_minor !== 50000) {
  throw new Error(`Expected golden discount_minor=50000, got ${diversion.discount_minor}`);
}

const audit = domain.evaluateInvoiceAudit({
  customer_class: 'commercial',
  as_of_date: '2026-10-15',
  balance_bridge: {
    prior_balance_minor: 0,
    current_charges_minor: 70000,
    taxes_minor: 0,
    discounts_minor: 0,
    payments_minor: 0,
    credits_minor: 0,
    adjustments_minor: 0,
    total_due_minor: 70000,
    line_billed_sum_minor: 70000
  },
  lines: [
    {
      line_id: 'golden-line-1',
      line_number: 1,
      service_date: '2026-10-01',
      stream: 'mixed',
      description: 'Commercial Service + Diversion Discount (75%)',
      quantity: 1,
      unit: 'month',
      billed_minor: 70000,
      expected_minor: 100000 + 10000 - diversion.discount_minor,
      applied_base_minor: 100000,
      rule_id: 'RECOLOGY_SF_DIVERSION',
      rule_version: 'recology_sf_2026_10',
      evidence_corroborated: true
    }
  ]
});

if (
  audit.total_billed_minor !== Number(billedStr) ||
  audit.total_expected_minor !== Number(expectedStr) ||
  audit.total_delta_minor !== Number(deltaStr)
) {
  throw new Error(
    `Golden replay mismatch: domain=${audit.total_billed_minor}/${audit.total_expected_minor}/${audit.total_delta_minor} vs db=${billedStr}/${expectedStr}/${deltaStr}`
  );
}
console.log(`[restore-check] Golden fixture replay verified on restored DB+object (${audit.total_billed_minor} -> ${audit.total_expected_minor}, delta=${audit.total_delta_minor}).`);
NODE
  else
    echo "[restore-check.sh] Golden fixture row & object verified at $G_OBJ_PATH (domain/adapters dist not built)."
  fi
fi

echo "[restore-check.sh] Financial totals match ($RESTORED_FIN); outbox dispatching=$RESTORED_DISPATCHING, sent=$RESTORED_OUTBOX_SENT, mailbox=$RESTORED_MAILBOX_CNT; DISPATCH_ENABLED=$DISPATCH_ENABLED."
echo "[restore-check.sh] Restore verification PASSED."
