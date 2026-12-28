// Types
export type {
  AppConfig,
  AppMode,
  ApiKeys,
  ConnectionStatus,
  RemoteSensitivityMs,
  SttEngine,
} from './types/app-state.ts';
export { DEFAULT_REMOTE_SENSITIVITY_MS } from './types/app-state.ts';

export type {
  DisplayLine,
  DisplayState,
  DisplayViewModel,
  PresentationDisplayState,
  PresentationNormalViewModel,
  PresentationQaOverlayState,
  PresentationQaViewModel,
  ConversationDisplayState,
  ConversationViewModel,
  StatusDot,
  TextTone,
  TranslationStatus,
} from './types/display.ts';

export type {
  RemoteActionCallback,
  RemoteActionPayload,
  RemoteCommand,
  RemoteController,
  RemoteControllerOptions,
  RemoteCursorSignalPayload,
  RemoteEventSource,
  RemoteKeyEvent,
  RemotePointerMoveEvent,
  RemotePressEvent,
  RemotePressKind,
  RemoteWheelEvent,
} from './types/remote.ts';

// Core
export {
  G2_DISPLAY,
  G2_PALETTE,
  G2_TYPOGRAPHY,
} from './core/display-constants.ts';

export {
  getVisualWidth,
  isFullWidthChar,
  paginateScript,
  splitLongSentenceIntoPages,
  wrapText,
  type TextWrapOptions,
} from './core/text-wrap.ts';

export {
  SENTENCE_TERMINATORS,
  isSentenceComplete,
  isSentenceTerminator,
  joinTextFragments,
  normalizeSpaces,
  splitAtClauseBoundaries,
  splitSentences,
} from './core/sentence.ts';

export {
  SentenceAccumulator,
  splitTextAtCap,
  type SentenceAccumulatorOptions,
  type SentenceBufferEvent,
  type SentenceUpdate,
} from './core/sentence-buffer.ts';

export {
  MAX_LINES,
  TRANSLATION_ERROR_TEXT,
  TRANSLATION_PENDING_TEXT,
  renderConversation,
  renderDisplay,
  renderPresentationNormal,
  renderPresentationQa,
  resolveStatusDot,
} from './core/display-model.ts';

export {
  MAX_SCRIPT_FILE_BYTES,
  SCRIPT_FILE_ACCEPT,
  checkScriptFileMeta,
  formatLoadedScriptStatus,
  isSupportedScriptFile,
  normalizeScriptText,
  processScriptFile,
  type LoadedScriptFile,
  type ScriptFileError,
  type ScriptFileErrorCode,
  type ScriptFileLoadResult,
  type ScriptFileMeta,
} from './core/script-loader.ts';

export {
  DEFAULT_KNOWLEDGE_SNIPPET_CHARS,
  KNOWLEDGE_CHUNK_TARGET_CHARS,
  KNOWLEDGE_FILE_ACCEPT,
  KnowledgeStore,
  MAX_KNOWLEDGE_FILES,
  MAX_KNOWLEDGE_TOTAL_CHARS,
  formatCharCount,
  formatKnowledgeLoadedStatus,
  resolveKnowledgeContext,
  type KnowledgeAddErrorCode,
  type KnowledgeAddResult,
  type KnowledgeContextProvider,
  type KnowledgeFileEntry,
} from './core/knowledge-store.ts';

// Remote
export {
  CURSOR_COOLDOWN_MS,
  CURSOR_IDLE_RESET_MS,
  CURSOR_MOVE_DEDUPE_MS,
  CURSOR_SIGNAL_LOG_MIN_PX,
  CURSOR_SUPPRESS_AFTER_WHEEL_MS,
  PRESS_DEDUPE_MS,
  REMOTE_CLICK_JITTER_PX,
  REMOTE_DOUBLE_CLICK_WINDOW_MS,
  REMOTE_LEARNING_TIMEOUT_MS,
  PageProMaxRemoteController,
  PresentationScriptSession,
  REMOTE_SIGNAL_IDLE_TEXT,
  RemoteSignalMonitor,
  cursorThresholdForSensitivity,
  formatRemoteCursorSignal,
  formatRemoteKeySignal,
  formatRemotePointerSignal,
  formatRemoteWheelSignal,
  isEditableTarget,
  isInteractiveControlTarget,
  isScrollableTarget,
  shouldLockWheelScroll,
  type RemoteSignalKeyInput,
  type RemoteSignalMonitorOptions,
  type RemoteSignalPointerInput,
  type RemoteSignalWheelInput,
} from './remote/remote-controller.ts';

export {
  DEFAULT_SLOT_DESCRIPTION,
  REMOTE_BINDINGS_STORAGE_KEY,
  bindingFromSignal,
  clearRemoteBindings,
  createDefaultRemoteBindings,
  describeRemoteBinding,
  formatRawRemoteSignal,
  loadRemoteBindings,
  matchLearnedBinding,
  saveRemoteBindings,
  signalMatchesBinding,
  type RemoteBinding,
  type RemoteBindingStorageLike,
  type RemoteBindings,
  type RemoteRawSignal,
  type RemoteSlot,
} from './remote/remote-bindings.ts';

// Audio Bridge
export {
  G2MicrophoneBridge,
  type AudioErrorCallback,
  type EvenAppAudioBridgeLike,
  type G2MicrophoneBridgeOptions,
  type PcmChunkCallback,
} from './audio/g2-mic-bridge.ts';

// Version
export { JAVIS_VERSION } from './version.ts';

