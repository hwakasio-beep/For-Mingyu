# Even G2 직장 스몰토크 영어공부 앱 (`apps/g2-english`)

> Ref: [Issue #2 — MVP](https://github.com/hwakasio-beep/For-Mingyu/issues/2) · [Issue #4 — 2단계 실시간 스몰토크 힌트](https://github.com/hwakasio-beep/For-Mingyu/issues/4)

중급 수준 사용자가 회사 동료와 자연스럽고 친근한 스몰토크를 이어 갈 수 있도록 돕는 **Even G2 (576×288 단색 디스플레이)** 플래시카드 + 실시간 힌트(Small-Talk Wingman) 앱입니다.

## 범위 구분: `index.html`은 독립 Mock 데모, `src/`는 프로덕션 라이브러리

- **`index.html` — Standalone Mock 데모 (외부 네트워크·API 키 0개)**: 브라우저에서 파일을 바로 열어 플래시카드와 실시간 힌트 UI를 체험하는 단일 파일 시뮬레이터입니다. TypeScript 모듈을 import하지 않고, 7개 Mock 발화 시나리오와 로컬 힌트 규칙을 인라인으로 미러링합니다(엔진과 동일한 단어 경계 매칭·부정문 가드·최소 점수 임계값·카테고리 일치 규칙). **Soniox 실시간 STT나 외부 LLM BYOK 호출은 이 페이지에서 실행되지 않습니다.**
- **`src/` — 프로덕션 TypeScript SDK/라이브러리**: `SonioxSttClient`(실시간 WebSocket STT), `MockSttClient`, `WingmanEngine`(로컬 매칭 + 선택적 BYOK LLM 훅), 576×288 뷰(`mountG2FlashcardView`, `mountG2WingmanView`), 공통 수동 더블탭 헬퍼(`attachManualTapGesture`)를 제공합니다. 실제 앱/호스트에 연결할 때는 이 모듈을 import합니다.

## 폴더 구조

```text
apps/g2-english/
├── data/
│   └── smalltalk-expressions.json   # 직장 스몰토크 표현 데이터셋 50개 (카테고리당 10개, followUp [나]/[상대] 태그)
├── scripts/
│   └── validate-dataset.py          # JSON 스키마·개수(50)·SDK 핀(0.0.16)·시크릿 스캔
├── src/
│   ├── core/
│   │   ├── flashcard-controller.ts  # 플래시카드 탐색·카테고리 필터·터치 상태 머신
│   │   ├── g2-display.ts            # 576×288 상수·G2_TYPOGRAPHY·팔레트(#89a887 muted)·280ms/10px 규칙
│   │   └── wingman-engine.ts        # 로컬 단어경계 매칭 + 선택적 BYOK LLM 힌트 엔진(https 강제·스키마 검증)
│   ├── stt/
│   │   └── soniox-client.ts         # Soniox 실시간 WebSocket STT 클라이언트 + Mock 시나리오 모드
│   ├── types/
│   │   ├── smalltalk.ts             # 표현 데이터셋 및 플래시카드 타입 정의
│   │   └── stt.ts                   # Issue #1 호환 STT / BYOK / 오류 이벤트 인터페이스
│   ├── ui/
│   │   ├── flashcard-view.ts        # 576×288 플래시카드 UI 렌더러
│   │   ├── tap-gesture.ts           # 수동 타임스탬프/타이머 더블탭 판별 공통 헬퍼(280ms, 10px 드래그 무시)
│   │   └── wingman-view.ts          # 576×288 실시간 스몰토크 힌트 UI 렌더러(1번 추천 2줄 허용)
│   └── index.ts                     # 진입점 및 주요 모듈 export
├── index.html                       # Standalone Mock 데모 시뮬레이터 (외부 네트워크·키 없음, .ehpk 진입점)
├── app.json                         # Even Hub 매니페스트 (package_id: com.formingyu.g2english)
├── vite.config.ts                   # index.html → dist/ 빌드 설정 (base: './')
├── .env.example                     # API 키 플레이스홀더 (실제 키 커밋 금지)
├── .gitignore
├── package.json                     # @evenrealities/even_hub_sdk: "0.0.16" 고정
└── tsconfig.json
```

## 2단계 핵심 기능 (Issue #4)

1. **Soniox STT 클라이언트 + Mock 모드 (`src/stt/soniox-client.ts`)**
   - `wss://stt-rt.soniox.com/transcribe-websocket`, 16kHz / 16bit LE / 모노 PCM
   - `en` / `ko` 코드스위칭 지원 및 영어 핵심 문장 추출 (`extractEnglishCore`)
   - 서버 오류 프레임(`error_code` / `error_type` / `error_message`)과 예기치 않은 `finished: true`를 `onError`로 노출하고, 연결 타임아웃(`connectTimeoutMs`, 기본 **10초**) 또는 조기 오류 시 `connect()`를 reject
   - 토큰 누적: `is_final: true` 토큰은 누적하고, 매 프레임 다시 오는 비확정(non-final) 꼬리 구간만 교체. 꼬리가 비면 발화 전체를 `isFinal: true`로 한 번 내보내고 버퍼를 초기화(중복·누락 없음)
   - 소켓 identity 가드(`if (this.socket !== ws) return;`)로 재연결 직후 옛 소켓의 `close`/`message`가 새 소켓을 덮어쓰지 않음
   - `disconnect()`는 열린 소켓에 Soniox 종료 표시(빈 텍스트 프레임 `""`)를 best-effort로 보낸 뒤 닫고 타이머를 정리
   - API 키/마이크 없이 테스트 가능한 `MockSttClient` 및 7개 직장 스몰토크 시나리오 내장
2. **로컬 매칭 + BYOK Wingman 엔진 (`src/core/wingman-engine.ts`)**
   - 1차(기본, 오프라인/무키): 키워드·데이터셋 모두 **단어 경계 매칭**(`\b...\b`)이라 `great`→`eat`, `team`→`tea`, `photo`→`hot`, `recall`→`call` 오탐이 없음
   - 최소 부정문 가드(`don't want`, `no thanks`, `not interested` 등)로 `"I don't want coffee"`에 `"Count me in!"`을 추천하지 않음
   - 최소 점수 임계값(`MIN_LOCAL_SCORE = 3`) 미달인 무관한 발화는 안전한 중립 폴백 세트로 이동
   - 모든 추천 쌍은 같은 카테고리 id·라벨의 표현 2개로 구성
   - 2차(선택, BYOK): 런타임 사용자 입력 키(`apiKey`, `endpointUrl`, `model`)가 있을 때만 호출
     - `endpointUrl`은 **`https:`만 허용**하고 선택적 `allowedHosts`(정확한 호스트명 일치)로 제한. `http:`/`javascript:` 등은 거부하고 로컬 폴백
     - `timeoutMs`는 **1000–15000ms**로 클램프(기본 2500ms)
     - 응답은 직접 JSON(`{ hints: [...] }`, 기존 `{ suggestions: [...] }` 호환)과 OpenAI 호환 `choices[0].message.content`(JSON 문자열 safe parse) 모두 지원
     - `category`는 5개 enum만 허용, `expression` ≤ 60자·`koreanNuance` ≤ 50자(trim), 두 힌트의 카테고리 일치를 검증. 검증/네트워크/타임아웃 오류 시 키·원문 발화를 로그에 남기지 않고 로컬 추천으로 폴백
3. **576×288 실시간 힌트 뷰 (`src/ui/wingman-view.ts`)**
   - 헤더 14px(`SMALL-TALK HINT · {카테고리}` + `1 / N [LIVE|MOCK]`), 들린 말 1줄 요약(최대 34자), 1번 추천(`>` 28px 강조, **최대 2줄 자동 줄바꿈**), 2번 추천(25px 보조), 푸터 13px(`탭: 다음 힌트 · 더블탭: 닫기`)
   - 보조 텍스트(muted) 색상을 `#627560` → **`#89a887`**로 밝혀 근검정 렌즈에서 13–16px 가독성 확보
   - 수동 더블탭 헬퍼(`src/ui/tap-gesture.ts`, `index.html` 동일 로직): 단일 탭은 **280ms** 대기 후 실행, 280ms 내 두 번째 탭은 대기 타이머를 취소하고 **더블탭만 실행**(단일 탭 선실행 없음), **10px 초과** 포인터 이동은 드래그로 무시, 네이티브 `dblclick`은 `preventDefault()`만 수행
4. **시뮬레이터 모드 전환 (`index.html`, Standalone Mock 데모)**
   - **플래시카드 모드** ↔ **실시간 힌트(Wingman) 모드** 즉시 전환
   - Mock 자동 재생, 직접 발화 입력 테스트(로컬 규칙만 실행, 외부 네트워크·키 없음)

## 보안·개인정보 원칙

- **API 키 하드코딩 금지**: 코드, 데이터셋, 테스트, 문서 어디에도 실제 API 키·토큰·개인정보를 포함하지 않습니다.
- **브라우저 BYOK에는 Soniox 임시 키(temporary key) 권장**: 브라우저에 입력한 키는 클라이언트 측에서 다뤄지므로 장기 키 대신 Soniox 콘솔에서 단기·제한용 임시 키를 발급해 쓰고, `localStorage` 등에 저장하지 마세요(세션 메모리만 사용). 키는 URL이 아닌 `wss://` 첫 메시지로만 전송하며 로그에 남기지 않습니다.
- **외부 LLM BYOK 고지**: `WingmanEngine`의 BYOK를 켜면 **상대방이 말한 발화(transcript)가 사용자가 지정한 외부 LLM 제공자 서버로 전송**됩니다. 상대방 음성이 외부로 나간다는 점을 사용자에게 알리고 동의를 받은 경우에만 사용하세요. 이 앱의 기본 로컬 모드와 `index.html` Mock 데모는 외부 전송이 전혀 없습니다.
- `@evenrealities/even_hub_sdk`는 **`0.0.16`** 버전을 유지합니다.

## Even Hub `.ehpk` 패키징 & CI

[![G2 English CI](https://github.com/hwakasio-beep/For-Mingyu/actions/workflows/g2-english-ci.yml/badge.svg)](https://github.com/hwakasio-beep/For-Mingyu/actions/workflows/g2-english-ci.yml)

- **매니페스트 (`app.json`)**: `package_id`는 `com.formingyu.g2english`, `edition`은 `202601`, `min_sdk_version`은 `0.0.16`, `entrypoint`는 `index.html`입니다. 권한은 `g2-microphone`과 `network`(Soniox STT 도메인 `https://stt-rt.soniox.com`, `wss://stt-rt.soniox.com`만 허용), 지원 언어는 `ko`, `en`입니다.
- **`npm run build`**: `tsc --noEmit` 타입 검사 후 Vite(`vite.config.ts`, `base: './'`)가 `index.html`을 `dist/`로 빌드합니다. **패키징되는 앱은 여전히 Standalone Mock 데모(`index.html`)이며, Soniox 실시간 STT나 외부 LLM 호출은 실행되지 않습니다.**
- **`npm run pack`**: `npm run build` 후 `evenhub pack app.json dist -o g2-english.ehpk --sdk-ver 0.0.16`으로 `apps/g2-english/g2-english.ehpk`를 만듭니다. 생성된 `*.ehpk`는 `.gitignore`로 커밋에서 제외됩니다.
- **`npm run build:lib`**: `src/` TypeScript 라이브러리를 `dist/`로 컴파일(`tsc`)합니다.
- **CI (`.github/workflows/g2-english-ci.yml`)**: `main` 푸시와 PR(`apps/g2-english/**`, 워크플로 파일 변경 시)에서 Node 22 / Python 3.12로 데이터셋 검증(시크릿 스캔 포함) → `npm install --no-package-lock` → `typecheck` → `build` → `pack`을 실행합니다.
- **요구 사항**: Node `>=22.13.0` (Vite 8, `@evenrealities/evenhub-cli` 0.3.1 기준).

## 검증 명령어

Linux/macOS:

```bash
python3 scripts/validate-dataset.py
npm install --no-package-lock
npm run typecheck
npm run build
npm run pack
```

Windows PowerShell:

```powershell
python scripts/validate-dataset.py
npm.cmd install --no-package-lock
npm.cmd run typecheck
npm.cmd run build
npm.cmd run pack
```
