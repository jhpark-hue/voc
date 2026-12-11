# Ubuntu: isolated VOC installation with MINON 1024

This rootless installer uses the public source and the pinned [MINON release](https://github.com/jhpark-hue/voc/releases/tag/ai-atena-minon-2026.12.10). It downloads `ai-atena-minon-1024.f16.gguf` (1,157,671,168 bytes), checks the release SHA-256, registers `voc-minon-1024:2026.12.10` through Ollama's blob/create APIs, and probes a 1024-dimensional embedding with CPU inference (`num_gpu: 0`). It does not replace existing Ollama model names. MINON is an embedding model, not an answer-generation LLM.

Prerequisites: Linux x86_64, Node.js 22+, npm, Python 3, curl, SHA-256 tools, an accessible Ollama server supporting `/api/embed`, PostgreSQL binaries (`initdb`, `pg_ctl`, `postgres`), and a working systemd user session. Install prerequisites from their official distributions. Sudo is not used. User lingering must already be enabled to start services after reboot without an interactive login. Tested installation target: Ubuntu 26.04.

```sh
git clone https://github.com/jhpark-hue/voc.git
cd voc
PG_BIN_DIR=/path/to/postgres/bin \
MINON_HOST=http://127.0.0.1:11434 \
OLLAMA_HOST=http://127.0.0.1:11434 \
OLLAMA_MODEL=qwen2.5:3b \
bash install-ubuntu.sh --with-minon=1024
```

If npm is installed as a standalone package, set `NPM_CLI=/path/to/npm/bin/npm-cli.js`. Optional first-install ports: `VOC_PORT=5080`, `VOC_PG_PORT=55433`. Confirm they are free. Existing `.env` secrets and configuration are retained on rerun. Keep paths free of spaces for the service unit. Do not run this installer over an unrelated existing installation or existing `voc.service`/`voc-db.service` units. It restarts only these two dedicated services.

The dedicated PostgreSQL cluster lives in `.runtime/postgres` and stores production sessions; application snapshots remain in `data/`. The application listens on all interfaces on port 5080 by default. This installer does not change firewall or TLS configuration. Restrict access according to the deployment network and configure HTTPS before external use.

Bootstrap credentials and encryption keys are generated independently in `.env` (mode 600); obtain `INITIAL_ADMIN_PASSWORD` on the host to sign in as `admin`. Never commit or share this file. Back up `.env`, `data/`, and the dedicated database together. Changing the PII key makes old snapshots unreadable.

```sh
systemctl --user status voc voc-db
curl -fsS http://127.0.0.1:5080/api/health
journalctl --user -u voc.service -n 60
```

Health checks confirm HTTP availability; they do not prove every AICC integration is configured. STT/TTS and telephony require separate services. Answer generation uses the configured Ollama generation model, independently of MINON.

The explicit `MINON_MODEL` setting routes `LocalLLM` single and batch embeddings through MINON and rejects incompatible responses instead of silently mixing vector spaces. Use a fresh data directory for first installation. Existing indexes from other models must be rebuilt before a model change; this installer does not migrate indexes or data. Without `MINON_MODEL`, the original embedding path remains in effect.

Focused checks: `node --import tsx --test server/minon-embedding.test.ts`, `bash -n install-ubuntu.sh scripts/install-minon.sh`.
