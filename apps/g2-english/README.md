# Even G2 직장 스몰토크 영어공부 앱 (`apps/g2-english`)

> Ref: [Issue #2 — [기획/MVP] Even G2 직장 스몰토크 영어공부 앱 (중급)](https://github.com/hwakasio-beep/For-Mingyu/issues/2)

중급 수준 사용자가 회사 동료와 자연스럽고 친근한 스몰토크를 이어 갈 수 있도록 돕는 **Even G2 (576×288 단색 디스플레이)** 플래시카드 및 실시간 힌트 MVP 뼈대입니다.

## 폴더 구조

```text
apps/g2-english/
├── data/
│   └── smalltalk-expressions.json   # 직장 스몰토크 표현 데이터셋 50개 (카테고리당 10개)
├── scripts/
│   └── validate-dataset.py          # JSON 스키마·개수(50)·길이·시크릿 검사 스크립트
├── src/
│   ├── core/
│   │   ├── flashcard-controller.ts  # 카드 탐색·카테고리 필터·터치(단일/더블탭) 상태 머신
│   │   └── g2-display.ts            # 576×288 디스플레이 상수·단색 팔레트·줄바꿈 유틸
│   ├── types/
│   │   ├── smalltalk.ts             # 표현 데이터셋 및 플래시카드 타입 정의
│   │   └── stt.ts                   # Issue #1 Soniox STT 연동 및 BYOK 힌트 인터페이스
│   ├── ui/
│   │   └── flashcard-view.ts        # 576×288 플래시카드 UI 렌더러 & 시뮬레이터 컨트롤
│   └── index.ts                     # 진입점 및 주요 모듈 export
├── index.html                       # 의존성 없이 바로 열어보는 576×288 G2 시뮬레이터
├── .env.example                     # API 키 플레이스홀더 (실제 키 커밋 금지)
├── .gitignore
├── package.json
└── tsconfig.json
```

## 핵심 UX 원칙 (576×288 단색 디스플레이)

- **1~2줄 이내의 짧은 문장·키워드**만 노출하여 대화 흐름 방해 최소화
- **한 화면에 한 가지 정보**: 자연스러운 표현 1개 + 필요한 최소한의 한국어 뉘앙스
- **터치 한 번(Single Tap)**: 다음 카드로 이동 (약 280ms 디바운스로 더블탭과 구분, 드래그·스크롤 뒤 클릭은 무시)
- **더블탭(Double Tap)**: 화면 닫기 / 대기 모드 전환 (토글 시 복귀). 더블탭 시 싱글 탭은 취소되어 카드가 먼저 넘어가지 않음
- **이어 말하기 표시**: `followUp` 앞의 `[나]`/`[상대]` 태그로 화자 구분 (`[나]`=내가 이어 말하기, `[상대]`=동료의 응답)
- **비교 학습**: 딱딱한 표현(`stiffExpression`) vs 자연스러운 표현(`naturalExpression`) 전환 지원

## 카테고리 구성 (총 50개)

| 카테고리 ID | 한국어 라벨 | 개수 |
| --- | --- | ---: |
| `monday-checkin` | 월요일·안부 | 10 |
| `lunch-coffee` | 점심·커피 | 10 |
| `weekend-hobby` | 주말·취미 | 10 |
| `compliments-reactions` | 칭찬·리액션 | 10 |
| `wrapping-up` | 대화 마무리 | 10 |

## 보안 원칙

- **API 키 하드코딩 금지**: 코드, 데이터셋, 테스트, 문서 어디에도 실제 API 키·토큰·개인정보를 포함하지 않습니다.
- 선택적 실시간 STT(Soniox) 및 LLM 힌트 기능은 **BYOK(사용자 직접 입력)** 방식 또는 `.env.local` 환경 변수로만 주입합니다.

## 검증 명령어

```bash
# JSON 데이터셋 검증 (50개 여부, 스키마, ID 중복, 디스플레이 길이, 시크릿 스캔)
python3 scripts/validate-dataset.py

# TypeScript 타입 체크 및 빌드 (로컬 Node 환경에서 npm install 후)
npm run typecheck
npm run build
```

## 시뮬레이터 미리보기

`index.html`을 브라우저에서 바로 열면 576×288 Even G2 디스플레이 비율의 플래시카드 UI 뼈대를 확인할 수 있습니다.

- `Click / Space / →`: 다음 카드 (Single Tap)
- `←`: 이전 카드
- `Double Click / Esc`: 화면 닫기·복귀 (Double Tap)
- `N`: 한국어 뉘앙스 토글
- `C`: 딱딱한 표현 ↔ 자연스러운 표현 비교 토글
