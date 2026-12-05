SHELL := /bin/bash
export PATH := $(HOME)/.local/bin:/Users/armandosilva/.local/bin:$(PATH)

.PHONY: doctor bootstrap migrate seed-demo up down status build test smoke eval replay backup restore-check fixtures-verify test-field test-e2e-synthetic test-connected-synthetic audit-synthetic

doctor:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  OS="$$(uname -s)"; ARCH="$$(uname -m)"; \
	  echo "=== VeriWaste OS Doctor ==="; \
	  echo "OS/Arch: $$OS $$ARCH"; \
	  if [[ "$$OS" != "Darwin" || "$$ARCH" != "arm64" ]]; then \
	    echo "ERROR: Expected Darwin arm64 (Apple Silicon), got $$OS $$ARCH" >&2; exit 1; \
	  fi; \
	  sw_vers | sed "s/^/  /"; \
	  RAM_BYTES="$$(sysctl -n hw.memsize 2>/dev/null || echo 0)"; \
	  RAM_GB=$$((RAM_BYTES / 1024 / 1024 / 1024)); \
	  echo "RAM: $${RAM_GB} GB ($${RAM_BYTES} bytes)"; \
	  echo "Disk (.): $$(df -h . | tail -n 1)"; \
	  echo ""; \
	  echo "Required runtimes:"; \
	  NODE_V="$$(node -v)"; echo "  node: $$NODE_V"; \
	  node -e "const [maj,min]=process.versions.node.split(\".\").map(Number); if(maj<22||(maj===22&&min<14)){console.error(\"ERROR: Node >=22.14.0 required\");process.exit(1);}"; \
	  echo "  pnpm: $$(pnpm -v)"; \
	  echo "  postgres: $$(postgres --version)"; \
	  for b in initdb pg_ctl psql pg_dump pg_restore openssl /usr/bin/sips python3 shasum tar curl; do \
	    if command -v "$$b" >/dev/null 2>&1; then \
	      echo "  $$b: $$(command -v "$$b")"; \
	    else \
	      echo "  ERROR: Missing required binary $$b" >&2; exit 1; \
	    fi; \
	  done; \
	  echo ""; \
	  echo "Environment config:"; \
	  echo "  APP_ORIGIN=$$APP_ORIGIN"; \
	  echo "  API_PORT=$$API_PORT"; \
	  echo "  PGPORT=$$PGPORT"; \
	  echo "  PGDATA=$$PGDATA"; \
	  echo "  OBJECT_ROOT=$$OBJECT_ROOT"; \
	  echo "  RUN_PROFILE=$$RUN_PROFILE"; \
	  echo "  REPLAY_MODE=$$REPLAY_MODE"; \
	  echo "  DISPATCH_ENABLED=$$DISPATCH_ENABLED"; \
	  echo "  INFERENCE_CONCURRENCY=$$INFERENCE_CONCURRENCY"; \
	  echo "  TZ=$$TZ"; \
	  echo ""; \
	  echo "Local directories & TLS:"; \
	  for d in ".local/run" ".local/certs" "$$OBJECT_ROOT"; do \
	    if [[ -d "$$d" ]]; then echo "  [ok] $$d"; else echo "  [pending] $$d (created by make bootstrap)"; fi; \
	  done; \
	  if [[ -f "$$CERT_DIR/server.crt" ]]; then echo "  [ok] TLS cert present"; else echo "  [pending] TLS cert (run make bootstrap)"; fi; \
	  echo ""; \
	  echo "Optional integrations (non-blocking):"; \
	  if [[ -n "$${LOCAL_MODEL_URL:-}" ]]; then echo "  [configured] LOCAL_MODEL_URL=$$LOCAL_MODEL_URL"; else echo "  [disabled] LOCAL_MODEL_URL unset (set LOCAL_MODEL_URL=http://127.0.0.1:11434 or Ollama/llama.cpp endpoint to enable local LLM)"; fi; \
	  if command -v ollama >/dev/null 2>&1; then echo "  [present] ollama"; else echo "  [absent] ollama (optional; deterministic parsers + replay + manual review active)"; fi; \
	  if command -v tesseract >/dev/null 2>&1; then echo "  [present] tesseract"; else echo "  [absent] tesseract (optional; pure JS PDF extractor + OCR fallback active)"; fi; \
	  if command -v pdftoppm >/dev/null 2>&1; then echo "  [present] pdftoppm"; else echo "  [absent] pdftoppm (optional)"; fi; \
	  echo "=== Doctor PASSED ==="'

bootstrap:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  mkdir -p "$$OBJECT_ROOT"/{staging,originals,sanitized,exports,backups} "$$PGRUN" "$$CERT_DIR"; \
	  chmod 700 "$$PGRUN" "$$CERT_DIR"; \
	  pnpm install; \
	  ./ops/local/pg.sh init; \
	  ./ops/local/tls.sh; \
	  pnpm -r --if-present build; \
	  echo "[bootstrap] Complete."'

migrate:
	@./ops/local/pg.sh migrate

seed-demo:
	@bash -euo pipefail -c 'source ops/local/env.sh; pnpm --filter @veriwaste/evals run seed-demo'

