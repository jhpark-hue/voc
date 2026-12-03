# AICC 브라우저 회귀 검사

```bash
npm ci
npx playwright install --with-deps chromium firefox webkit
npm run test:aicc-layout
```

Replit처럼 시스템 Chromium이 제공되는 환경에서는:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/repl/tools/bin/chromium npm run test:aicc-layout
```

이 경로 설정만으로 Firefox·WebKit이나 그 시스템 라이브러리가 설치되지는
않는다. Nix 라이브러리를 사용하는 실행 환경에서 WebKit이
`Could not create EGL display`로 종료되면, 같은 Mesa 배포본의
`__EGL_VENDOR_LIBRARY_FILENAMES`(EGL vendor JSON)와
`LIBGL_DRIVERS_PATH`(`lib/dri`)를 함께 지정하고
`LIBGL_ALWAYS_SOFTWARE=1`로 소프트웨어 렌더링을 사용한다.
서로 다른 Mesa 버전을 섞지 않는다. 해당 경로는 환경마다 달라 설정 파일에
고정하지 않는다. 라이브러리가 실제로 설치되어 있어도 Playwright의
`ldconfig` 기반 사전 검사가 `libGLESv2.so.2`/`libx264.so`를 찾지 못하는
경우가 있다. 이 경우에만 로컬 실행에서
`PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`을 사용할 수 있으며,
실제 브라우저 실행과 아래 회귀 검사는 생략하지 않는다. 기본 설정은 이
우회를 활성화하지 않는다.

실제 앱의 `/aicc/settings`와 CSS·폰트·관리자 경로 보호를 Chromium,
Firefox, WebKit(Safari 계열 엔진)에서 렌더링한다. WebKit 검사는 실제
macOS/iOS Safari 기기 검사를 대체하지 않는다. 별도의 Vite 서버(5173)를
자동으로 시작하고 종료한다. 세 엔진이 기본 실행 대상이며, 설치되지 않은
엔진을 조용히 건너뛰지 않는다. Chromium 경로 재정의는 Chromium에만 적용된다.
`.github/workflows/aicc-layout.yml`도 세 엔진과 시스템 의존성을 모두
설치한 뒤 전체 검사를 실행하고, 성공 여부와 관계없이 보고서를 업로드한다.
백엔드·실제 저장소는 시작하지 않으며 모든 API는 브라우저 안에서 명시적으로
대체한다. `/api/auth/me`의 관리자 응답으로 인증된 클라이언트 상태를 구성한다.
따라서 이 검사는 실제 로그인·서버 세션의 통합 검사가 아니다. 미인증 및
일반 사용자에게 관리자 화면이 보이지 않는지도 별도로 확인한다.
허용되지 않은 API 호출·쓰기 요청·브라우저 JavaScript 오류는 실패로 처리한다.

## 대기 상담 시작 중복 방지

`assignment-save.spec.ts`는 `/aicc/chat`에서 상담별 저장 응답을 검사 코드가
해제할 때까지 보류한다. 버튼·카드 각각을 첫 진입으로 사용한 연속 클릭에서
PATCH와 성공 안내가 한 번뿐인지, 저장 중인 카드·버튼만 잠기는지,
저장 실패 후 재시도가 가능한지, 다른 대기 상담은 독립적으로 시작할 수 있는지
확인한다. 인증·상담 조회·메시지·배정 저장·WebSocket은 명시적인 격리 응답으로
대체하며 실제 상담 데이터나 알림 서버에 접근하지 않는다. 성공 안내는 현재
화면에 남은 개수뿐 아니라 생성된 안내 요소의 누적 개수로 검사한다.

```bash
npm run test:aicc-layout -- assignment-save.spec.ts --project=chromium
```

시스템 Chromium을 사용할 경우 위에서 설명한 실행 파일 환경변수를 함께
지정한다. 이 검사는 서버의 실제 배정 저장·고객 알림이나 로그인 통합 검사를
대체하지 않는다.

## 저장 성공 후 채팅 연결 실패와 재연결

`connection-save.spec.ts`는 새 세션 생성(POST)과 대기 상담 배정(PATCH)에
토큰 발급 실패(503) 또는 저장 완료 후 소켓 종료를 각각 주입한다.
대기 상담은 현재 토큰 요청이 배정 PATCH보다 먼저 실행되므로 토큰 실패
후에도 배정이 저장되는 경로를 검사하고, 새 세션은 POST 성공 후 토큰
실패를 검사한다. 소켓 종료는 두 경로 모두 저장·목록 갱신 후 발생시킨다.
저장된 카드가 시작 버튼 없이 유지되고 저장 실패 안내가 나오지 않는지,
기존 카드 선택으로 재연결해 메시지를 전송할 수 있는지 확인한다.
재연결 및 연결된 카드 재선택 후에도 최초 POST/PATCH 한 번만 허용한다.
순간적으로 사라지는 실패 안내도 누적 관찰하며 모든 API·소켓은 격리한다.

같은 파일의 이력 조회 시나리오는 새 세션·대기 상담 각각에서 소켓 복구 후
메시지 GET만 실패시킨다. 연결됨·메시지 입력 가능 상태와 별개로 이력 조회
실패 안내 및 재조회 버튼이 표시되고, 기존 대화는 남아 있어야 한다.
재조회 실패 후에도 안내가 유지되며, 성공하면 안내가 사라지고 누락된 이력과
조회 도중 수신한 실시간 메시지가 중복 없이 표시되는지 확인한다.
재조회 대기 중 버튼 잠금과 연속 클릭 차단, 추가 토큰·소켓·POST/PATCH 요청이
없음도 검사하며 실패 안내 화면을 보고서에 첨부한다.

```bash
npm run test:aicc-layout -- connection-save.spec.ts --project=chromium
```

같은 파일은 **이미 배정된 카드**의 토큰 응답 지연·소켓 CONNECTING 상태도
각각 유지한 채 카드를 다섯 번 더 선택한다. 토큰 요청·소켓 생성·join이
한 번인지, 지연 중 전송이 비활성인지, 연결 성공 후 메시지가 전달되는지
확인한다. 각 단계의 실패 후 재선택으로 정상 재연결되는지도 검사하며,
이 경로에서는 POST/PATCH 배정 쓰기가 한 번도 없어야 한다.
토큰 요청은 브라우저의 fetch 호출과 격리 라우트 양쪽에서 센다.
소켓 지연은 실제 네트워크 연결을 늦추는 대신 Playwright의 격리 소켓 위에서
open 이벤트와 readyState를 제어한다. 따라서 실제 서버의 핸드셰이크 검사는
아니며, 연결 대기 상태에서의 클라이언트 중복 방지 검사다.

두 개의 이미 배정된 상담을 사용하는 검사에서는 첫 상담의 토큰 또는 소켓
연결을 계속 보류한 상태에서 두 번째 상담이 연결·join·메시지 전송을 완료해야
한다. 첫 상담 반복 선택, 연결 실패, 재시도 성공 후에도 두 번째 상담이
동일한 소켓으로 전송하는지 확인한다. 재연결된 첫 상담의 전송 소켓도 구분하며
토큰·소켓·join 개수와 배정 POST/PATCH가 전혀 없음을 검사한다.

## 통계 카드 배치

375·419·420·767·768·820·1024·1279·1280·1440px에서 일반 수치와 긴
수치를 각각 검사한다. 기대 열 수(1/2/4/8)는 CSS 클래스가 아니라 실제 카드의
행 좌표 및 계산된 grid 열 수로 판정한다. 카드 간 겹침, 카드의 grid/섹션/화면
이탈, 텍스트 조각의 카드 이탈, 스크롤 넘침, 조상 요소의 잘림, 값·단위·라벨
겹침을 실제 좌표로 검사한다. 긴 수치가 DOM에서 축약되지 않았는지도 확인한다.

픽셀 기준 이미지의 운영체제별 안티앨리어싱 차이 대신 위 좌표 조건이 자동
실패 기준이다. 모바일·태블릿·데스크톱 대표 폭의 일반/긴 수치 스크린샷 6개를
엔진별로 HTML 보고서에 첨부한다(총 18개). 모든 수치·폭 조합의 카드와
텍스트 조각 좌표도 JSON으로 첨부한다. 실패한 검사는 별도 좌표 진단을 남긴다.
별도의 이미지 기준 갱신으로 실패를 덮지 않는다.
검출기 자체도 잘못된 8열, 줄바꿈 제거, 단위 겹침, 텍스트 자르기를
주입해 실제로 찾아내는지 확인한다.

## 200% 글자 크기 확대

`today-stats.spec.ts`는 375×812·820×1180·1440×1000에서 일반/긴 수치를
각각 **200% 글자 크기**로 별도 검사한다. Chromium·Firefox·WebKit 모두
지원하는 네이티브 CSS `font-size` 확대를 사용한다. `enlarge-text.ts`가
전체 문서 HTML 요소의 원래 계산된 글자 크기를 먼저 수집한 뒤 각각 두 배의
px 크기로 적용한다. 상속에 따른 중복 확대를 피하고 고정 px인 통계 라벨
12→24px, 값 28→56px, 단위 13→26px도 빠짐없이 확대한다.
이는 사용자 글자 크기 스타일을 적용하는 **텍스트 전용 확대**이며, 브라우저
메뉴의 페이지 줌이나 모바일 핀치 줌을 자동 조작하는 검사는 아니다.
루트 글자 크기만 변경하거나 CSS `transform`, 기기 픽셀 배율 변경으로 확대를
흉내 내지 않는다. 나머지 실제 앱 CSS(폭·여백·줄바꿈·overflow)는 유지한다.

확대 전후 viewport가 같고 모든 라벨·값·단위의 계산된 글자 크기가 정확히
두 배이며 실제 텍스트 조각 높이도 증가했는지 확인해 무효한 확대를 차단한다.
원래 값과 `초`·`분`·`%`·`/ 5` 전체 문자열을 확인하고 기존 좌표 기반
잘림·겹침·화면 이탈 판정을 그대로 적용한다. 세로로 길어진 통계는 스크롤로
읽을 수 있으므로 한 화면에 모두 들어갈 것을 요구하지 않는다.
100%에서는 통과하지만 200%에서는 글자를 자르는 고정 높이를 주입하는 대조
검사도 포함한다. 확대 전후 좌표·글자 크기 JSON과 확대된 통계 섹션 스크린샷
18개(세 엔진 × 세 화면 × 두 수치)를 보고서에 추가한다. 기존 인증 API
고정·실제 경로 보호를 유지하며 실제 로그인 통합 검사는 포함하지 않는다.

결과: `generated-artifacts/aicc-layout/` (Git 및 배포 제외).

## 150%·200% 브라우저 페이지 줌

`page-zoom.spec.ts`는 위 텍스트 전용 검사와 **별개**다.
`chromium-page-zoom` 프로젝트에서 Manifest V3 검사 전용 확장의
`chrome.tabs.setZoom(1.5)` 또는 `chrome.tabs.setZoom(2)`를 호출한다. `automatic`/`per-tab` 모드는 브라우저가
직접 페이지 전체를 확대하고 CSS viewport·미디어 쿼리·카드 배치를 다시
계산한다. 확장은 content script를 주입하지 않으며 실제 앱 CSS·폰트와
기존 관리자 인증 API 고정·쓰기 차단을 그대로 사용한다.
실제 로그인·서버 세션 통합 검사는 아니다.

| 엔진 | 실제 페이지 줌 자동 검사 지원 |
| --- | --- |
| Chromium | 지원. 확장을 로드한 headless `chromium` 채널의 persistent context 및 네이티브 tab zoom API 사용 |
| Firefox | 현재 설치된 Playwright 공개 API로 full page zoom을 제어할 수 없어 미지원. 내부 Juggler 프로토콜에 의존하지 않음 |
| WebKit | 현재 설치된 Playwright 공개 API로 page zoom을 제어할 수 없어 미지원. 내부 Playwright 프로토콜을 직접 호출하지 않음 |

Firefox·WebKit의 기존 배치/텍스트 확대 검사는 계속 실행되지만, 이를 페이지
줌 통과로 보고하지 않는다. 별도 프로젝트의 `testMatch`로 Chromium 페이지
줌 44건(기존 26건 + 150% 경계 18건)을 배정하며, 다른 엔진에는 가짜 성공이나 조건부 skip을 추가하지 않는다.
공개 공통 페이지 줌 API가 없어 확장 지원이 필요하다.
브랜드 Chrome·Edge는 확장 sideload 플래그를 지원하지 않을 수 있으므로
Playwright의 Chromium을 사용한다. 시스템 Chromium 경로 재정의도 가능하지만
확장을 로드하지 못하면 실패하며 다른 확대 방식으로 대체하지 않는다.

검사별로 임시 프로필을 새로 만들어 origin별 줌 설정이 다른 검사로 유출되지
않게 한다. 100% 정상 배치를 확인한 뒤 **같은 외부 viewport**에서 200%로
확대한다. 일반/긴 수치 각각 다음 열 전환을 검사한다.

| 외부 화면 폭 | 확대 후 CSS 폭(약) | 100% → 200% 열 수 |
| --- | --- | --- |
| 375px | 187.5px | 1 → 1 |
| 820px | 410px | 4 → 1 |
| 1440px | 720px | 8 → 2 |
| 1920px | 960px | 8 → 4 |

200% CSS breakpoint 경계는 각 목표 CSS 폭의 두 배인 외부 폭으로 설정해,
확대 후 직전·정확한 경계·직후를 각각 검사한다.

| CSS breakpoint | 확대 후 CSS 폭 | 고정 외부 폭 | 열 수 |
| --- | --- | --- | --- |
| 420px | 419 / 420 / 421px | 838 / 840 / 842px | 1 / 2 / 2 |
| 768px | 767 / 768 / 769px | 1534 / 1536 / 1538px | 2 / 4 / 4 |
| 1280px | 1279 / 1280 / 1281px | 2558 / 2560 / 2562px | 4 / 8 / 8 |

150%에서도 일반/긴 수치 각각 동일한 세 경계의 직전·정확한 경계·직후를
검사한다. 외부 폭은 `floor(목표 CSS 폭 × 1.5)`로 정수화한다.

| CSS breakpoint | 목표 CSS 폭 | 150% 고정 외부 폭 | 열 수 |
| --- | --- | --- | --- |
| 420px | 419 / 420 / 421px | 628 / 630 / 631px | 1 / 2 / 2 |
| 768px | 767 / 768 / 769px | 1150 / 1152 / 1153px | 2 / 4 / 4 |
| 1280px | 1279 / 1280 / 1281px | 1918 / 1920 / 1921px | 4 / 8 / 8 |

150%의 경계 전후 실제 CSS 폭은 목표보다 약 0.333px 작다.
정수로 보고되는 `innerWidth`는 외부 폭/배율과 1px 이내인지 확인하고,
`visualViewport.width`는 소수점 폭과 일치하는지 확인한다.
미디어 쿼리 기대값은 반올림된 `innerWidth`가 아닌 외부 폭/배율로 계산한다.
정확한 경계에서는 `innerWidth`도 경계 값과 정확히 일치해야 한다.

브라우저 보고 줌 배율 1.5 또는 2, CSS viewport 폭·높이의 배율 역수
변화(정수 반올림 오차 1px), DPR의 배율만큼 증가,
`visualViewport.scale === 1`, 420/768/1280px 미디어 쿼리 결과와
실제·계산된 grid 열 수를 확인한다. 따라서 무효한 줌이나 레이아웃을 바꾸지
않는 핀치 줌은 통과하지 않는다. CSS `zoom`/`transform`,
`deviceScaleFactor` 변경이나 viewport를 절반으로 설정하는 대체는 쓰지 않는다.
텍스트 확대와 달리 계산된 CSS 글자 크기는 그대로여야 한다.
8개 값 및 `초`·`분`·`%`·`/ 5` 전체 문자열, 카드/글자 잘림·겹침·화면
이탈은 기존 좌표 검사기로 확인한다. 세로 스크롤은 허용한다.
페이지 전체의 다른 설정 영역이나 줌 상태의 클릭 좌표 정확성은 이 검사의
대상이 아니며, 모바일 핀치 줌·실제 기기 메뉴 조작·Safari 검사를 대체하지 않는다.

일반/긴 수치 각각의 경계 검사도 전체 수치·단위, 미디어 쿼리 상태, 실제 열
전환과 잘림을 확인한다. 확대 전후 좌표·줌 상태 JSON과 확대된 통계 섹션
스크린샷을 보고서에 첨부한다(경계 36개, 반복 확대·복원 16개).
경계 JSON에는 배율·목표 폭·실제 기대 소수점 폭·외부 폭도 포함한다.
실패 시 기존 설정의 스크린샷·trace와
실패 좌표 진단을 남긴다.
기본 전체 명령과 CI에 이 프로젝트가 포함된다. 이 검사만 실행하려면:

```bash
npm run test:aicc-layout -- --project=chromium-page-zoom
# Replit 시스템 Chromium을 쓸 경우:
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/repl/tools/bin/chromium \
  npm run test:aicc-layout -- --project=chromium-page-zoom
