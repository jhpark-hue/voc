#!/usr/bin/env bash
# Rootless, isolated installation. No changes to existing databases or services.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
for unit in voc.service voc-db.service; do
  existing="$(systemctl --user cat "$unit" 2>/dev/null || true)"
  if [[ -n "$existing" && "$existing" != *"$ROOT"* ]]; then
    echo "Refusing to replace unrelated $unit" >&2; exit 1
  fi
done
case "${1:---with-minon=1024}" in
  --with-minon=1024) ;;
  --help|-h) echo 'Usage: bash install-ubuntu.sh --with-minon=1024'; exit 0 ;;
  *) echo 'Only --with-minon=1024 is supported by this installer' >&2; exit 1 ;;
esac
[[ $EUID -ne 0 ]] || { echo 'Run as the service user, not root' >&2; exit 1; }
for cmd in node python3 curl sha256sum systemctl; do command -v "$cmd" >/dev/null; done
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)'
PG_BIN_DIR="${PG_BIN_DIR:?Set PG_BIN_DIR to a PostgreSQL bin directory containing initdb and pg_ctl}"
[[ -x "$PG_BIN_DIR/initdb" && -x "$PG_BIN_DIR/pg_ctl" ]]
run_npm() { if [[ -n "${NPM_CLI:-}" ]]; then node "$NPM_CLI" "$@"; else npm "$@"; fi; }
if [[ -n "${NPM_CLI:-}" ]]; then
  [[ -f "$NPM_CLI" && "$NPM_CLI" == /* ]]
  mkdir -p "$ROOT/.runtime/bin"
  ln -sf "$NPM_CLI" "$ROOT/.runtime/bin/npm"
  export PATH="$ROOT/.runtime/bin:$PATH"
fi
run_npm ci
if [[ ! -f .env ]]; then
  node --input-type=module <<'JS'
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const hex=()=>randomBytes(32).toString('hex');
const dbPassword=hex();
const values={NODE_ENV:'production',PORT:process.env.VOC_PORT||'5080',
  SESSION_SECRET:hex(),PII_ENCRYPTION_KEY:randomBytes(32).toString('base64'),
  APPROVAL_ENCRYPTION_KEY:hex(),INITIAL_ADMIN_PASSWORD:hex(),INITIAL_DEPARTMENT_PASSWORD:hex(),
  DATABASE_URL:`postgresql://voc:${dbPassword}@127.0.0.1:${process.env.VOC_PG_PORT||'55433'}/voc`,
  MINON_HOST:process.env.MINON_HOST||'http://127.0.0.1:11434',
  MINON_MODEL:'voc-minon-1024:2026.12.10',OLLAMA_HOST:process.env.OLLAMA_HOST||'http://127.0.0.1:11434',
  OLLAMA_MODEL:process.env.OLLAMA_MODEL||'qwen2.5:3b',OFFLINE_MODE:'true'};
writeFileSync('.env',Object.entries(values).map(([k,v])=>`${k}=${v}`).join('\n')+'\n',{mode:0o600,flag:'wx'});
JS
fi
chmod 600 .env
# Load only the installer-generated dotenv format, preserving secrets on reruns.
set -a
source .env
set +a
[[ "$MINON_MODEL" == 'voc-minon-1024:2026.12.10' ]] || { echo 'Unexpected MINON_MODEL in .env' >&2; exit 1; }
bash scripts/install-minon.sh
PG_DATA="$ROOT/.runtime/postgres"
mkdir -p "$ROOT/.runtime" "$ROOT/logs" "$HOME/.config/systemd/user"
if [[ ! -f "$PG_DATA/PG_VERSION" ]]; then
  node --input-type=module -e 'import{writeFileSync}from"node:fs";writeFileSync(".runtime/pg-password",new URL(process.env.DATABASE_URL).password,{mode:0o600})'
  trap 'rm -f "$ROOT/.runtime/pg-password"' EXIT
  "$PG_BIN_DIR/initdb" -D "$PG_DATA" --username=voc --pwfile="$ROOT/.runtime/pg-password" --auth-host=scram-sha-256 --auth-local=trust
  rm -f "$ROOT/.runtime/pg-password"
fi
PG_PORT="$(node -p 'new URL(process.env.DATABASE_URL).port')"
NODE_BIN="$(command -v node)"
cat > "$HOME/.config/systemd/user/voc-db.service" <<EOF
[Unit]
Description=VOC isolated PostgreSQL
[Service]
Type=forking
ExecStart="$PG_BIN_DIR/pg_ctl" -D "$PG_DATA" -l "$ROOT/logs/postgres.log" -o "-h 127.0.0.1 -p $PG_PORT -k $ROOT/.runtime" -w start
ExecStop="$PG_BIN_DIR/pg_ctl" -D "$PG_DATA" -m fast -w stop
TimeoutStartSec=90
[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now voc-db.service
node --input-type=module <<'JS'
import pg from 'pg';
const url=new URL(process.env.DATABASE_URL); url.pathname='/postgres';
const client=new pg.Client({connectionString:url.toString()});
await client.connect();
if(!(await client.query("SELECT 1 FROM pg_database WHERE datname='voc'")).rowCount)
  await client.query('CREATE DATABASE voc');
await client.end();
JS
run_npm run build
cat > "$HOME/.config/systemd/user/voc.service" <<EOF
[Unit]
Description=VOC complaint platform with MINON 1024
Requires=voc-db.service
After=voc-db.service
[Service]
WorkingDirectory=$ROOT
EnvironmentFile=$ROOT/.env
ExecStart=$NODE_BIN $ROOT/dist/index.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=60
UMask=0077
[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable voc.service
systemctl --user restart voc.service
for i in {1..90}; do
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" > .runtime/health.json; then
    echo "VOC installed: port $PORT; MINON 1024 CPU probe passed. Credentials: $ROOT/.env (mode 600)"
    exit 0
  fi
  sleep 2
done
echo 'VOC health check failed; inspect journalctl --user -u voc.service' >&2
exit 1
