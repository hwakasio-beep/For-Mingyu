# Even G2 직장 스몰토크 영어공부 앱 (`apps/g2-english`)

> Ref: [Issue #2 — MVP](https://github.com/hwakasio-beep/For-Mingyu/issues/2) · [Issue #4 — 2단계 실시간 스몰토크 힌트](https://github.com/hwakasio-beep/For-Mingyu/issues/4)

중급 수준 사용자가 회사 동료와 자연스럽고 친근한 스몰토크를 이어 갈 수 있도록 돕는 **Even G2 (576×288 단색 디스플레이)** 플래시카드 + 실시간 힌트(Small-Talk Wingman) 앱입니다.

## 폴더 구조

```text
apps/g2-english/
├── data/
│   └── smalltalk-expressions.json   # 직장 스몰토크 표현 데이터셋 50개 (카테고리당 10개)
├── scripts/
│   └── validate-dataset.py          # JSON 스키마·개수(50)·SDK 핀(0.0.16)·시크릿 스캔
├── src/
│   ├── core/
│   │   ├── flashcard-controller.ts  # 플래시카드 탐색·카테고리 필터·터치 상태 머신
│   │   ├── g2-display.ts            # 576×288 상수·G2_TYPOGRAPHY·280ms 더블탭/10px 드래그 규칙
│   │   └── wingman-engine.ts        # 로컬 키워드 매칭 + 선택적 BYOK LLM 힌트 엔진
│   ├── stt/
│   │   └── soniox-client.ts         # Soniox 실시간 WebSocket STT 클라이언트 + Mock 시나리오 모드
│   ├── types/
│   │   ├── smalltalk.ts             # 표현 데이터셋 및 플래시카드 타입 정의
│   │   └── stt.ts                   # Issue #1 호환 STT / BYOK 인터페이스
│   ├── ui/
│   │   ├── flashcard-view.ts        # 576×288 플래시카드 UI 렌더러
│   │   └── wingman-view.ts          # 576×288 실시간 스몰토크 힌트 UI 렌더러
│   └── index.ts                     # 진입점 및 주요 모듈 export
├── index.html                       # 플래시카드 ↔ 실시간 힌트(Mock STT) 모드 전환 시뮬레이터
├── .env.example                     # API 키 플레이스홀더 (실제 키 커밋 금지)
├── .gitignore
├── package.json                     # @evenrealities/even_hub_sdk: "0.0.16" 고정
└── tsconfig.json
```

## 2단계 핵심 기능 (Issue #4)

1. **Soniox STT 클라이언트 + Mock 모드 (`src/stt/soniox-client.ts`)**
   - `wss://stt-rt.soniox.com/transcribe-websocket`, 16kHz / 16bit LE / 모노 PCM
   - `en` / `ko` 코드스위칭 지원 및 영어 핵심 문장 추출 (`extractEnglishCore`)
   - API 키/마이크 없이도 테스트 가능한 `MockSttClient` 및 7개 직장 스몰토크 시나리오 내장
2. **로컬 매칭 + BYOK Wingman 엔진 (`src/core/wingman-engine.ts`)**
   - 1차(기본, 오프라인/무키): 키워드 매핑 테이블 + 50개 표현 데이터셋 스코어링으로 **2개 추천 세트** 생성
   - 2차(선택, BYOK): 런타임 사용자 입력 키(`apiKey`, `endpointUrl`, `model`)가 있을 때만 호출하며, 실패/타임아웃 시 1차 로컬 추천으로 자동 폴백
3. **576×288 실시간 힌트 뷰 (`src/ui/wingman-view.ts`)**
   - 헤더 14px(`SMALL-TALK HINT · {카테고리}` + `1 / N [LIVE|MOCK]`), 들린 말 1줄 요약(최대 34자), 1번 추천(`>` 28px 강조), 2번 추천(25px 보조), 푸터 13px(`탭: 다음 힌트 · 더블탭: 닫기`)
   - `G2_GESTURE`: **280ms 더블탭 디바운스**, **10px 초과 드래그 무시**
4. **시뮬레이터 모드 전환 (`index.html`)**
   - **플래시카드 모드** ↔ **실시간 힌트(Wingman) 모드** 즉시 전환
   - Mock 자동 재생, 직접 발화 입력 테스트, 선택적 런타임 BYOK 설정(저장소 커밋 없음)

## 보안 원칙

- **API 키 하드코딩 금지**: 코드, 데이터셋, 테스트, 문서 어디에도 실제 API 키·토큰·개인정보를 포함하지 않습니다.
- `@evenrealities/even_hub_sdk`는 **`0.0.16`** 버전을 유지합니다.

## 검증 명령어 (Windows PowerShell 기준)

```powershell
python scripts/validate-dataset.py
npm.cmd install
npm.cmd run typecheck
npm.cmd run build
```
