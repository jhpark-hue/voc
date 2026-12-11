#!/usr/bin/env bash
# Download the pinned release, verify SHA-256, then register an isolated Ollama model.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODEL_DIR="${MINON_MODEL_DIR:-$ROOT/models/minon}"
HOST="${MINON_HOST:-${OLLAMA_HOST:-http://127.0.0.1:11434}}"
HOST="${HOST%/}"
MODEL="${MINON_MODEL:-voc-minon-1024:2026.12.10}"
FILE=ai-atena-minon-1024.f16.gguf
SHA=cd14b8e97ff495246f1b7cb4ddf705d2e388c08f66ed57ae5babbffaf092f7c9
BASE=https://github.com/jhpark-hue/voc/releases/download/ai-atena-minon-2026.12.10
mkdir -p "$MODEL_DIR"
verify() { printf '%s  %s\n' "$SHA" "$1" | sha256sum --check --status; }
if [[ ! -f "$MODEL_DIR/$FILE" ]] || ! verify "$MODEL_DIR/$FILE"; then
  curl --fail --location --retry 3 --connect-timeout 20 --output "$MODEL_DIR/$FILE.part" "$BASE/$FILE"
  verify "$MODEL_DIR/$FILE.part" || { echo 'MINON checksum mismatch' >&2; exit 1; }
  mv "$MODEL_DIR/$FILE.part" "$MODEL_DIR/$FILE"
fi
if ! curl -fsSI --max-time 20 "$HOST/api/blobs/sha256:$SHA" >/dev/null; then
  curl --fail --silent --show-error --max-time 1800 -T "$MODEL_DIR/$FILE" -X POST "$HOST/api/blobs/sha256:$SHA"
fi
export MINON_REGISTER_MODEL="$MODEL" MINON_REGISTER_SHA="$SHA" MINON_REGISTER_FILE="$FILE"
PAYLOAD="$(python3 -c 'import json,os; print(json.dumps({"model":os.environ["MINON_REGISTER_MODEL"],"files":{os.environ["MINON_REGISTER_FILE"]:"sha256:"+os.environ["MINON_REGISTER_SHA"]},"stream":False,"parameters":{"num_gpu":0}}))')"
curl -fsS --max-time 300 -H 'Content-Type: application/json' -d "$PAYLOAD" "$HOST/api/create" |
  python3 -c 'import json,sys; r=json.load(sys.stdin); assert r.get("status")=="success",r; print("MINON 1024 registered and checksum verified")'
export MINON_PROBE_MODEL="$MODEL"
PROBE="$(python3 -c 'import json,os; print(json.dumps({"model":os.environ["MINON_PROBE_MODEL"],"input":["민원 분류 확인"],"truncate":False,"options":{"num_gpu":0}}))')"
curl -fsS --max-time 180 -H 'Content-Type: application/json' -d "$PROBE" "$HOST/api/embed" |
  python3 -c 'import json,sys,math; v=json.load(sys.stdin)["embeddings"]; assert len(v)==1 and len(v[0])==1024 and all(math.isfinite(n) for n in v[0]) and any(v[0]); print("MINON CPU embedding probe: 1024 dimensions OK")'
