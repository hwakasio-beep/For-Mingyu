# JAVIS (Even G2 Presentation & Conversation Assistant)

Even G2 스마트 글래스(576×288 단색 그린 OLED)를 위한 발표 텔레프롬프터 및 실시간 대화 어시스턴트 앱입니다.

## 주요 기능

### 1. 발표 모드 (Presentation Mode — 영어 전용)
- **576×288 OLED 디스플레이 최적화**: 현재 3줄(크게, bright) + 다음 1줄(연하게, interim preview) = 총 4줄 레이아웃 (영문 34~38자 기준 단어 단위 자동 줄바꿈)
- **실물 G2 안경 렌즈 출력**: 앱 시작 시 `createStartUpPageContainer`로 576×288 전체 화면 텍스트 컨테이너(`javis-main`)를 1회 생성하고, 발표·Q&A·대화 화면이 바뀔 때마다 `textContainerUpgrade`로 4줄 프레임을 전송합니다(동일 프레임 중복 제거 + 120ms 스로틀. 일반 브라우저처럼 Even App 브리지가 없으면 조용히 무시)
- **대본 컨텍스트 사전 로드 (1회)**: 발표 시작 시 대본을 Gemini 컨텍스트에 1회 미리 로드하여 저지연 Q&A 유지
- **돌발 질문 감지 & Q&A 전체화면 오버레이**:
  - 돌발 영어 질문 감지 시 대본을 가리는 전체화면 4줄 레이아웃: 상단 2줄 = 한글 질문 전체 (`Q. ...`) + 하단 2줄 = 영어 추천 답변 전체 (`A. ...`) — 단어 단위 자동 줄바꿈으로 안경 화면에서 잘림 0
  - 질문이 3줄 필요한 아주 긴 경우에도 질문 3줄(`Q.` 0~2행) + 답변 1줄(`A.` 3행)로 답변이 잘리지 않음
  - **대본 내 질문**: 대본 사실에 근거한 정확한 영어 추천 답변 (최대 2줄)
  - **업무 지식 보강**: 불러온 업무 지식(`.txt`/`.md`)에 답이 있으면 대본 밖 질문도 일반 폴백 대신 지식에 근거한 영어 답변
  - **대본 외 질문**: 내용을 지어내지(hallucination) 않고 정중하게 받아치는 안전 폴백 (`Good question — let me follow up after the talk.`)
  - **자동 닫기**: Page Pro Max 다음(`next`)을 누르면 즉시 닫히고 이전과 정확히 같은 대본 페이지로 복귀, 그대로 두면 12초 후 자동 숨김
- **Page Pro Max 리모컨 (발표 전용)**:
  - 휠 스크롤 / 페이지 넘김 / 방향키 1틱 = 정확히 1페이지
  - 디바운스 쿨다운: 민감 180ms / 보통 280ms(기본) / 둔감 420ms
  - `e.repeat` 연속 입력 무시, 텍스트 입력 영역(input/textarea) 타이핑 보호
  - 볼륨 키(`VolumeUp`/`VolumeDown`) best-effort 후크

### 2. 대화 모드 (Conversation Mode — en / ja / zh ↔ ko)
- **2줄 롤링 STT (자동 줄바꿈)**: 최신 2줄(원문+번역)만 유지. 확정(`isFinal: true`)은 밝게, 진행 중(interim)은 연하게 표시. 추천 답변이 없을 때는 원문 0~1행·번역 2~3행으로 각 최대 2줄까지 줄바꿈해 문장 전체를 안경에 표시(잘림 0), 추천 답변이 있으면 원문·번역 각 1줄(0~1행) + 추천 답변 2줄(2~3행)
- **깜빡임 방지 (latest-confirmed-question lock)**: 연속 발화 중에는 가장 마지막 확정 의문문 1개 기준으로만 답변 2줄 유지 (평서문이 이어져도 답변이 흔들리지 않음)
- **의문문에만 추천 답변 표시**:
  - 영어(`en`) 질문: 짧은 영어 추천 답변 2줄 (한글 부제 없음)
  - 일본어(`ja`)·중국어(`zh`) 질문: 바로 소리 내어 따라 읽을 수 있는 한글 발음 표기 2줄 (긍정 1줄 / 조율·거절 1줄, 예: `하잇, 다이죠부데스` / `스미마셍, 무리데스`)
  - 평서문: 추천 답변 미표시 (번역 텍스트만 깔끔하게 표시)
- **최근 5문장 문맥 반영**: 확정된 최근 5턴(원문+번역)을 링 버퍼에 보관해 Gemini 추천 답변 프롬프트에 전달 (`"Yeah, that works?"` 같은 짧은 후속 질문도 문맥으로 해석)
- **한국어(`ko`) 발화 제외**: 사용자 본인의 한국어 발화는 기록만 하고 추천 답변 생성을 트리거하지 않음
- **5초 자동 숨김**: 마지막 의문문 이후 평서문만 이어지면 5초 뒤 추천 답변 2줄 자동 숨김 (새 추천 답변이 도착하면 이전 타이머는 해제)
- **폰 컴패니언 스크롤 대화 기록**: 최근 확정 50줄(원문+번역)을 스크롤 목록으로 표시 (메모리 전용, 저장 안 함, `지우기` 또는 정지 시 삭제)
- 대화 모드에서는 Page Pro Max 리모컨 입력이 비활성화되어 오동작 0건

