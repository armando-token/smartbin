#!/usr/bin/env bash
# Shared environment loader & validator for VeriWaste OS local ops scripts.
set -euo pipefail

OPS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$OPS_DIR/../.." && pwd)"
export ROOT_DIR

# Non-interactive shells on macOS may omit ~/.local/bin
export PATH="$HOME/.local/bin:/Users/armandosilva/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

_load_env_defaults() {
  local env_file="$1"
  [[ -f "$env_file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    # Trim leading whitespace
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" != *=* ]] && continue
    local key="${line%%=*}"
    local val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    # Strip matching surrounding quotes if any
    if [[ "$val" == \"*\" && "$val" == *\" ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "$val" == \'*\' && "$val" == *\' ]]; then
      val="${val:1:${#val}-2}"
    fi
    # Only set if not already present in environment
    if [[ -z "${!key+x}" ]]; then
      export "$key=$val"
    fi
  done < "$env_file"
}

# Precedence: caller environment > .env > .env.example
_load_env_defaults "$ROOT_DIR/.env"
_load_env_defaults "$ROOT_DIR/.env.example"

# Resolve relative paths against ROOT_DIR
if [[ "${PGDATA:-.local/pgdata}" != /* ]]; then
  PGDATA="$ROOT_DIR/${PGDATA:-.local/pgdata}"
fi
if [[ "${OBJECT_ROOT:-.local/objects}" != /* ]]; then
  OBJECT_ROOT="$ROOT_DIR/${OBJECT_ROOT:-.local/objects}"
fi

export PGDATA
export OBJECT_ROOT
export PGPORT="${PGPORT:-55432}"
export API_PORT="${API_PORT:-3001}"
export APP_ORIGIN="${APP_ORIGIN:-https://127.0.0.1:8443}"
export RUN_PROFILE="${RUN_PROFILE:-local_offline}"
export REPLAY_MODE="${REPLAY_MODE:-false}"
export DISPATCH_ENABLED="${DISPATCH_ENABLED:-true}"
export BASE44_APP_ORIGIN="${BASE44_APP_ORIGIN:-}"
export BEDROCK_ENABLED="${BEDROCK_ENABLED:-false}"
export AWS_REGION="${AWS_REGION:-us-west-2}"
export BEDROCK_MODEL_ID="${BEDROCK_MODEL_ID:-}"
export APIFY_TOKEN="${APIFY_TOKEN:-}"
export ALLOWED_RECIPIENT_DOMAINS="${ALLOWED_RECIPIENT_DOMAINS:-recology.example,smartwaste.example,veriwaste.local}"
export ALLOWED_SOURCE_HOSTS="${ALLOWED_SOURCE_HOSTS:-${ALLOWED_PUBLIC_HOSTS:-www.recology.com,www.sfenvironment.org}}"
export CRON_CATCHUP_DAYS="${CRON_CATCHUP_DAYS:-3}"
export MAX_FIELD_MEDIA_DURATION_MS="${MAX_FIELD_MEDIA_DURATION_MS:-180000}"
export CLOCK_SKEW_WARNING_MS="${CLOCK_SKEW_WARNING_MS:-120000}"
export INFERENCE_DELAY_MS="${INFERENCE_DELAY_MS:-0}"
export TZ="${TZ:-America/Los_Angeles}"
export PGRUN="$ROOT_DIR/.local/run"
export PG_LOG="$PGRUN/postgres.log"
export CERT_DIR="$ROOT_DIR/.local/certs"

# Validate RUN_PROFILE against canonical + legacy profile names
case "$RUN_PROFILE" in
  synthetic_local|synthetic_connected|synthetic_replay|demo|local_offline|local_connected|pilot)
    ;;
  *)
    echo "[env.sh] ERROR: Invalid RUN_PROFILE='$RUN_PROFILE'. Expected synthetic_local|synthetic_connected|synthetic_replay|demo|local_offline|local_connected|pilot." >&2
    exit 1
    ;;
esac

# Validate minimum required keys
for req_key in APP_ORIGIN DATABASE_URL MIGRATOR_DATABASE_URL OBJECT_ROOT RUN_PROFILE TZ; do
  if [[ -z "${!req_key:-}" ]]; then
    echo "[env.sh] ERROR: Required env variable $req_key is empty or unset." >&2
    exit 1
  fi
done
