#!/usr/bin/env bash
# Repo-local PostgreSQL 18 cluster & migration helper.
# Usage: ops/local/pg.sh {init|start|stop|status|migrate|psql}
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/local/env.sh
source "$SCRIPT_DIR/env.sh"

_require_pg_bins() {
  for bin in initdb pg_ctl psql pg_isready; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "[pg.sh] ERROR: Missing PostgreSQL binary '$bin' in PATH ($PATH)." >&2
      exit 1
    fi
  done
}

_parse_db_creds() {
  # Extract user/password/db from DATABASE_URL and MIGRATOR_DATABASE_URL via node
  eval "$(node -e '
    const appUrl = new URL(process.env.DATABASE_URL);
    const migUrl = new URL(process.env.MIGRATOR_DATABASE_URL);
    const esc = (s) => String(s).replace(/\x27/g, "\x27\\\x27\x27");
    console.log("APP_DB_USER=\x27" + esc(decodeURIComponent(appUrl.username || "veriwaste_app")) + "\x27");
    console.log("APP_DB_PASS=\x27" + esc(decodeURIComponent(appUrl.password || "veriwaste_app_dev")) + "\x27");
    console.log("APP_DB_NAME=\x27" + esc(appUrl.pathname.replace(/^\//, "") || "veriwaste") + "\x27");
    console.log("MIG_DB_USER=\x27" + esc(decodeURIComponent(migUrl.username || "veriwaste_migrator")) + "\x27");
    console.log("MIG_DB_PASS=\x27" + esc(decodeURIComponent(migUrl.password || "veriwaste_migrator_dev")) + "\x27");
  ')"
}

cmd_start() {
  _require_pg_bins
  mkdir -p "$PGRUN"
  chmod 700 "$PGRUN"
  if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
    echo "[pg.sh] ERROR: PGDATA ($PGDATA) is not initialized. Run 'ops/local/pg.sh init' first." >&2
    exit 1
  fi
  if pg_ctl -D "$PGDATA" status >/dev/null 2>&1; then
    echo "[pg.sh] PostgreSQL already running on 127.0.0.1:$PGPORT."
    return 0
  fi
  pg_ctl -D "$PGDATA" -l "$PG_LOG" -w -t 30 start
  echo "[pg.sh] PostgreSQL started on 127.0.0.1:$PGPORT (socket: $PGRUN)."
}

cmd_stop() {
  _require_pg_bins
  if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
    echo "[pg.sh] PGDATA ($PGDATA) not initialized; nothing to stop."
    return 0
  fi
  if pg_ctl -D "$PGDATA" status >/dev/null 2>&1; then
    pg_ctl -D "$PGDATA" -m fast -w -t 30 stop
    echo "[pg.sh] PostgreSQL stopped."
  else
    echo "[pg.sh] PostgreSQL is not running."
  fi
}

cmd_status() {
  _require_pg_bins
  if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
    echo "[pg.sh] PostgreSQL not initialized at $PGDATA."
    return 1
  fi
  if pg_ctl -D "$PGDATA" status >/dev/null 2>&1; then
    pg_isready -h 127.0.0.1 -p "$PGPORT"
  else
    echo "[pg.sh] PostgreSQL is stopped."
    return 1
  fi
}

cmd_init() {
  _require_pg_bins
  _parse_db_creds
  mkdir -p "$PGDATA" "$PGRUN"
  chmod 700 "$PGDATA" "$PGRUN"

  if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
    echo "[pg.sh] Initializing PostgreSQL 18 cluster at $PGDATA..."
    initdb -D "$PGDATA" \
      --encoding=UTF8 \
      --locale=C \
      --username=postgres \
      --auth-local=trust \
      --auth-host=scram-sha-256

    cat >> "$PGDATA/postgresql.conf" <<EOF

# --- VeriWaste OS local configuration ---
listen_addresses = '127.0.0.1'
port = $PGPORT
unix_socket_directories = '$PGRUN'
max_connections = 64
shared_buffers = 256MB
timezone = 'UTC'
log_timezone = 'UTC'
password_encryption = 'scram-sha-256'
EOF
  else
    echo "[pg.sh] Existing cluster detected at $PGDATA; preserving data."
  fi

  cmd_start

  # Idempotently create roles and database via local unix socket (trust auth)
  local sql_pass_mig="${MIG_DB_PASS//\'/\'\'}"
  local sql_pass_app="${APP_DB_PASS//\'/\'\'}"

  psql -h "$PGRUN" -p "$PGPORT" -U postgres -d postgres -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${MIG_DB_USER}') THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', '${MIG_DB_USER}', '${sql_pass_mig}');
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', '${MIG_DB_USER}', '${sql_pass_mig}');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_DB_USER}') THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${APP_DB_USER}', '${sql_pass_app}');
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${APP_DB_USER}', '${sql_pass_app}');
  END IF;
END
\$\$;
SQL

  if ! psql -h "$PGRUN" -p "$PGPORT" -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '${APP_DB_NAME}'" | grep -q 1; then
    psql -h "$PGRUN" -p "$PGPORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -c \
      "CREATE DATABASE \"${APP_DB_NAME}\" OWNER \"${MIG_DB_USER}\" ENCODING 'UTF8';"
  fi

  echo "[pg.sh] Cluster initialized and roles/database ready (${APP_DB_NAME})."
}

cmd_migrate() {
  _require_pg_bins
  cmd_start

  local mig_dir="$ROOT_DIR/db/migrations"
  if [[ ! -d "$mig_dir" ]]; then
    echo "[pg.sh] ERROR: Migrations directory $mig_dir not found." >&2
    exit 1
  fi

  psql "$MIGRATOR_DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  sha256 text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL

  local applied_count=0
  local file
  while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    local version
    version="$(basename "$file")"
    local sha
    sha="$(shasum -a 256 "$file" | awk '{print $1}')"

    local existing_sha
    existing_sha="$(psql "$MIGRATOR_DATABASE_URL" -At -v ON_ERROR_STOP=1 -c \
      "SELECT sha256 FROM schema_migrations WHERE version = '${version}';")"

    if [[ -n "$existing_sha" ]]; then
      if [[ "$existing_sha" != "$sha" ]]; then
        echo "[pg.sh] WARNING: Migration $version already applied with sha256=$existing_sha (current=$sha); skipping." >&2
      else
        echo "[pg.sh] Migration $version already applied."
      fi
      continue
    fi

    echo "[pg.sh] Applying migration $version..."
    {
      echo "BEGIN;"
      cat "$file"
      echo ""
      echo "INSERT INTO schema_migrations (version, sha256) VALUES ('${version}', '${sha}') ON CONFLICT (version) DO NOTHING;"
      echo "COMMIT;"
    } | psql "$MIGRATOR_DATABASE_URL" -v ON_ERROR_STOP=1 -q
    applied_count=$((applied_count + 1))
    echo "[pg.sh] Applied $version."
  done < <(find "$mig_dir" -maxdepth 1 -type f -name '*.sql' | sort)

  echo "[pg.sh] Migrations up to date ($applied_count newly applied)."
}

cmd_psql() {
  _require_pg_bins
  local url="$DATABASE_URL"
  if [[ "${1:-}" == "--migrator" ]]; then
    url="$MIGRATOR_DATABASE_URL"
    shift
  fi
  exec psql "$url" "$@"
}

action="${1:-}"
shift || true
case "$action" in
  init) cmd_init "$@" ;;
  start) cmd_start "$@" ;;
  stop) cmd_stop "$@" ;;
  status) cmd_status "$@" ;;
  migrate) cmd_migrate "$@" ;;
  psql) cmd_psql "$@" ;;
  *)
    echo "Usage: $0 {init|start|stop|status|migrate|psql [--migrator]}" >&2
    exit 1
    ;;
esac
