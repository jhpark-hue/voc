# VOC · AI 기반 민원처리 시스템

Ubuntu 서버와 **에이아이아테나 MINON 1024차원** 모델의 설치 방법은 [INSTALL.md](INSTALL.md)를 참고하세요. `bash install-ubuntu.sh --with-minon=1024`는 지정된 GitHub 릴리스 모델을 내려받아 SHA-256을 검증하고, 별도 서비스와 데이터베이스로 설치합니다.

VOC는 주식회사 에이아이아테나(AI ATENA)의 민원·고객 의견 처리 프로젝트입니다. 민원 접수부터 검토·분류, 담당 부서 배정과 답변 작성·검토까지의 업무를 연결합니다.

- 민원과 고객 의견의 접수·상태·처리 이력 관리
- 민원 분류, 담당 부서 배정과 답변 초안 검토
- 구성된 검색·모델 서비스를 활용한 RAG 및 AI 답변 작성 지원
- AI 컨택센터(AICC) 상담과 관리자 업무 화면

공개 저장소에는 애플리케이션 소스와 일부 테스트가 포함돼 있습니다. AI 기능은 연계 서비스와 모델 설정에 따라 활용할 수 있습니다.

[AI ATENA 회사 홈페이지](https://www.aiatena.com/) · [공개 프로젝트 소개](https://www.aiatena.com/research/projects/) · [개발 환경 안내](DEVELOPMENT.md)

이용 조건과 상업적 사용 범위는 [LICENSE](LICENSE)를 확인해 주세요.

## English overview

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
