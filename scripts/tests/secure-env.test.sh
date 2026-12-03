#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/secure-env.sh
source "$ROOT/scripts/lib/secure-env.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/data"
key='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
printf 'PII_ENCRYPTION_KEY=%s\n' "$key" > "$tmp/.env"
[[ "$(pii_key_action "$tmp/.env" "$tmp/data")" = reuse ]]
valid_bootstrap_password 'a9f3c7e1b5d8a2f6'
! valid_bootstrap_password 'aaaaaaaaaaaa'
cat > "$tmp/template.env" <<'EOF'
SESSION_SECRET=your_32_character_random_session_secret
LICENSE_SECRET=replace_with_license_secret
DB_PASSWORD=change_me
MINIO_ROOT_USER=minio_admin
MINIO_ROOT_PASSWORD=<generated-minio-password>
INITIAL_ADMIN_PASSWORD=example_initial_password
INITIAL_DEPARTMENT_PASSWORD=
EOF
for name in SESSION_SECRET LICENSE_SECRET DB_PASSWORD MINIO_ROOT_USER MINIO_ROOT_PASSWORD INITIAL_ADMIN_PASSWORD INITIAL_DEPARTMENT_PASSWORD; do
  value=$(safe_env_read "$tmp/template.env" "$name" 2>/dev/null || true)
  [[ "$(stable_value_action "$name" "$value" "$tmp/data")" = generate ]]
done
genuine='a9f3c7e1b5d8a2f6'
[[ "$(stable_value_action SESSION_SECRET "$genuine" "$tmp/data")" = reuse ]]
rm "$tmp/.env"
[[ "$(pii_key_action "$tmp/.env" "$tmp/data")" = generate ]]
printf '{"piiEncryptionVersion":2,"users":[]}\n' > "$tmp/data/mem_storage.json"
set +e
action=$(pii_key_action "$tmp/.env" "$tmp/data")
status=$?
set -e
[[ "$status" = 2 && "$action" = recovery-required ]]
[[ ! -e "$tmp/.env" ]]
backup="$tmp/.env.backup.20240101_010203"
printf 'PII_ENCRYPTION_KEY=%s\nSESSION_SECRET=stable-secret-value\n' "$key" > "$backup"
chmod 600 "$backup"
[[ "$(pii_key_from_backups "$tmp/.env")" = "$key" ]]
printf 'PII_ENCRYPTION_KEY=BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=\n' > "$tmp/.env.bak.20240102_010203"
chmod 600 "$tmp/.env.bak.20240102_010203"
! pii_key_from_backups "$tmp/.env"
rm "$tmp/.env.bak.20240102_010203"
cp "$backup" "$tmp/.env.production"
[[ "$(pii_key_from_backups "$tmp/.env")" = "$key" ]]
chmod 644 "$backup"
! pii_key_from_backups "$tmp/.env"
chmod 600 "$backup"
printf 'other-key\n' > "$tmp/data/nested.legacy.enc"
printf '{"users":[]}\n' > "$tmp/data/mem_storage.initial.json"
mkdir "$tmp/fixture"
cp "$tmp/data/mem_storage.json" "$tmp/fixture/mem_storage.json"
cp "$tmp/data/nested.legacy.enc" "$tmp/fixture/nested.legacy.enc"
archive=$(archive_encrypted_data "$tmp/data")
[[ -n "$archive" && -d "$archive" && "$(stat -c %a "$archive")" = 700 ]]
[[ ! -e "$tmp/data/mem_storage.json" && ! -e "$tmp/data/nested.legacy.enc" ]]
[[ -f "$tmp/data/mem_storage.initial.json" ]]
[[ ! -e "$archive/mem_storage.initial.json" ]]
cmp "$archive/mem_storage.json" "$tmp/fixture/mem_storage.json"
cmp "$archive/nested.legacy.enc" "$tmp/fixture/nested.legacy.enc"

# Snapshot traversal uncertainty must never be interpreted as a clean install.
mkdir "$tmp/failing-bin"
cat >"$tmp/failing-bin/find" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
chmod 700 "$tmp/failing-bin/find"
set +e
PATH="$tmp/failing-bin:$PATH" encrypted_snapshot_exists "$tmp/data"
status=$?
set -e
[[ "$status" = 2 ]]

