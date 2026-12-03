#!/usr/bin/env bash

# Read a literal KEY=value entry without sourcing the file or evaluating shell.
safe_env_read() {
    local file="$1" key="$2"
    [[ -f "$file" ]] || return 1
    awk -v key="$key" '
      $0 ~ "^[[:space:]]*" key "=" {
        sub("^[[:space:]]*" key "=", "")
        value=$0
      }
      END { if (value != "") print value; else exit 1 }
    ' "$file"
}

# Create an exclusive, private, no-follow environment backup. The random
# suffix prevents timestamp collisions; legacy exact-timestamp names remain
# readable by the recovery validator.
secure_env_backup() {
    local env_file="$1" kind="$2" stamp backup
    [[ -f "$env_file" && ! -L "$env_file" ]] || return 1
    stamp=$(date +%Y%m%d_%H%M%S)
    backup=$(mktemp "${env_file}.${kind}.${stamp}_XXXXXX") || return 1
    chmod 600 "$backup" || { rm -f "$backup"; return 1; }
    if ! cat "$env_file" >"$backup"; then rm -f "$backup"; return 1; fi
    chmod 600 "$backup" || { rm -f "$backup"; return 1; }
    printf '%s\n' "$backup"
}

valid_pii_key() {
    local value="$1" decoded
    [[ "$value" =~ ^[A-Za-z0-9+/]{43}=$ ]] || return 1
    if command -v openssl >/dev/null 2>&1; then
        decoded=$(printf '%s' "$value" | openssl base64 -d -A 2>/dev/null | wc -c | tr -d ' ')
    elif command -v base64 >/dev/null 2>&1; then
        decoded=$(printf '%s' "$value" | base64 -d 2>/dev/null | wc -c | tr -d ' ')
    else
        return 1
    fi
    [[ "$decoded" = "32" ]]
}