### 3. 공용 업무 지식 (Work Knowledge — 발표·대화 공용)
- **다중 파일 불러오기**: `📚 업무 지식 (.txt / .md)` 카드는 발표·대화 모드 양쪽에서 항상 표시되며, `📄 파일 불러오기 (여러 개)`로 `.txt` / `.md` / `text/plain` 파일을 한번에 여러 개 불러옴
- **메모리 전용 (저장 안 함)**: 업무 지식은 앱 메모리에만 보관되며 localStorage·서버에 저장되지 않음. 안경 화면(576×288)에는 표시되지 않고 Q&A 답변 근거로만 사용
- **제한**: 파일당 1MB · 최대 10개 · 합계 120,000자 (초과 시 한국어 안내). 같은 파일명을 다시 불러오면 교체됨. 불러온 목록에서 `×`로 한 파일 삭제, `전체 지우기`로 모두 삭제
- **온디바이스 관련 구간 선택**: 질문 키워드(한글·영문 화이트스페이스/바이그램 매칭)로 모든 파일의 문단을 채점해 가장 관련 있는 구간(최대 12,000자)만 Gemini 답변 프롬프트에 전달 (네트워크 호출 없음)
- **공용 적용**: 같은 업무 지식 저장소가 발표 모드 Q&A와 대화 모드 추천 답변에 모두 전달됨

- **Gemini 답변 안정화**: `maxOutputTokens 1024` + 모델별 `thinkingConfig`(Gemini 2.5 Flash/Flash-Lite는 `thinkingBudget: 0`으로 내부 사고 끄기, 2.5 Pro는 생략, Gemini 3.x는 `thinkingLevel: 'low'`). `candidates` 누락·빈 `parts`·잘린 JSON 등 비정상 응답은 안전한 한국어 오류로 처리하고 각 모드 폴백으로 복귀
- **API 키 자동 저장**: 키 입력란에 입력·붙여넣기만 해도 디바운스 후 바로 localStorage에 저장(비밀번호 마스킹 유지), STT 엔진 버튼을 바꾸면 시작 버튼 문구도 즉시 갱신

### 4. 음성 스트리밍 & 실시간 번역
- **G2 글래스 마이크 (16kHz / 16-bit LE / Mono PCM)**: `audioControl(true)` 호출 전 `createStartUpPageContainer`(576×288 텍스트 컨테이너)를 1회 생성. PCM 청크는 `byteOffset`~`byteLength` 범위만 정확히 슬라이싱해 전송(서브어레이의 불필요한 버퍼 바이트 차단)
- **Soniox STT 스트리밍**: `stt-rt-v6` 모델, `['soniox-api-key', key]` 서브프로토콜, 실시간 원문 + 번역 스트리밍
- **Deepgram STT 스트리밍**: `nova-3` 모델, `language` 힌트를 모드/선택 언어에 맞게 항상 전달(발표 `en`, 대화 `multi`, 명시 언어 예: `ja`·`zh`·`ko` 우선), 번역은 확정(`is_final`) 문장만 Gemini 빠른 번역 경로로 연결 (interim은 번역 호출 0회, 늦게 도착한 이전 응답은 폐기)
- **지수 백오프 자동 재연결**: 500ms → 1000ms → 2000ms ... (최대 10초 캡), 이전 final 텍스트 보존, 단일 타이머 가드

> ⚠️ **보안 안내**: 본 저장소는 공개 저장소입니다. API 키는 절대로 코드, 커밋, 로그, 에러, `.env` 파일에 기록하지 않습니다. 모든 API 키는 사용자의 폰 브라우저 `localStorage`에만 안전하게 보관됩니다. Gemini API 키는 URL 쿼리(`?key=`)가 아닌 `x-goog-api-key` 요청 헤더로 전송됩니다.

## 실행 · 빌드 · 패키징 · 테스트

```bash
# 의존성 설치
npm install

# 타입 검사
npm run typecheck

# 단위 테스트 실행 (전체 테스트)
npm test

# 프로덕션 빌드 (dist/ 생성)
npm run build

# Even Hub .ehpk 패키징 (app.json + dist/ -> javis.ehpk)
npm run pack
```

## Even Hub 패키징 규격 (`app.json`)
- **Package ID**: `com.formingyu.javis`
- **App Name**: `JAVIS`
- **Min SDK Version**: `0.0.16`
- **App Icon**: `public/icon.png` — 24×24 RGBA PNG, `#F4F4F4` 단색 `J✨` 아이콘(2×2 블록 규칙 준수). Vite가 빌드 시 `dist/icon.png`로 복사해 `.ehpk` 안에 포함합니다. Even Hub `app.json`에는 아이콘 필드가 없고, 스토어 목록 아이콘은 `evenhub create ... --icon public/icon.png`(또는 `evenhub update --icon public/icon.png`)로 업로드합니다.
- **Permissions**: `g2-microphone`, `network`
- **Network Whitelist**:
  - `https://stt-rt.soniox.com`
  - `wss://stt-rt.soniox.com`
  - `wss://api.deepgram.com`
  - `https://generativelanguage.googleapis.com`
