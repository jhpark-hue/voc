# VOC local development

Use this guide to run the public VOC source on one development machine, debug the Express API, and verify the core petition workflow with synthetic data.

## Development machine

These are planning estimates for a single developer and small synthetic datasets, rather than measured requirements.

| Workload | Suggested starting point | Comfortable setup |
| --- | --- | --- |
| VS Code, web UI, and local API | 4 logical CPU threads, 8 GB RAM, 15 GB free SSD space | 8 threads, 16 GB RAM, 25 GB free SSD space |
| Browser tests and concurrent development services | 8 threads, 16 GB RAM, 30 GB free SSD space | 8+ threads, 32 GB RAM, 50 GB free SSD space |
| Local inference or Python ML experiments | 8+ threads, 32 GB RAM, 50 GB free SSD space before large model downloads | 64 GB RAM or more for larger experiments. Size GPU memory and model storage for the model, quantization, and context length. |

A dedicated GPU is optional for developing the web interface and core API. On Windows, use WSL for server startup. Clone in the Linux filesystem and open VS Code from the WSL shell with `code .`. Install Node.js and run `npm ci` in the same environment as the server. See [VS Code with WSL](https://code.visualstudio.com/docs/remote/wsl).

## Clone and install

```sh
git clone https://github.com/jhpark-hue/voc.git
cd voc
node --version
npm ci
```

Install Git, Node.js, and npm before cloning. Node.js 24 was used for the public source build checks. Create an untracked `.env` file in the repository root and fill the blank values.

```dotenv
PORT=5000
NODE_ENV=development
SESSION_SECRET=
PII_ENCRYPTION_KEY=
APPROVAL_ENCRYPTION_KEY=
INITIAL_ADMIN_PASSWORD=
INITIAL_DEPARTMENT_PASSWORD=
```

- Generate independent random values for `SESSION_SECRET` and `APPROVAL_ENCRYPTION_KEY`.
- For a one-time local random value, run `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Run it separately for each value you generate.
- `PII_ENCRYPTION_KEY` must be a Base64 encoding of exactly 32 bytes. Generate it with `node -p "require('node:crypto').randomBytes(32).toString('base64')"`.
- Set separate unpredictable bootstrap passwords of at least 12 characters for the administrator and department accounts.
- Keep `.env` and the generated contents of `data/` outside Git. Retain your local encryption key if you intend to read existing encrypted development snapshots.

## Run and verify

```sh
node --env-file=.env --import tsx server/index.ts
```

1. Open `http://127.0.0.1:5000`. The development entry point serves the web UI and API together, so one terminal is enough.
2. Run `curl -fsS http://127.0.0.1:5000/api/health` in a second terminal. Expect HTTP 200 and JSON with `"status": "healthy"`. This route checks that the API process responds.
3. In a fresh local workspace, sign in as `admin` using the value you assigned to `INITIAL_ADMIN_PASSWORD`. Create a synthetic petition, then open its detail screen to confirm the saved record can be retrieved.
4. Stop the process with **Ctrl+C** and restart it to check that the synthetic record persists. Keep the same `PII_ENCRYPTION_KEY` between restarts.

The development store uses local snapshots in `data/` and does not need PostgreSQL for this exercise. A live AI response requires separately configured model services.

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

Set a breakpoint in `server/routes.ts` on the health route and request `/api/health` to confirm the debugger is attached. For a petition or AICC workflow, follow the route into `server/petition-response-routes.ts` or `server/aicc-routes.ts`. For UI work, use the browser developer tools with the Vite development server running. See [VS Code Node.js debugging](https://code.visualstudio.com/docs/nodejs/nodejs-debugging).

## Build and test

```sh
npm run check
npm run build
npm test
```

For focused checks after changing one area:

```sh
npm run test:petition-rag
npm run test:aicc-public-settings
npm run test:security
```

The build verifies font assets and writes the server bundle to `dist/index.js` and web assets to `dist/public/`. To try the production entry point locally, provide a separate development PostgreSQL database for session storage, set its `DATABASE_URL` in your local `.env`, and run `NODE_ENV=production node --env-file=.env dist/index.js` from Linux or WSL. The production session store may create its session table. Review [server/index.prod.ts](server/index.prod.ts) before deploying. Validate live model and infrastructure integrations separately.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Startup reports a required setting is missing | Verify that the command loaded the repository's `.env`. A new snapshot needs both bootstrap passwords. |
| PII encryption or snapshot read fails | Confirm that `PII_ENCRYPTION_KEY` decodes to 32 bytes and matches the key used for the existing snapshot. |
| `EADDRINUSE` or `listen ENOTSUP` | Stop the duplicate local instance or change `PORT`. If the socket rejects `reusePort` on native Windows, run the server in WSL. |
| Web UI loads but an AI feature fails | Check the relevant provider settings and reachability independently of the API health route. |
