#!/usr/bin/env bash
# Idempotent OpenSSL local CA + SAN leaf certificate generator for VeriWaste OS.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/local/env.sh
source "$SCRIPT_DIR/env.sh"

if ! command -v openssl >/dev/null 2>&1; then
  echo "[tls.sh] ERROR: openssl not found in PATH ($PATH)." >&2
  exit 1
fi

mkdir -p "$CERT_DIR"
chmod 700 "$CERT_DIR"

CA_KEY="$CERT_DIR/ca.key"
CA_CRT="$CERT_DIR/ca.crt"
SERVER_KEY="$CERT_DIR/server.key"
SERVER_CSR="$CERT_DIR/server.csr"
SERVER_CRT="$CERT_DIR/server.crt"
EXT_CFG="$CERT_DIR/san.cnf"

# Collect local LAN IPv4 addresses if available (for iPad Safari LAN testing)
LAN_IPS=()
for iface in en0 en1 en2; do
  if ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)" && [[ -n "$ip" ]]; then
    LAN_IPS+=("$ip")
  fi
done

# Build deterministic SAN list
SAN_LIST="DNS:localhost,DNS:*.local,IP:127.0.0.1,IP:::1"
for ip in "${LAN_IPS[@]:-}"; do
  [[ -n "$ip" ]] && SAN_LIST="${SAN_LIST},IP:${ip}"
done

# 1. Local Root CA (idempotent)
if [[ ! -f "$CA_KEY" || ! -f "$CA_CRT" ]]; then
  echo "[tls.sh] Generating local VeriWaste CA..."
  openssl genrsa -out "$CA_KEY" 2048 2>/dev/null
  chmod 600 "$CA_KEY"
  openssl req -x509 -new -nodes -key "$CA_KEY" -sha256 -days 3650 \
    -subj "/C=US/ST=California/L=San Francisco/O=VeriWaste Local Dev/CN=VeriWaste Local Root CA" \
    -out "$CA_CRT"
fi

# 2. Check whether server leaf cert already exists, is valid >= 30 days, and matches SANs
REGEN_LEAF=0
if [[ ! -f "$SERVER_KEY" || ! -f "$SERVER_CRT" ]]; then
  REGEN_LEAF=1
elif ! openssl x509 -in "$SERVER_CRT" -noout -checkend 2592000 >/dev/null 2>&1; then
  REGEN_LEAF=1
elif [[ -f "$CERT_DIR/.san_signature" ]] && [[ "$(cat "$CERT_DIR/.san_signature")" != "$SAN_LIST" ]]; then
  REGEN_LEAF=1
elif [[ ! -f "$CERT_DIR/.san_signature" ]]; then
  REGEN_LEAF=1
fi

if [[ "$REGEN_LEAF" -eq 1 ]]; then
  echo "[tls.sh] Generating SAN leaf certificate ($SAN_LIST)..."
  openssl genrsa -out "$SERVER_KEY" 2048 2>/dev/null
  chmod 600 "$SERVER_KEY"

  cat > "$EXT_CFG" <<EOF
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
req_extensions = req_ext

[dn]
C = US
ST = California
L = San Francisco
O = VeriWaste Local Dev
CN = localhost

[req_ext]
subjectAltName = ${SAN_LIST}

[v3_leaf]
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${SAN_LIST}
EOF

  openssl req -new -key "$SERVER_KEY" -out "$SERVER_CSR" -config "$EXT_CFG"
  openssl x509 -req -in "$SERVER_CSR" -CA "$CA_CRT" -CAkey "$CA_KEY" -CAcreateserial \
    -out "$SERVER_CRT" -days 825 -sha256 -extfile "$EXT_CFG" -extensions v3_leaf 2>/dev/null
  rm -f "$SERVER_CSR"
  printf '%s' "$SAN_LIST" > "$CERT_DIR/.san_signature"
  echo "[tls.sh] TLS certificates ready in $CERT_DIR"
else
  echo "[tls.sh] TLS certificates already valid in $CERT_DIR"
fi
