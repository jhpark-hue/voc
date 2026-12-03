# VOC

VOC is a web application for managing petitions and customer feedback. It includes staff workflows for review, routing, and preparing responses, along with AI contact center (AICC) chat features. The public repository contains application source and selected tests. Use synthetic cases when evaluating it locally.

## Main workflows

- Submit and review a petition, classify it, and route it to a responsible department.
- Prepare a response and review the result before use. AI-backed drafting and retrieval depend on configured providers.
- Manage AICC settings, chat sessions, and related operational views.
- Inspect status and activity in the relevant administration screens.

## Architecture

| Layer | Source |
| --- | --- |
| Web UI | `client/` contains the React and Vite application. |
| HTTP and live updates | `server/index.ts`, `server/routes.ts`, and `server/websocket.ts` handle Express startup, API routes, and WebSocket updates. |
| Petition processing | `server/petition-response-routes.ts`, `server/classification-worker.ts`, and `server/ensemble-classifier.ts` cover response and classification paths. |
| AICC | `server/aicc-routes.ts` and `server/aicc-settings.ts` cover chat and settings. |
| Retrieval and models | `server/rag-api.ts`, `server/hybrid-search.ts`, and provider clients in `server/` connect retrieval and model services when configured. |
| Persistence | `server/storage.ts` uses `server/mem-storage.ts` for application state and local snapshots. `server/pii-crypto.ts` handles encryption for selected snapshot fields. The production entry point uses PostgreSQL for sessions. |

A request starts in the web UI, passes through Express, and reaches the relevant workflow and storage implementation. Training assets, deployment configuration, prior account snapshots, and production endpoints are outside this public repository.

## Local development

Use Git, Node.js with npm, and the [local development guide](DEVELOPMENT.md). It covers Linux and WSL setup, workspace-specific secrets, VS Code breakpoints, a first-petition smoke check, and build and test commands.

For basic web and API development with small datasets, start with 4 logical CPU threads, 8 GB RAM, and 15 GB of free SSD space. These are planning estimates. See the [hardware table](DEVELOPMENT.md#development-machine) for browser testing and local inference.

## Contributing

Open an issue describing the behavior and expected result. For larger changes, discuss the design first. Fork the repository, make a focused change on a branch, run the relevant checks, and describe the results in your pull request.

Useful starting points include local startup documentation, synthetic petition fixtures, UI accessibility, and workflow regression tests. Keep credentials, production endpoints and real case data out of issues, commits, and pull requests.

## License

Noncommercial research, education, evaluation, and personal study are permitted. Commercial use requires prior written permission from the copyright holder. See [LICENSE](LICENSE) for terms. Separately licensed third-party assets retain their own terms.
