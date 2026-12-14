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


## 관리자 AI/ML 및 문서 RAG

- 임베딩 가중치 재학습 API는 미구현 상태를 HTTP 501로 반환합니다. 검색 벡터 등록은 기존 모델로 임베딩을 계산하는 작업이며 가중치 학습이 아닙니다. 모델 학습 메뉴의 가상 Epoch·진행률·등록 건수 표시는 제거했습니다.
- LSTM 서버 학습은 Python의 TensorFlow·NumPy·scikit-learn과 학습 스크립트 준비 여부를 검사합니다. 준비되지 않으면 시작 성공을 응답하지 않습니다. 서버 실행은 CPU로 제한하고 실제 프로세스 종료를 이력에 반영합니다. 학습 결과 모델의 검증·등록은 별도 절차입니다.
- 정확도 측정은 등록된 최신 정답지를 사용합니다. **현재 모델 재분류**는 정답 부서를 입력에 넣지 않고 고정 표본 100건을 운영 분류 파이프라인에 전달합니다(API 최대 500건). 중복 질문과 서로 충돌하는 정답은 제외합니다. 검색·학습 데이터와 중복될 수 있어 일반화 정확도나 외부 전수 비교와 구분해야 합니다.
- **저장된 배정 평가**는 민원번호 또는 고유한 제목·내용으로 정답지를 연결합니다. 미일치·중복 후보·형식 오류 행은 분모에서 제외하고 기록합니다. 모델명, 평가 방법, 정답지 식별값과 부서별 결과를 이력에 보존하며 반복 실행을 학습 전후 비교로 표시하지 않습니다.
- 환경설정 RAG 등록은 PDF(50MB), CSV·XLSX(20MB)를 지원합니다. 표의 첫 데이터 행은 중복·빈 값 없는 열 이름이어야 합니다. 최대 데이터 10,000행, 추출 본문 10MB를 지원하고 XLSX는 최대 200열, 표시된 모든 시트를 처리합니다. 숨김 시트는 제외하고 수식은 저장된 계산값만 읽습니다. 구형 XLS는 XLSX로 변환해야 하며 이미지 PDF에는 별도 OCR이 필요합니다.
- CSV의 UTF-8·CP949, XLSX의 시트명·행 번호를 보존합니다. Milvus가 없는 배포에서는 문서 벡터를 `data/rag_document_vectors.jsonl`에 원자적으로 저장하고 동일한 모델·차원으로 복원하여 검색합니다. 모델을 변경하거나 Milvus 저장소로 전환할 때에는 문서를 새 구성에 재등록해야 합니다.
- 검증: `npm run check`, `npm run test:aiml-rag`, `npm test`, `npm run build`. 표 파서, 로컬 문서 저장·필터·재시작, 정답지 채점과 정답 유출 방지 회귀 테스트를 포함합니다.

### MINON 부서 분류

공개 모델 비교: [2026-12-14 BGE 행정·Gemma 후보와 MINON·Qwen의 CPU 비교 평가](docs/evaluations/2026-12-14-public-model-comparison.md). 동일 질문으로 분류·실제 회신 정합성·처리 시간·메모리를 비교한 예비 평가이며, 전수 평가와 구분합니다.

답변 생성 개선: [철도 외 첨부 민원 데이터와 Qwen 근거 선택 평가](docs/evaluations/2026-12-14-qwen-grounding-improvement.md). 기본 답변은 일반 안내 근거 ID를 선택한 뒤 서버가 원문을 조립합니다. 근거가 부족하면 보류하며, 보류율과 실제 회신 부합률을 구분합니다.

후속 검증: [RAG 검색·정책 묶음·CPU 근거별 선택 실험](docs/evaluations/2026-12-14-rag-retrieval-followup.md). 동일 철도 외 24건과 CSV 12건 부분집합을 비교합니다. 검증 정답은 검색에서 제외했으며, 실패한 후보 확대·불리언 판정과 공식 자료 보강 실험도 구분합니다. 품질 기준을 통과하지 못한 실험 경로는 기본 비활성화입니다.