build:
	@pnpm -r --if-present build

test:
	@pnpm -r --if-present test

up:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  mkdir -p "$$PGRUN"; chmod 700 "$$PGRUN"; \
	  ./ops/local/pg.sh start; \
	  ./ops/local/tls.sh; \
	  for entry in "apps/api/dist/index.js" "apps/worker/dist/index.js"; do \
	    if [[ ! -f "$$ROOT_DIR/$$entry" ]]; then \
	      echo "ERROR: Missing $$entry. Run '\''make build'\'' (or complete M4) before '\''make up'\''." >&2; \
	      exit 1; \
	    fi; \
	  done; \
	  _start_proc() { \
	    local name="$$1"; shift; \
	    local pid_file="$$PGRUN/$${name}.pid"; \
	    local log_file="$$PGRUN/$${name}.log"; \
	    if [[ -f "$$pid_file" ]]; then \
	      local old_pid="$$(cat "$$pid_file" 2>/dev/null || true)"; \
	      if [[ -n "$$old_pid" ]] && kill -0 "$$old_pid" 2>/dev/null; then \
	        echo "[up] $$name already running (pid=$$old_pid)"; \
	        return 0; \
	      fi; \
	      rm -f "$$pid_file"; \
	    fi; \
	    nohup "$$@" >"$$log_file" 2>&1 </dev/null & \
	    echo "$$!" > "$$pid_file"; \
	    echo "[up] Started $$name (pid=$$!, log=$$log_file)"; \
	  }; \
	  _start_proc api node "$$ROOT_DIR/apps/api/dist/index.js"; \
	  _start_proc worker node "$$ROOT_DIR/apps/worker/dist/index.js"; \
	  _start_proc proxy node "$$ROOT_DIR/ops/local/proxy.mjs"; \
	  echo "[up] Waiting for http://127.0.0.1:$${API_PORT}/health/ready ..."; \
	  for i in $$(seq 1 60); do \
	    code="$$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$${API_PORT}/health/ready" || true)"; \
	    if [[ "$$code" == "200" ]]; then \
	      pcode="$$(curl -sk -o /dev/null -w "%{http_code}" "$${APP_ORIGIN}/health/ready" || true)"; \
	      if [[ "$$pcode" == "200" ]]; then \
	        echo "[up] Stack healthy: API=200, HTTPS proxy ($${APP_ORIGIN})=200"; \
	        exit 0; \
	      fi; \
	    fi; \
	    sleep 0.5; \
	  done; \
	  echo "ERROR: Timed out waiting for /health/ready == 200. Check $$PGRUN/*.log" >&2; \
	  exit 1'

down:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  for name in proxy worker api; do \
	    pid_file="$$PGRUN/$${name}.pid"; \
	    if [[ -f "$$pid_file" ]]; then \
	      pid="$$(cat "$$pid_file" 2>/dev/null || true)"; \
	      if [[ -n "$$pid" ]] && kill -0 "$$pid" 2>/dev/null; then \
	        echo "[down] Stopping $$name (pid=$$pid)..."; \
	        kill -TERM "$$pid" 2>/dev/null || true; \
	        for _ in $$(seq 1 20); do \
	          kill -0 "$$pid" 2>/dev/null || break; \
	          sleep 0.25; \
	        done; \
	        if kill -0 "$$pid" 2>/dev/null; then kill -KILL "$$pid" 2>/dev/null || true; fi; \
	      fi; \
	      rm -f "$$pid_file"; \
	    fi; \
	  done; \
	  ./ops/local/pg.sh stop'

status:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  ./ops/local/pg.sh status || true; \
	  for name in api worker proxy; do \
	    pid_file="$$PGRUN/$${name}.pid"; \
	    if [[ -f "$$pid_file" ]] && kill -0 "$$(cat "$$pid_file" 2>/dev/null || echo 0)" 2>/dev/null; then \
	      echo "[status] $$name: running (pid=$$(cat "$$pid_file"))"; \
	    else \
	      echo "[status] $$name: stopped"; \
	    fi; \
	  done'

smoke:
	@bash -euo pipefail -c 'source ops/local/env.sh; pnpm --filter @veriwaste/evals run smoke'

eval:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm -r --if-present test; \
	  pnpm --filter @veriwaste/evals run eval'

replay:
	@bash -euo pipefail -c '\
	  export RUN_PROFILE=local_offline REPLAY_MODE=true; \
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/evals run replay'

backup:
	@./ops/local/backup.sh

restore-check:
	@DISPATCH_ENABLED=false ./ops/local/restore-check.sh

fixtures-verify:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/evals run generate-fixtures >/dev/null; \
	  pnpm --filter @veriwaste/evals run fixtures-verify'

test-field:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/fieldscan-ui test; \
	  pnpm --filter @veriwaste/web test; \
	  pnpm --filter @veriwaste/base44 test; \
	  pnpm --filter @veriwaste/adapters test'

test-e2e-synthetic:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/evals run e2e-synthetic'

test-connected-synthetic:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/evals run connected-synthetic'

audit-synthetic:
	@bash -euo pipefail -c '\
	  source ops/local/env.sh; \
	  pnpm --filter @veriwaste/evals run audit-synthetic'