```

조사 근거:
[Playwright 확장 지원](https://playwright.dev/docs/chrome-extensions),
[Chrome tabs.setZoom 및 ZoomSettings](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-setZoom),
[공통 브라우저 줌 API 요청과 엔진별 한계](https://github.com/microsoft/playwright/issues/2497).

## 200% 글자 크기의 통계 오류 및 복구

```bash
npm run test:aicc-recovery
# 시스템 Chromium만 사용하는 경우
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/repl/tools/bin/chromium npm run test:aicc-recovery -- --project=chromium
```

`statistics-recovery.spec.ts`는 375×812·820×1180·1440×1000에서 최초 조회
실패와 이전 통계가 있는 재조회 실패를 각각 검사한다. 일반 배율 복구 검사가
아니라 `enlarge-text.ts`의 실제 글자 크기 두 배 확대 상태가 대상이다.
오류 제목·설명·재시도·오래된 데이터 설명·조회 시각의 전체 문자열과 글자
크기 및 실제 텍스트 조각 높이를 확인한다. 좌표 판정은 기존 카드 검사처럼
1px 오차를 허용하고 실제 글자·클리핑 조상·겹침·수평 화면 이탈을 검사하며,
세로 스크롤과 잘리지 않은 글자의 줄 상자 밖 돌출은 허용한다.
고정 높이 잘림·설명 겹침·재시도 화면 이탈을 주입한 대조 검사도 포함한다.

전용 설정 `playwright.aicc-recovery.config.ts`는 실제 React·React Query·AICC
라우터·Passport를 격리된 메모리 저장소와 함께 실행한다. 브라우저에서는
인증 API(`/api/auth/me`)만 고정한다. 실패→성공 또는 성공→실패→성공은
테스트 서버의 저장소에서 발생시키고 실제 통계 HTTP 응답 순서도 확인한다.
이전 통계는 페이지를 다시 열지 않고 동일한 쿼리를 갱신해 유지한다.
이 서버는 업무 저장소·외부 서비스·운영 데이터에 접근하지 않는다.
테스트 전용 시나리오 설정 경로는 `NODE_ENV=test` 서버에서
`AICC_STATISTICS_RECOVERY=1`인 경우에만 활성화되고 로그인 세션이 필요하다.
서버 시퀀스가 섞이지 않도록 이 검사만 단일 worker로 실행한다.

확대된 재시도 버튼의 가림 여부와 화면 내 위치를 확인한 뒤 강제하지 않은
실제 클릭으로 복구한다. 오류·경고·조회 시각이 사라지고 새 수치 84 및
8개 카드의 전체 값·단위가 표시되는지 확인한다. React 상태 변경으로
새로 생긴 요소도 200%로 검사하도록 이전 확대 스타일을 복원한 뒤 새 상태의
원래 크기를 수집해 재확대한다. 살아남은 요소를 중복 확대하지 않는다.
앱의 폭·높이·여백·overflow·줄바꿈은 바꾸지 않는다.

세 엔진 모두 기본 실행 대상이며 CI에서도 실행한다. 인증된 화면의 실제
로그인 통합 검사나 운영 서버 검증을 대체하지 않는다. 상태별 JSON 좌표와
확대 스크린샷, 실패 스크린샷·trace 및 HTML 보고서는
`generated-artifacts/aicc-recovery/`에 저장한다(Git 및 배포 제외).

실패 시 스크린샷과 trace가 남는다. 보고서 열기:

```bash
npx playwright show-report generated-artifacts/aicc-layout/report
```

특정 엔진만 빠르게 확인하려면 다음처럼 실행한다. 전체 검증은 위의
`npm run test:aicc-layout` 명령을 사용한다.

```bash
npm run test:aicc-layout -- --project=firefox
npm run test:aicc-layout -- --project=webkit
```