# Symlinked data roots and active snapshot paths are uncertain, never fresh.
mkdir "$tmp/linked-target"
printf '{"piiEncryptionVersion":2}\n' >"$tmp/linked-target/mem_storage.json"
ln -s "$tmp/linked-target" "$tmp/linked-data"
set +e
encrypted_snapshot_exists "$tmp/linked-data"
status=$?
set -e
[[ "$status" = 2 ]]
! archive_encrypted_data "$tmp/linked-data"
mkdir "$tmp/symlink-file-data"
ln -s "$tmp/linked-target/mem_storage.json" "$tmp/symlink-file-data/mem_storage.json"
set +e
encrypted_snapshot_exists "$tmp/symlink-file-data"
status=$?
set -e
[[ "$status" = 2 ]]
! archive_encrypted_data "$tmp/symlink-file-data"

# Environment backups reject symlink sources and are private, unique copies.
printf 'PII_ENCRYPTION_KEY=%s\n' "$key" >"$tmp/source.env"
chmod 600 "$tmp/source.env"
ln -s "$tmp/source.env" "$tmp/source-link.env"
! secure_env_backup "$tmp/source-link.env" backup
env_backup_one=$(secure_env_backup "$tmp/source.env" backup)
env_backup_two=$(secure_env_backup "$tmp/source.env" backup)
[[ "$env_backup_one" != "$env_backup_two" ]]
[[ "$(stat -c %a "$env_backup_one")" = 600 ]]
cmp "$tmp/source.env" "$env_backup_one"

# Compose quiescence stops the project, not a container ID passed as a service.
mkdir "$tmp/compose-project" "$tmp/compose-bin"
touch "$tmp/compose-project/compose.yml" "$tmp/compose-running"
cat >"$tmp/compose-bin/compose-shim" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$COMPOSE_TEST_LOG"
case " $* " in
  *" ps -q "*)
    [[ -f "$COMPOSE_TEST_STATE" ]] && printf 'container-id-123\n'
    ;;
  *" stop "*)
    rm -f "$COMPOSE_TEST_STATE"
    ;;
esac
exit 0
EOF
chmod 700 "$tmp/compose-bin/compose-shim"
export COMPOSE_TEST_LOG="$tmp/compose.log"
export COMPOSE_TEST_STATE="$tmp/compose-running"
SECURE_ENV_COMPOSE_FILE="$tmp/compose-project/compose.yml"
SECURE_ENV_COMPOSE_CMD="$tmp/compose-bin/compose-shim"
SECURE_ENV_SYSTEMD_SERVICE=""
secure_env_quiesce_project "$tmp/compose-project"
grep -q ' stop$' "$COMPOSE_TEST_LOG"
! grep -q 'stop container-id-123' "$COMPOSE_TEST_LOG"

# If Compose cannot parse an incomplete .env, use only this checkout's
# Compose working-directory label through the underlying runtime.
mkdir "$tmp/runtime-bin"
touch "$tmp/runtime-running"
cat >"$tmp/runtime-bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$RUNTIME_TEST_LOG"
if [[ "${1:-}" = compose ]]; then
  exit 1
fi
case " $* " in
  *" ps -q "*"label=com.docker.compose.project.working_dir=$RUNTIME_TEST_ROOT"*)
    [[ -f "$RUNTIME_TEST_STATE" ]] && printf 'runtime-container-123\n'
    ;;
  *" stop runtime-container-123 "*)
    rm -f "$RUNTIME_TEST_STATE"
    ;;
esac
exit 0
EOF
chmod 700 "$tmp/runtime-bin/docker"
export RUNTIME_TEST_LOG="$tmp/runtime.log"
export RUNTIME_TEST_ROOT="$tmp/compose-project"
export RUNTIME_TEST_STATE="$tmp/runtime-running"
PATH="$tmp/runtime-bin:$PATH"
SECURE_ENV_COMPOSE_CMD="docker compose"
secure_env_quiesce_project "$tmp/compose-project"
grep -q 'stop runtime-container-123' "$RUNTIME_TEST_LOG"
! test -e "$RUNTIME_TEST_STATE"

# A normal project-root Node writer is found by cwd even without the root in argv.
unset SECURE_ENV_COMPOSE_FILE SECURE_ENV_COMPOSE_CMD
mkdir "$tmp/node-project"
(
  cd "$tmp/node-project"
  exec node -e 'setInterval(() => {}, 1000)'
) &
writer_pid=$!
sleep 0.2
secure_env_quiesce_project "$tmp/node-project"
! kill -0 "$writer_pid" 2>/dev/null
wait "$writer_pid" 2>/dev/null || true

printf 'secure env regression tests passed\n'