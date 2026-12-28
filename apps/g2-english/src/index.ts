export { FlashcardController } from "./core/flashcard-controller.js";
export type { StateListener } from "./core/flashcard-controller.js";
export {
  G2_DISPLAY,
  G2_GESTURE,
  G2_PALETTE,
  G2_TYPOGRAPHY,
  summarizeHeardUtterance,
  wrapForG2,
} from "./core/g2-display.js";
export {
  BYOK_TIMEOUT_BOUNDS,
  MIN_LOCAL_SCORE,
  WingmanEngine,
  clampByokTimeoutMs,
  resolveAllowedByokEndpoint,
} from "./core/wingman-engine.js";
export type { WingmanHintItem, WingmanHintSet } from "./core/wingman-engine.js";
export {
  DEFAULT_CONNECT_TIMEOUT_MS,
  MOCK_SMALLTALK_SCENARIOS,
  MockSttClient,
  SONIOX_AUDIO_FORMAT,
  SONIOX_WS_URL,
  SonioxSttClient,
  extractEnglishCore,
} from "./stt/soniox-client.js";
export type { MockScenarioLine } from "./stt/soniox-client.js";
export { mountG2FlashcardView } from "./ui/flashcard-view.js";
export { attachManualTapGesture } from "./ui/tap-gesture.js";
export type {
  ManualTapGestureHandle,
  ManualTapGestureOptions,
  TapGestureTarget,
} from "./ui/tap-gesture.js";
export { mountG2WingmanView } from "./ui/wingman-view.js";
export type {
  WingmanViewController,
  WingmanViewState,
} from "./ui/wingman-view.js";
export type {
  CardDisplayMode,
  CategoryMeta,
  FlashcardState,
  SmallTalkCategoryId,
  SmallTalkDataset,
  SmallTalkExpression,
} from "./types/smalltalk.js";
export type {
  ByokHintConfig,
  SmallTalkHintProvider,
  SmallTalkHintSuggestion,
  SmallTalkSttAdapter,
  SttErrorEvent,
  SttLanguageMode,
  SttPluginConfig,
  SttTranscriptEvent,
} from "./types/stt.js";
