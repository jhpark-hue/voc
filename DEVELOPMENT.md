# VOC local development

## Development machine

These are planning estimates for a single developer and small synthetic datasets, rather than measured requirements.

| Workload | Suggested starting point |
| --- | --- |
| VS Code, web UI and local API | 4 logical CPU threads, 8 GB RAM, and 15 GB free SSD space |
| Browser testing and concurrent development services | 8 logical CPU threads, 16 GB RAM, and 30 GB free SSD space |
| Local models or Python ML experiments | 8+ logical CPU threads, 32 GB RAM, and 50 GB free SSD space to start. Model storage and VRAM depend on the model, quantization, and context length. |

A dedicated GPU is optional for developing the web interface and core API. Use Linux or WSL for the shell commands below.

## Clone and install

```sh
git clone https://github.com/jhpark-hue/voc.git
cd voc
node --version
npm ci
```

Create an untracked `.env` file with values generated for this workspace.

```dotenv
PORT=5000
SESSION_SECRET=
PII_ENCRYPTION_KEY=
APPROVAL_ENCRYPTION_KEY=
INITIAL_ADMIN_PASSWORD=
INITIAL_DEPARTMENT_PASSWORD=
```

- Generate independent random values for `SESSION_SECRET` and `APPROVAL_ENCRYPTION_KEY`.
- `PII_ENCRYPTION_KEY` must be a Base64 encoding of exactly 32 bytes. Generate it with `node -p "require('node:crypto').randomBytes(32).toString('base64')"`.
- Set separate unpredictable bootstrap passwords of at least 12 characters for the administrator and department accounts.
- Keep `.env` and the generated contents of `data/` outside Git. Retain your local encryption key if you intend to read existing encrypted development snapshots.

## Run and verify

```sh
node --env-file=.env --import tsx server/index.ts
```

Open `http://127.0.0.1:5000` and check `http://127.0.0.1:5000/api/health`. The local store initializes on first launch. The health endpoint verifies reachability. For a workflow check, sign in with the generated local administrator account and create a synthetic petition. A live AI response requires separately configured model services.

## Debug in VS Code

Open the clone with `code .`. Create `.vscode/launch.json` locally with this configuration, and start **Debug VOC API** under **Run and Debug**. Stop another local server that is using the port before starting the debugger.

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Debug VOC API",
      "type": "node",
      "request": "launch",
      "runtimeArgs": ["--import", "tsx"],
      "program": "${workspaceFolder}/server/index.ts",
      "cwd": "${workspaceFolder}",
      "envFile": "${workspaceFolder}/.env",
      "env": { "NODE_ENV": "development" },
      "console": "integratedTerminal",
      "skipFiles": ["<node_internals>/**"]
    }
  ]
}
```

## Build and test

```sh
npm run check
npm run build
npm test
```

The build checks the bundled fonts and creates server and web output in `dist/`. The production process uses PostgreSQL for session storage and needs its own `DATABASE_URL` as well as runtime secrets. Review [server/index.prod.ts](server/index.prod.ts) before using the production entry point. A production deployment and live model integrations require separate setup and validation.