valid_bootstrap_password() {
    local value="$1" lower first remainder
    [[ ${#value} -ge 12 ]] || return 1
    [[ "$value" != "${value#"${value%%[![:space:]]*}"}" ]] && return 1
    [[ "$value" != "${value%"${value##*[![:space:]]}"}" ]] && return 1
    lower=$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]' | tr -d ' _-')
    case "$lower" in
      *replace*|*example*|*changeme*|*password*|*initialpassword*|*qwerty*|0123456789*|1234567890*) return 1 ;;
    esac
    first="${value:0:1}"
    remainder="${value//"$first"/}"
    [[ -z "$remainder" ]] && return 1
    return 0
}

safe_stable_value() {
    local key="$1" value="$2" lower
    [[ -n "$value" ]] || return 1
    [[ "$value" != *'<'* && "$value" != *'>'* ]] || return 1
    lower=$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')
    case "$lower" in
      your_*|replace_*|replace-*|change*|example*|minio_admin|minioadmin|generated-*|*placeholder*|*template*) return 1 ;;
    esac
    if [[ "$key" = INITIAL_ADMIN_PASSWORD || "$key" = INITIAL_DEPARTMENT_PASSWORD ]]; then
        valid_bootstrap_password "$value" || return 1
    fi
    return 0
}

# Preserve only non-public values. On initialized encrypted installations,
# invalid/missing stable values require operator recovery instead of replacement.
stable_value_action() {
    local key="$1" value="$2" data_root="$3" snapshot_status
    if safe_stable_value "$key" "$value"; then
        printf '%s\n' reuse
    elif [[ "${SECURE_ENV_FRESH_INSTALL:-false}" = true ]]; then
        printf '%s\n' generate
    else
        encrypted_snapshot_exists "$data_root"
        snapshot_status=$?
        if [[ "$snapshot_status" = 0 || "$snapshot_status" = 2 ]]; then
            printf '%s\n' recovery-required
            return 2
        fi
        printf '%s\n' generate
    fi
}

stable_value_or_generated() {
    local env_file="$1" key="$2" data_root="$3" generated="$4"
    local existing="" action
    existing=$(safe_env_read "$env_file" "$key" 2>/dev/null || true)
    if ! safe_stable_value "$key" "$existing"; then
        existing=$(stable_value_from_backups "$env_file" "$key" 2>/dev/null || true)
    fi
    action=$(stable_value_action "$key" "$existing" "$data_root") || return $?
    if [[ "$action" = reuse ]]; then
        printf '%s' "$existing"
    else
        printf '%s' "$generated"
    fi
}

# Stop only writers demonstrably belonging to this checkout.  Every probe is
# fail-closed: an unavailable control plane means the caller must not move
# encrypted files.
secure_env_quiesce_project() {
    local project_root="$1" compose_file="${SECURE_ENV_COMPOSE_FILE:-}" service="${SECURE_ENV_SYSTEMD_SERVICE:-}" compose_cmd="${SECURE_ENV_COMPOSE_CMD:-docker compose}"
    local ids pid cwd args comm process_list stopped=0 runtime_cmd
    if [[ -n "$service" ]] && command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$service" 2>/dev/null; then
        if ! systemctl stop "$service" >/dev/null 2>&1 && ! sudo systemctl stop "$service" >/dev/null 2>&1; then
            printf 'failed to stop systemd service: %s\n' "$service" >&2
            return 1
        fi
        if systemctl is-active --quiet "$service" 2>/dev/null; then
            printf 'systemd service is still active: %s\n' "$service" >&2
            return 1
        fi
    fi
    if [[ -n "$compose_file" ]] && command -v "${compose_cmd%% *}" >/dev/null 2>&1; then
        if ids=$($compose_cmd -f "$compose_file" ps -q 2>/dev/null); then
            if [[ -n "$ids" ]] && ! $compose_cmd -f "$compose_file" stop >/dev/null 2>&1; then
                printf 'failed to stop Compose services for: %s\n' "$compose_file" >&2
                return 1
            fi
            if ! ids=$($compose_cmd -f "$compose_file" ps -q 2>/dev/null) || [[ -n "$ids" ]]; then
                printf 'Compose services are still active for: %s\n' "$compose_file" >&2
                return 1
            fi
        else
            # Before .env exists, Compose interpolation can make `compose ps`
            # fail. Query only containers carrying this checkout's Compose
            # working-directory label; never stop unrelated containers.
            case "$compose_cmd" in
                "sudo docker compose"*) runtime_cmd="sudo docker" ;;
                "docker compose"*) runtime_cmd="docker" ;;
                "sudo podman compose"*|"sudo podman-compose"*) runtime_cmd="sudo podman" ;;
                "podman compose"*|"podman-compose"*) runtime_cmd="podman" ;;
                *)
                    printf 'cannot determine container runtime from Compose command: %s\n' "$compose_cmd" >&2
                    return 1
                    ;;
            esac
            if ! ids=$($runtime_cmd ps -q \
                --filter "label=com.docker.compose.project.working_dir=$project_root" 2>/dev/null); then
                printf 'failed to inspect project containers without .env\n' >&2
                return 1
            fi
            if [[ -n "$ids" ]] && ! $runtime_cmd stop $ids >/dev/null 2>&1; then
                printf 'failed to stop project containers without .env\n' >&2
                return 1
            fi
            if ! ids=$($runtime_cmd ps -q \
                --filter "label=com.docker.compose.project.working_dir=$project_root" 2>/dev/null) || [[ -n "$ids" ]]; then
                printf 'project containers are still active without .env\n' >&2
                return 1
            fi
        fi
    fi
    process_list=$(mktemp) || return 1
    if ! ps -eo pid=,comm=,args= >"$process_list" 2>/dev/null; then
        rm -f "$process_list"
        return 1
    fi
    while read -r pid comm args; do
        [[ "$pid" =~ ^[0-9]+$ ]] || continue
        [[ "$pid" != "$$" && "$pid" != "$PPID" ]] || continue
        [[ "$comm" = node || "$comm" = npm* || "$comm" = npx* || "$comm" = tsx* ]] || continue
        if ! cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null); then
            [[ "$args" = *"$project_root"* ]] && {
                printf 'cannot inspect possible project writer process: %s\n' "$pid" >&2
                rm -f "$process_list"
                return 1
            }
            continue
        fi
        [[ "$cwd" = "$project_root" || "$cwd" = "$project_root"/* ]] || continue
        if ! kill "$pid" 2>/dev/null; then
            printf 'failed to stop project writer process: %s\n' "$pid" >&2
            rm -f "$process_list"
            return 1
        fi
        stopped=1
    done <"$process_list"
    rm -f "$process_list"
    if [[ "$stopped" = 1 ]]; then
        sleep 1
        process_list=$(mktemp) || return 1
        if ! ps -eo pid=,comm=,args= >"$process_list" 2>/dev/null; then
            rm -f "$process_list"
            return 1
        fi
        while read -r pid comm args; do
            [[ "$pid" =~ ^[0-9]+$ ]] || continue
            [[ "$comm" = node || "$comm" = npm* || "$comm" = npx* || "$comm" = tsx* ]] || continue
            if ! cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null); then
                [[ "$args" = *"$project_root"* ]] && {
                    printf 'cannot verify possible project writer process: %s\n' "$pid" >&2
                    rm -f "$process_list"
                    return 1
                }
                continue
            fi
            [[ "$cwd" = "$project_root" || "$cwd" = "$project_root"/* ]] || continue
            printf 'project writer process is still active: %s\n' "$pid" >&2
            rm -f "$process_list"
            return 1
        done <"$process_list"
        rm -f "$process_list"
    fi
    return 0
}

# Quarantine encrypted snapshots. Inventory is written by find (with status
# checked) and compared again before and after the move so concurrent writers
# cannot cause a partial "fresh" install.
archive_encrypted_data() {
    local data_root="$1" archive_root parent file relative target inventory inventory2
    local -a files=() moved=()
    [[ -L "$data_root" ]] && {
        printf 'refusing symlinked data root: %s\n' "$data_root" >&2
        return 1
    }
    [[ -d "$data_root" ]] || return 0
    secure_env_quiesce_project "${SECURE_ENV_PROJECT_ROOT:-$(dirname "$data_root")}" || {
        printf 'cannot prove project writers are quiescent\n' >&2
        return 1
    }
    parent=$(dirname "$data_root")
    if [[ -n "${2:-}" ]]; then
        archive_root="$2"
        [[ ! -e "$archive_root" && ! -L "$archive_root" ]] || return 1
        mkdir "$archive_root"
    else
        archive_root=$(mktemp -d -p "$parent" ".$(basename "$data_root").quarantine.XXXXXX") || return 1
    fi
    chmod 700 "$archive_root"
    inventory=$(mktemp) || { rmdir "$archive_root" 2>/dev/null || true; return 1; }
    if ! find "$data_root" \( -type f -o -type l \) \( \( -name 'mem_storage*.json*' ! -name 'mem_storage.initial.json' \) -o -name '*.legacy.enc' \) -print0 >"$inventory" 2>/dev/null; then
        rm -f "$inventory"; rmdir "$archive_root" 2>/dev/null || true; return 1
    fi
    while IFS= read -r -d '' file; do files+=("$file"); done <"$inventory"
    if [[ "${#files[@]}" = 0 ]]; then rm -f "$inventory"; rmdir "$archive_root"; return 0; fi
    inventory2=$(mktemp) || { rm -f "$inventory"; rmdir "$archive_root"; return 1; }
    if ! find "$data_root" \( -type f -o -type l \) \( \( -name 'mem_storage*.json*' ! -name 'mem_storage.initial.json' \) -o -name '*.legacy.enc' \) -print0 >"$inventory2" 2>/dev/null || ! cmp -s "$inventory" "$inventory2"; then
        rm -f "$inventory" "$inventory2"; rmdir "$archive_root"; return 1
    fi
    rm -f "$inventory" "$inventory2"
    for file in "${files[@]}"; do
        [[ -f "$file" && ! -L "$file" ]] || { rm -rf "$archive_root"; return 1; }
        relative="${file#"$data_root"/}"; target="$archive_root/$relative"
        mkdir -p "$(dirname "$target")" || { rm -rf "$archive_root"; return 1; }
        cp -p "$file" "$target" || { printf 'quarantine copy failed; preserved: %s\n' "$archive_root" >&2; return 1; }
        chmod 600 "$target" || { printf 'quarantine permission setup failed; preserved: %s\n' "$archive_root" >&2; return 1; }
    done
    for file in "${files[@]}"; do
        relative="${file#"$data_root"/}"; target="$archive_root/$relative"
        cmp -s "$file" "$target" || { printf 'quarantine verification failed; preserved: %s\n' "$archive_root" >&2; return 1; }
    done
    for file in "${files[@]}"; do
        relative="${file#"$data_root"/}"; target="$archive_root/$relative"
        rm -f "$target" && mv "$file" "$target" || {
            local rollback restore_failed=0
            for rollback in "${moved[@]}"; do
                relative="${rollback#"$data_root"/}"
                mkdir -p "$(dirname "$rollback")"
                if [[ -e "$rollback" || -L "$rollback" ]]; then
                    restore_failed=1
                else
                    mv "$archive_root/$relative" "$rollback" 2>/dev/null || restore_failed=1
                fi
            done
            printf 'quarantine move failed; preserved: %s\n' "$archive_root" >&2
            return 1
        }
        moved+=("$file")
    done
    inventory=$(mktemp) || { printf 'quarantine rescan failed; preserved: %s\n' "$archive_root" >&2; return 1; }
    if ! find "$data_root" \( -type f -o -type l \) \( \( -name 'mem_storage*.json*' ! -name 'mem_storage.initial.json' \) -o -name '*.legacy.enc' \) -print0 >"$inventory" 2>/dev/null; then
        rm -f "$inventory"; printf 'quarantine rescan failed; preserved: %s\n' "$archive_root" >&2; return 1
    fi
    if [[ -s "$inventory" ]]; then
        local restore_failed=0 rollback
        while IFS= read -r -d '' rollback; do :; done <"$inventory"
        for rollback in "${moved[@]}"; do
            relative="${rollback#"$data_root"/}"
            if [[ -e "$rollback" || -L "$rollback" ]]; then
                restore_failed=1
            elif [[ -e "$archive_root/$relative" ]]; then
                mv "$archive_root/$relative" "$rollback" 2>/dev/null || restore_failed=1
            else
                restore_failed=1
            fi
        done
        rm -f "$inventory"
        printf 'encrypted files changed during quarantine; preserved: %s\n' "$archive_root" >&2
        return 1
    fi
    rm -f "$inventory"
    printf '%s\n' "$archive_root"
}

encrypted_snapshot_file() {
    local file="$1"
    [[ -f "$file" ]] || return 1
    grep -aEq '"piiEncryptionVersion"[[:space:]]*:[[:space:]]*[12]|enc:v1:' "$file"
}

encrypted_snapshot_exists() {
    local root="$1" file inventory status
    [[ -L "$root" ]] && return 2
    [[ -d "$root" ]] || return 1
    inventory=$(mktemp) || return 2
    if ! find "$root" \( -type f -o -type l \) \( \( -name 'mem_storage*.json*' ! -name 'mem_storage.initial.json' \) -o -name '*.legacy.enc' \) -print0 >"$inventory" 2>/dev/null; then
        rm -f "$inventory"; return 2
    fi
    while IFS= read -r -d '' file; do
        [[ -L "$file" ]] && { rm -f "$inventory"; return 2; }
        encrypted_snapshot_file "$file"
        status=$?
        [[ "$status" = 0 ]] && { rm -f "$inventory"; return 0; }
        [[ "$status" = 1 ]] || { rm -f "$inventory"; return 2; }
    done <"$inventory"
    rm -f "$inventory"
    return 1
}

# Prints only the action, never the key: reuse, recover, generate, or recovery-required.
pii_key_action() {
    local env_file="$1" data_root="$2" existing=""
    existing=$(safe_env_read "$env_file" PII_ENCRYPTION_KEY 2>/dev/null || true)
    if [[ -n "$existing" ]] && valid_pii_key "$existing"; then
        printf '%s\n' reuse
        return 0
    elif pii_key_from_backups "$env_file" >/dev/null 2>&1; then
        printf '%s\n' recover
        return 0
    else
        encrypted_snapshot_exists "$data_root"
        local snapshot_status=$?
        if [[ "$snapshot_status" = 2 ]]; then
            printf '%s\n' recovery-required
            return 2
        elif [[ "$snapshot_status" = 0 ]]; then
            printf '%s\n' recovery-required
            return 2
        fi
    fi
    printf '%s\n' generate
}

# Return a key only when all valid protected .env backups agree.  Callers must
# capture stdout; this function deliberately never logs or displays the key.
pii_key_from_backups() {
    local env_file="$1" dir candidate value
    local -a keys=()
    dir=$(dirname "$env_file")
    while IFS= read -r -d '' candidate; do
        [[ "$(basename "$candidate")" =~ ^\.env\.(backup|bak)\.[0-9]{8}_[0-9]{6}(_[[:alnum:]]{6})?$ ]] || continue
        [[ -O "$candidate" ]] || continue
        local mode
        mode=$(stat -c '%a' "$candidate" 2>/dev/null || true)
        [[ -n "$mode" && $((8#$mode & 077)) -eq 0 ]] || continue
        value=$(safe_env_read "$candidate" PII_ENCRYPTION_KEY 2>/dev/null || true)
        if [[ -n "$value" ]] && valid_pii_key "$value"; then
            keys+=("$value")
        fi
    done < <(find "$dir" -maxdepth 1 -type f \( -name '.env.backup.*' -o -name '.env.bak.*' \) ! -path "$env_file" -print0 2>/dev/null)
    local key
    for key in "${keys[@]}"; do
        [[ "$key" = "${keys[0]}" ]] || return 1
    done
    [[ "${#keys[@]}" -gt 0 ]] || return 1
    printf '%s\n' "${keys[0]}"
}

# Recover a stable value from backups when the active .env was damaged or
# regenerated. Conflicting values are intentionally rejected.
stable_value_from_backups() {
    local env_file="$1" key="$2" dir candidate value
    local -a values=()
    dir=$(dirname "$env_file")
    while IFS= read -r -d '' candidate; do
        [[ "$(basename "$candidate")" =~ ^\.env\.(backup|bak)\.[0-9]{8}_[0-9]{6}(_[[:alnum:]]{6})?$ ]] || continue
        [[ -O "$candidate" ]] || continue
        local mode
        mode=$(stat -c '%a' "$candidate" 2>/dev/null || true)
        [[ -n "$mode" && $((8#$mode & 077)) -eq 0 ]] || continue
        value=$(safe_env_read "$candidate" "$key" 2>/dev/null || true)
        if safe_stable_value "$key" "$value"; then values+=("$value"); fi
    done < <(find "$dir" -maxdepth 1 -type f \( -name '.env.backup.*' -o -name '.env.bak.*' \) ! -path "$env_file" -print0 2>/dev/null)
    local item
    for item in "${values[@]}"; do [[ "$item" = "${values[0]}" ]] || return 1; done
    [[ "${#values[@]}" -gt 0 ]] || return 1
    printf '%s\n' "${values[0]}"
}