// Glasses Display Bridge
export {
  G2GlassesDisplay,
  G2_GLASSES_CONTAINER_ID,
  G2_GLASSES_CONTAINER_NAME,
  G2_GLASSES_DEFAULT_MIN_INTERVAL_MS,
  G2_GLASSES_HEIGHT,
  G2_GLASSES_LOWER_CONTAINER_ID,
  G2_GLASSES_LOWER_CONTAINER_NAME,
  G2_GLASSES_LOWER_TEXT_BRIGHTNESS,
  G2_GLASSES_MAX_STARTUP_CHARS,
  G2_GLASSES_MAX_UPGRADE_CHARS,
  G2_GLASSES_SPLIT_LOWER_HEIGHT,
  G2_GLASSES_SPLIT_UPPER_HEIGHT,
  G2_GLASSES_TEXT_BRIGHTNESS,
  G2_GLASSES_UPPER_CONTAINER_ID,
  G2_GLASSES_UPPER_CONTAINER_NAME,
  G2_GLASSES_WIDTH,
  buildG2RebuildPage,
  buildG2StartUpPage,
  buildG2TextUpgrade,
  buildGlassesFrame,
  formatGlassesFrame,
  normalizeGlassesFrame,
  type EvenAppGlassesBridgeLike,
  type G2GlassesDisplayOptions,
  type G2GlassesFrame,
  type G2GlassesFrameInput,
  type G2GlassesLayout,
  type G2StartUpPagePayload,
  type G2TextContainerPayload,
  type G2TextUpgradePayload,
} from './display/g2-glasses-bridge.ts';

// PCM chunk helper
export { toExactPcmArrayBuffer, type PcmChunk } from './stt/pcm-buffer.ts';

// STT & Session
export {
  AUDIO_PCM_CONFIG,
  type EarlyKeyValidationResult,
  type SttClientConfig,
  type SttErrorEvent,
  type SttStreamingClient,
  type SttTranscriptEvent,
  type TranslationHook,
} from './stt/types.ts';

export {
  SONIOX_API_KEY_PROTOCOL,
  SONIOX_DEFAULT_MODEL,
  SONIOX_WS_URL,
  SonioxSttClient,
  type SonioxClientOptions,
  type SonioxMessagePayload,
  type SonioxToken,
} from './stt/soniox-client.ts';

export {
  DEEPGRAM_WS_BASE_URL,
  DEEPGRAM_TRANSLATION_ERROR_CODE,
  DEEPGRAM_TRANSLATION_ERROR_MESSAGE,
  DeepgramSttClient,
  resolveDeepgramLanguage,
  type DeepgramAlternative,
  type DeepgramChannel,
  type DeepgramClientOptions,
  type DeepgramMessagePayload,
} from './stt/deepgram-client.ts';

export {
  SttSessionManager,
  validateApiKeysForStart,
  type BackoffScheduleOptions,
  type SttSessionCallbacks,
  type SttSessionManagerOptions,
} from './stt/stt-session-manager.ts';

// Security
export {
  createSafeError,
  maskKey,
  sanitizeMessage,
} from './security/masking.ts';

// Storage
export {
  loadApiKeys,
  saveApiKeys,
} from './storage/local-keys.ts';

// UI
export {
  updatePairRollingLines,
  updateRollingLines,
  type RollingLine,
  type RollingPairUpdate,
  type RollingTranscriptUpdate,
} from './ui/rolling-lines.ts';

export {
  renderG2DisplayHtml,
  resolveToneColor,
} from './ui/g2-preview-view.ts';

// Part 3: Question Detection, Gemini Client & Q&A Managers
export {
  detectLanguage,
  detectQuestion,
  isQuestion,
  type QuestionDetectionResult,
  type SupportedQuestionLanguage,
} from './core/question-detector.ts';

export {
  GeminiApiClient,
  GEMINI_API_BASE_URL,
  GEMINI_MALFORMED_RESPONSE_MESSAGE,
  GEMINI_MAX_OUTPUT_TOKENS,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_REQUEST_TIMEOUT_MS,
  PRESENTATION_OFF_SCRIPT_FALLBACK,
  TRANSLATION_ERROR_PREFIX,
  TRANSLATION_EMPTY_MESSAGE,
  buildKnowledgeContextBlock,
  buildThinkingConfig,
  type ConversationSuggestionResponse,
  type GeminiClientOptions,
  type PresentationQaResponse,
} from './gemini/gemini-client.ts';

export {
  ConversationQaManager,
  CONVERSATION_AUTO_HIDE_MS,
  type ConversationQaManagerOptions,
} from './core/conversation-qa-manager.ts';

export {
  PresentationQaManager,
  PRESENTATION_QA_AUTO_HIDE_MS,
  PRESENTATION_QA_MAX_QUESTION_LINES,
  PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE,
  type PresentationQaManagerOptions,
} from './core/presentation-qa-manager.ts';

import {
  API_KEY_AUTOSAVE_DEBOUNCE_MS,
  mountCompanionView,
  type CompanionViewHandle,
  type CompanionViewOptions,
} from './ui/companion-view.ts';
export {
  API_KEY_AUTOSAVE_DEBOUNCE_MS,
  mountCompanionView,
  type CompanionViewHandle,
  type CompanionViewOptions,
};

// Auto-mount in browser if #app is present
if (typeof document !== 'undefined') {
  const mountPoint = document.getElementById('app');
  if (mountPoint) {
    mountCompanionView(mountPoint);
  }
}