평가 기록: [2026-12-12 MINON 부서 분류·답변 생성 속도 및 정합성 예비 평가](docs/evaluations/2026-12-12-minon-answer-performance.md). 동일 표본의 수정 전후 결과와 전수 평가 미완료 범위, 지표의 한계를 구분해 기록했습니다.

CPU의 토큰 제한 대응은 [단계별 답변 생성 기술 검증](docs/evaluations/2026-12-12-cpu-staged-generation.md)을 참고하세요. 인사·요지·근거별 답변·법령 출처를 조립하는 선택 기능이며 기본값은 비활성화입니다. 합성 CPU 검사에서 기존 방식보다 느려 전수 배치의 기본 방식으로 전환하지 않았습니다.

`MINON_MODEL`이 설정된 경로는 `minon-distance-knn-v1`을 사용합니다. 정답지나 회신 문장을 입력에 넣지 않고 질문의 1024차원 임베딩으로 상위 30개 사례를 검색합니다. 분류에서는 키워드 가산점 없는 원시 코사인 유사도를 사용하고, 동일 제목·본문 중복과 후보 내 부서가 상충하는 동일 질문을 제외한 뒤 가까운 5개 질문에 역제곱 거리 가중 투표를 적용합니다. 키워드 점수를 확률처럼 취급하여 벡터 결과를 덮어쓰던 단계는 MINON 경로에서 사용하지 않습니다. 답변 근거 검색은 별도 경로를 유지합니다.

반환되는 `confidence`는 보정된 정답 확률이 아닌 근거 점수입니다. 근거가 약하거나 표가 경합하면 `needsReview`와 설명을 반환합니다. 유사 부서 후보만으로 복합민원을 확정하지 않으며, 검색·모델 오류에는 임의 기본 부서를 반환하지 않습니다. 평가 이력에는 분류 로직 버전과 고정 표본 해시를 함께 기록합니다. 기존 저장 배정을 일괄 수정하거나 검색 색인에 평가 정답을 추가하지 않습니다. 검색 자료와 같은 질문으로 측정한 정확도는 새 민원에 대한 일반화 성능이 아니며, 운영 승인에는 중복이 제거된 별도 검증 데이터가 필요합니다.

### 민원 연관 관계 그래프

부서 또는 키워드를 선택하면 그래프 아래에서 실제 관련 민원을 최신순으로 10건씩 조회합니다. 제목을 선택하면 상세 화면이 새 탭으로 열려 분석 화면을 유지합니다. 목록 API는 관리자 인증을 요구하며 민원번호·제목·담당 부서·상태·접수일만 반환합니다. 부서는 주 담당 부서 기준으로 임시저장을 제외하고, 키워드는 그래프의 최대 500건 추출 표본에 실제 포함된 민원을 중복 없이 표시합니다. 키워드 언급 횟수와 관련 민원 건수는 다를 수 있습니다. 그래프 생성 후 데이터가 바뀌거나 조회 기준이 만료되면 새로고침을 안내하여 그래프와 목록의 불일치를 방지합니다.

통계 대시보드의 민원 연관 분석에서 항목 검색, 유형·최소 관계 점수 필터, 선택 항목의 연결만 보기, 관계·항목 상세, 확대·전체 보기·배치 초기화를 제공합니다. 노드는 키보드 Enter/Space로 선택·해제하고 Escape로 선택을 해제할 수 있습니다. D3에 별도 복사본을 전달해 API 캐시를 변경하지 않으며, 항목 선택만으로 배치를 다시 계산하지 않습니다.

그래프는 개별 민원 사이의 유사도가 아닌 부서·키워드·처리 단계 등의 집계 관계입니다. 선 굵기와 0~1 관계 점수는 서버 집계 규칙이며 정확도·확률·인과관계가 아닙니다. 민원 키워드 추출은 최대 500건이며 다른 집계와 범위가 다를 수 있습니다. 표시되는 부서명은 저장 데이터 기준입니다. 검증은 `npm run check`, `npm run test:knowledge-graph`, `npm run build`로 수행합니다.
