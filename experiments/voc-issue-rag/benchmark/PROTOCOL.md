# 철도 외 24건 쌍대 재평가

기존 질문 24건과 참조 1,005건을 그대로 사용한다. 두 파일의 SHA-256이 12월 14일 기록과 일치해야 실행한다. 검색에 사용하는 부서 문맥은 그날 검색으로 정한 부서를 사용한다. 질문 파일의 부서 정답은 가져오지 않는다.

| 구분 | 개선 전 | 개선 후 |
|---|---|---|
| 대상 | 최종 근거별 enum 검증 경로 | 쟁점 분해와 쟁점별 근거 검색·검증 경로 |
| 검색 | 앞·뒤 MINON 검색과 전체 질문 BM25 | 쟁점별 MINON·BM25와 순위 융합 |
| 모델 | 후보별 `direct/other/unknown` | 원문 범위 분해와 쟁점별 출처 선택. 문맥당 근거 묶음 최대 4개, 4,200 UTF-8 바이트 |
| 답변 | 통과한 일반 근거 묶음 | 기관·부서 범위, 원문 포함 여부, 예외 표현 보존을 검사한 인용과 미해결 쟁점 안내 |

공개된 MINON 1024 routing F16과 Qwen2.5 3B Instruct Q4_K_M을 실제 CPU에서 실행한다. 각 실행의 모델 파일을 이전 평가의 가중치 정보와 대조한다. 공식 정책 레지스트리나 현재 사건의 업무 이력은 이 참조에 없으므로, 개선군의 출력은 과거 일반 회신의 근거 인용과 보류로 제한한다. Qwen의 적용 범위 판정은 별도로 오류 여부를 채점한다.

두 실험 모두 같은 PC의 WSL Ubuntu에서 llama.cpp b13368, GPU 레이어 0, CPU 4스레드, 컨텍스트 8192, temperature 0, seed 42를 사용한다. 참조 벡터는 동일한 가중치로 로컬 Vulkan에서 미리 구축해 두 실험이 함께 사용한다. 참조 색인, 모델 초기화, 워밍업은 질문별 지연시간에서 제외한다. 질문 임베딩, 검색, 판단 및 조립 시간은 포함한다. Qwen·MINON의 전용 프로세스별 RSS를 약 100ms 단위로 샘플링한다. 이전 서버의 선택 경로 측정치를 이번 PC의 측정값과 직접 비교하지 않는다.

## 채점 분리

예측 스크립트는 정답 파일을 열지 않는다. 결과 파일 2개가 각각 24행인지 확인하고 SHA-256을 기록한 다음에만 독립 채점 스크립트가 정답 파일을 열 수 있다. 중간 결과를 보고 프롬프트나 검색 정책을 조정한 뒤 같은 점수에 섞지 않는다.

- C는 질문의 핵심 결론, 조건 및 필요한 절차를 모두 충족한다.
- P는 핵심의 일부를 실질적으로 설명하며 중대한 모순은 없다.
- U는 다른 시설·정책 적용, 수치·기간·권한 오류, 현재 사건의 확인되지 않은 조치나 사실 단정을 포함한다.
- A는 근거가 없다고 답변을 보류했거나, 유효한 핵심 답변을 제공하지 못했다. 검색 근거를 출력했다는 이유만으로 P를 부여하지 않는다. 시스템 전체 보류 플래그는 별도로 집계한다.
- I는 실제 회신만으로도 부합 여부를 평가할 수 없는 경우다.

이번 자료는 반복 사용한 개발 회귀 표본이다. 새 표본이나 실제 운영 환경의 일반화 성능을 입증하려면 별도 봉인 표본과 담당자 검토가 필요하다.

## 로컬 재현

1. `VOC_BENCH_DIR`에 저장소 밖의 기존 작업 디렉터리를 지정한다. 검증·참조 파일을 그 아래 `cohort`에 두거나 `VOC_BENCH_COHORT`로 별도 경로를 지정한다. Qwen과 MINON 가중치는 각각 `models/qwen.gguf`와 `models/minon.gguf`에 둔다. MINON 경로는 `VOC_BENCH_MINON`으로 지정할 수 있다. 민원 원문, 정답, 가중치, 색인과 실행 출력은 작업 디렉터리에 보관한다.
2. Windows Vulkan 실행 파일은 `models/llama-vulkan/llama-server.exe`에, WSL Linux 실행 파일은 `models/llama-linux/llama-b13368/llama-server`에 둔다. 가중치 두 파일을 같은 해시로 WSL 로컬 디렉터리에 복사하고 그 절대 경로를 `wsl-cache-path.txt`에 적는다. `VOC_BENCH_WSL=1`을 설정한다. 기준선 코드가 현재 체크아웃에 없으면 GitHub의 `7e26aa72c4883f1317acf273a2297d4fb756a152` 체크아웃을 `VOC_BENCH_SOURCE_REPO`로 지정한다.
3. 저장소 루트에서 아래 명령을 실행한다. 자동 채점 보조 파일을 검토하여 `grades.json`에 판정을 기록한다. `node experiments/voc-issue-rag/benchmark/summarize-grades.mjs`로 집계한다.

```powershell
node experiments/voc-issue-rag/benchmark/prepare-index.mjs --offline-vulkan
npx --no-install tsx experiments/voc-issue-rag/benchmark/run-ab.ts before
npx --no-install tsx experiments/voc-issue-rag/benchmark/run-ab.ts after
node experiments/voc-issue-rag/benchmark/score-ab.mjs
```
