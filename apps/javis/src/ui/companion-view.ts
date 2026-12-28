import type {
  AppMode,
  RemoteSensitivityMs,
  SttEngine,
} from '../types/app-state.ts';
import { DEFAULT_REMOTE_SENSITIVITY_MS } from '../types/app-state.ts';
import {
  PageProMaxRemoteController,
  PresentationScriptSession,
  REMOTE_SIGNAL_IDLE_TEXT,
  RemoteSignalMonitor,
  formatRemoteCursorSignal,
} from '../remote/remote-controller.ts';
import { loadApiKeys, saveApiKeys } from '../storage/local-keys.ts';
import { renderDisplay } from '../core/display-model.ts';
import {
  SCRIPT_FILE_ACCEPT,
  checkScriptFileMeta,
  formatLoadedScriptStatus,
  processScriptFile,
} from '../core/script-loader.ts';
import {
  KNOWLEDGE_FILE_ACCEPT,
  KnowledgeStore,
  formatCharCount,
  formatKnowledgeLoadedStatus,
} from '../core/knowledge-store.ts';
import { renderG2DisplayHtml } from './g2-preview-view.ts';
import { updatePairRollingLines } from './rolling-lines.ts';
import { SentenceAccumulator } from '../core/sentence-buffer.ts';
import {
  DEFAULT_SLOT_DESCRIPTION,
  describeRemoteBinding,
  type RemoteSlot,
} from '../remote/remote-bindings.ts';
import type {
  ConversationDisplayState,
  DisplayViewModel,
  PresentationDisplayState,
} from '../types/display.ts';
import { SttSessionManager } from '../stt/stt-session-manager.ts';
import { G2MicrophoneBridge } from '../audio/g2-mic-bridge.ts';
import { G2GlassesDisplay } from '../display/g2-glasses-bridge.ts';
import { GeminiApiClient } from '../gemini/gemini-client.ts';
import { ConversationQaManager } from '../core/conversation-qa-manager.ts';
import { PresentationQaManager } from '../core/presentation-qa-manager.ts';
import { JAVIS_VERSION } from '../version.ts';

/** Debounce for auto-saving API keys while typing/pasting (ms). */
export const API_KEY_AUTOSAVE_DEBOUNCE_MS = 250;

const SAMPLE_PRESENTATION_SCRIPT = `Good morning team and welcome to the JAVIS presentation.
Today we introduce our minimal display teleprompter for Even G2 smart glasses.
With Page Pro Max remote integration, speaker paging is debounced with zero jitter.
The 576x288 green OLED display guarantees zero overlap and crystal-clear waveguide readability.
Thank you for joining our demonstration today.`;

const MAX_CONVERSATION_LOG_ENTRIES = 50;

export interface CompanionViewOptions {
  sessionManager?: SttSessionManager;
  geminiClient?: GeminiApiClient;
  conversationQaManager?: ConversationQaManager;
  presentationQaManager?: PresentationQaManager;
  knowledgeStore?: KnowledgeStore;
  /** Physical G2 glasses display adapter (injectable for tests). */
  glassesDisplay?: G2GlassesDisplay;
  /** Debounce for API key auto-save on input/paste (default 250ms). */
  apiKeyAutoSaveDebounceMs?: number;
}

export interface CompanionViewHandle {
  dispose: () => void;
  getSttEngine: () => SttEngine;
  getSessionManager?: () => SttSessionManager;
  getGuidanceMessage?: () => string | null;
  getGeminiClient?: () => GeminiApiClient;
  getConversationQaManager?: () => ConversationQaManager;
  getPresentationQaManager?: () => PresentationQaManager;
  getKnowledgeStore?: () => KnowledgeStore;
  getGlassesDisplay?: () => G2GlassesDisplay;
  getScriptSession?: () => PresentationScriptSession;
  getRemoteController?: () => PageProMaxRemoteController;
}

export function mountCompanionView(
  container: HTMLElement,
  options?: CompanionViewOptions
): CompanionViewHandle {
  let currentMode: AppMode = 'presentation';
  let currentStt: SttEngine = 'soniox';
  let currentSensitivity: RemoteSensitivityMs = DEFAULT_REMOTE_SENSITIVITY_MS;
  let isRunningRealtime: boolean = false;
  let currentGuidance: string | null = null;
  // 1-line Remote Signal Diagnostic (Presentation Mode only).
  let lastRemoteSignal: string | null = null;
  let remoteSignalVisible: boolean = true;

  const scriptSession = new PresentationScriptSession(SAMPLE_PRESENTATION_SCRIPT);
  const apiKeys = loadApiKeys();

  // Full-sentence accumulator for Conversation Mode (v0.1.3): merges short
  // finalized STT chunks until sentence punctuation or the 2-line cap and
  // never drops earlier words of the running sentence.
  const conversationSentenceBuffer = new SentenceAccumulator({
    maxLines: 2,
  });

  // Remote learning UI hooks are wired to DOM elements after the template below
  // is rendered; callbacks use these indirections until then.
  let refreshRemoteLearnUI: () => void = () => {};
  let flashRemoteSlot: (slot: RemoteSlot) => void = () => {};

  // Physical G2 lens renderer. It owns the one-shot createStartUpPageContainer
  // and pushes every rendered frame through textContainerUpgrade.
  const glassesDisplay = options?.glassesDisplay ?? new G2GlassesDisplay();

  // When we create the default session manager, share the glasses display's
  // idempotent startup-page helper with the mic bridge so createStartUpPageContainer
  // runs exactly once before audioControl(true).
  let sessionManager: SttSessionManager;
  if (options?.sessionManager) {
    sessionManager = options.sessionManager;
  } else {
    const micBridge = new G2MicrophoneBridge({
      ensureStartupPage: () => glassesDisplay.ensureStartupPage(),
    });
    sessionManager = new SttSessionManager({ micBridge });
  }

  const geminiClient =
    options?.geminiClient ??
    new GeminiApiClient({
      apiKey: apiKeys.gemini,
    });

  // Latest translation failure reason for the current utterance (shown once as
  // a non-fatal phone banner instead of duplicating the original sentence).
  let lastTranslationNotice: string | null = null;
  if (typeof geminiClient.setOnTranslationError === 'function') {
    geminiClient.setOnTranslationError((message) => {
      lastTranslationNotice = message;
      currentGuidance = message;
      render();
    });
  }

  async function translateToKoreanWithNotice(text: string, src?: string): Promise<string> {
    lastTranslationNotice = null;
    return await geminiClient.translateToKorean(text, src);
  }

  // Preload initial script into Gemini context
  geminiClient.preloadPresentationScript(SAMPLE_PRESENTATION_SCRIPT);

  // Phone companion scrollable conversation history: in-memory only (never persisted).
  const conversationTurns: Array<{ original: string; translation?: string }> = [];

  // Shared Work Knowledge store: in-memory only (no localStorage persistence).
  // Loaded once here and used by BOTH Presentation Mode and Conversation Mode.
  const knowledgeStore = options?.knowledgeStore ?? new KnowledgeStore();

  // In-memory conversation state for layout modeling (v0.1.3 fixed slots:
  // originalLine is ALWAYS top 0–1, translationLine is ALWAYS bottom 2–3).
  const conversationState: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: 'Waiting for partner speech...', tone: 'interim' },
      { text: '', tone: 'final' },
    ],
    originalLine: 'Waiting for partner speech...',
    translationLine: '',
    translationStatus: 'idle',
    answerSlots: ['', ''],
    connectionStatus: 'disconnected',
  };

  const conversationQaManager =
    options?.conversationQaManager ??
    new ConversationQaManager({
      geminiClient,
      knowledgeStore,
      onAnswerSlotsChange: (slots) => {
        conversationState.answerSlots = slots;
        render();
      },
    });

  const presentationQaManager =
    options?.presentationQaManager ??
    new PresentationQaManager({
      geminiClient,
      knowledgeStore,
      onOverlayChange: () => {
        render();
      },
      onTranslationError: (message) => {
        currentGuidance = message;
        render();
      },
    });

  // Also works for an injected PresentationQaManager: wire the UI callbacks so
  // overlay open/close and translation-error banners always refresh the view.
  if (typeof presentationQaManager.setCallbacks === 'function') {
    presentationQaManager.setCallbacks({
      onOverlayChange: () => {
        render();
      },
      onTranslationError: (message) => {
        currentGuidance = message;
        render();
      },
    });
  }

  const remoteController = new PageProMaxRemoteController({
    sensitivityMs: currentSensitivity,
    isEnabled: true,
    onAction: (payload) => {
      if (currentMode !== 'presentation') return;

      // While the Q&A overlay is open, ANY prev/next (including a learned remote
      // button) only dismisses the overlay and returns to the exact same script
      // page — it must never skip the page underneath.
      if (
        presentationQaManager.isOverlayActive() &&
        (payload.command === 'next' || payload.command === 'prev')
      ) {
        presentationQaManager.handleRemoteCommand(
          payload.command === 'prev' ? 'prev' : 'next'
        );
        render();
        return;
      }

      if (payload.command === 'next') {
        scriptSession.nextPage();
      } else if (payload.command === 'prev') {
        scriptSession.prevPage();
      } else if (payload.command === 'stop') {
        isRunningRealtime = false;
        void sessionManager.stop();
      }
      render();
    },
    // Page Pro Max wheel detected as mouse-cursor movement (v1.0.3 pattern).
    onCursorSignal: (payload) => {
      updateRemoteSignal(formatRemoteCursorSignal(payload));
    },
    onRemoteUiChange: () => refreshRemoteLearnUI(),
    onRawSignal: () => refreshRemoteLearnUI(),
    onTestFlash: (slot) => flashRemoteSlot(slot),
  });

  // Attach global keyboard, wheel (scroll lock) and mouse/cursor listeners for Page Pro Max
  remoteController.attachDomListeners();

  // 1-line remote signal diagnostic: records raw keydown/keyup/wheel/pointerup
  // reaching this WebView (never text typed in INPUT/TEXTAREA/SELECT).
  const remoteSignalMonitor = new RemoteSignalMonitor({
    isActive: () => currentMode === 'presentation',
    onSignal: (line) => updateRemoteSignal(line),
  });
  remoteSignalMonitor.attach();

  // If the Even App host signals bridge readiness after mount, create the
  // startup page with the current frame right away (no-op in plain browsers).
  let unsubscribeBridgeReady: (() => void) | null = null;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onBridgeReady = (): void => {
      void glassesDisplay.ensureStartupPage();
    };
    window.addEventListener('evenAppBridgeReady', onBridgeReady);
    unsubscribeBridgeReady = () => {
      try {
        window.removeEventListener('evenAppBridgeReady', onBridgeReady);
      } catch {
        // Ignore listener cleanup failures
      }
    };
  }

  // Setup STT Session Manager Callbacks
  sessionManager.setCallbacks({
    onStatusChange: (status) => {
      if (status === 'disconnected') {
        isRunningRealtime = false;
      }
      if (status === 'reconnecting') {
        // A new client restarts its segment index at 0; drop stale buffers.
        conversationSentenceBuffer.reset();
        presentationQaManager.resetQuestionBuffer();
      }
      render();
    },
    onTranscript: (event) => {
      if (currentMode === 'conversation') {
        // v0.1.3: accumulate short STT chunks into ONE complete sentence and
        // keep fixed semantic slots: TOP = original, BOTTOM = translation.
        const update = conversationSentenceBuffer.push({
          text: event.text,
          isFinal: event.isFinal,
          translation: event.translation,
          segmentIndex: event.segmentIndex,
        });

        conversationState.originalLine = update.original;
        conversationState.translationLine = update.translation;
        conversationState.translationStatus = !update.original
          ? 'idle'
          : update.translationPending || !update.translation || !update.isComplete
            ? 'pending'
            : 'ready';
        conversationState.rollingLines = updatePairRollingLines(
          conversationState.rollingLines ?? [],
          {
            original: update.original,
            translation: update.translation || undefined,
            isFinal: update.isComplete && !update.translationPending,
          }
        );

        if (update.sentenceFinalized && update.finalizedOriginal) {
          appendConversationTurn(
            update.finalizedOriginal,
            update.finalizedTranslation || undefined
          );
          void conversationQaManager.handleTranscript({
            text: update.finalizedOriginal,
            isFinal: true,
            language: event.language,
            translation: update.finalizedTranslation,
          });
        }
        render();
      } else if (currentMode === 'presentation') {
        void presentationQaManager.handleTranscript({
          text: event.text,
          isFinal: event.isFinal,
          segmentIndex: event.segmentIndex,
        });
      }
    },
    onGuidance: (guideMessage) => {
      currentGuidance = guideMessage;
      if (currentMode === 'conversation') {
        conversationSentenceBuffer.reset();
        conversationState.originalLine = guideMessage;
        conversationState.translationLine = '';
        conversationState.translationStatus = 'idle';
        conversationState.rollingLines = [
          { text: guideMessage, tone: 'interim' },
          { text: '', tone: 'interim' },
        ];
      }
      render();
    },
    onNotice: (noticeMessage) => {
      currentGuidance = lastTranslationNotice ?? noticeMessage;
      lastTranslationNotice = null;
      if (
        currentMode === 'conversation' &&
        currentGuidance.startsWith('번역 오류') &&
        conversationState.originalLine
      ) {
        // Translation failed for the current original: show a clean error label
        // on the bottom slot instead of staying on 번역 중… forever.
        conversationState.translationLine = '';
        conversationState.translationStatus = 'error';
      }
      render();
    },
  });

  container.innerHTML = `
    <div class="javis-companion" style="
      width: 100%;
      max-width: 680px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #e6eaee;
    ">
      <!-- Top Title -->
      <header style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>
          <h1 style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.02em;">JAVIS Companion</h1>
          <div style="font-size:12px;color:#929ca6;">Even G2 발표 &amp; 대화 어시스턴트 (576×288)</div>
        </div>
        <div id="appVersionBadge" style="font-size:14px;font-weight:800;background:#173a1a;border:1px solid #3e7a45;padding:6px 12px;border-radius:999px;color:#b9f5b0;letter-spacing:0.02em;">
          v${JAVIS_VERSION}
        </div>
      </header>

      <!-- G2 576x288 Live Display Preview -->
      <section style="
        background: #0b0d0e;
        border: 1px solid #23282d;
        border-radius: 18px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        align-items: center;
        box-shadow: 0 16px 40px rgba(0,0,0,0.6);
      ">
        <div style="width:100%;display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:12px;color:#929ca6;">
          <span>EVEN G2 OLED DISPLAY PREVIEW (576 × 288)</span>
          <span id="previewPageIndicator">P. 1 / 2</span>
        </div>
        <div style="width:100%;max-width:576px;" id="g2PreviewMount"></div>
      </section>

      <!-- Mode Toggle -->
      <div style="
        display: flex;
        background: #171a1d;
        border: 1px solid #2a2f35;
        border-radius: 12px;
        padding: 4px;
        gap: 6px;
      ">
        <button id="btnModePresentation" type="button" style="
          flex: 1;
          padding: 10px 14px;
          border: 0;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          background: rgba(185, 245, 176, 0.16);
          color: #b9f5b0;
        ">
          발표 모드 (Presentation)
        </button>
        <button id="btnModeConversation" type="button" style="
          flex: 1;
          padding: 10px 14px;
          border: 0;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          background: transparent;
          color: #929ca6;
        ">
          대화 모드 (Conversation)
        </button>
      </div>

      <!-- 2-Slot Direct Remote Learning (Presentation Only, v0.1.3) -->
      <section id="remoteLearnPanel" style="
        background: #0f1512;
        border: 1px solid #2f5a38;
        border-radius: 18px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      ">
        <div>
          <div style="font-size:12px;font-weight:600;color:#b9f5b0;letter-spacing:0.02em;">JAVIS · 발표 모드</div>
          <div style="font-size:19px;font-weight:700;color:#e8f5e6;margin-top:2px;">리모컨 버튼 직접 연결 (2칸 학습)</div>
          <div style="font-size:12px;color:#89a887;line-height:1.45;margin-top:4px;">
            칸을 탭한 뒤 리모컨에서 쓸 버튼이나 휠을 누르면<br/>그 신호가 자동으로 기억돼요.
          </div>
        </div>

        <div style="display:flex;gap:12px;">
          <button id="remoteSlotPrev" type="button" style="
            flex: 1;
            min-height: 158px;
            text-align: left;
            border-radius: 16px;
            border: 2px solid #344234;
            background: #101813;
            color: #e8f5e6;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            cursor: pointer;
            touch-action: manipulation;
          ">
            <span id="remoteSlotPrevBadge" style="align-self:flex-start;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;background:#1c2a20;color:#89a887;">기본값</span>
            <span style="font-size:20px;font-weight:700;line-height:1.2;">&lt; 이전 페이지</span>
            <span style="font-size:11px;color:#6f8a74;">저장된 신호</span>
            <span id="remoteSlotPrevSignal" style="display:block;width:100%;box-sizing:border-box;font-family:'Courier New',Consolas,Menlo,monospace;font-size:12px;line-height:1.35;padding:7px 9px;border-radius:8px;border:1px solid #2f5a38;background:#0a110c;color:#b9f5b0;word-break:break-word;"></span>
            <span id="remoteSlotPrevHint" style="font-size:11px;color:#89a887;">탭해서 학습</span>
          </button>

          <button id="remoteSlotNext" type="button" style="
            flex: 1;
            min-height: 158px;
            text-align: left;
            border-radius: 16px;
            border: 2px solid #344234;
            background: #101813;
            color: #e8f5e6;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 8px;
            cursor: pointer;
            touch-action: manipulation;
          ">
            <span id="remoteSlotNextBadge" style="align-self:flex-start;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;background:#1c2a20;color:#89a887;">기본값</span>
            <span style="font-size:20px;font-weight:700;line-height:1.2;">다음 페이지 &gt;</span>
            <span style="font-size:11px;color:#6f8a74;">저장된 신호</span>
            <span id="remoteSlotNextSignal" style="display:block;width:100%;box-sizing:border-box;font-family:'Courier New',Consolas,Menlo,monospace;font-size:12px;line-height:1.35;padding:7px 9px;border-radius:8px;border:1px solid #2f5a38;background:#0a110c;color:#b9f5b0;word-break:break-word;"></span>
            <span id="remoteSlotNextHint" style="font-size:11px;color:#89a887;">탭해서 학습</span>
          </button>
        </div>

        <div style="background:#121a14;border:1px solid #263b2c;border-radius:12px;padding:10px 12px;">
          <div style="font-size:11px;color:#89a887;margin-bottom:4px;">방금 감지된 원본 신호</div>
          <div id="remoteRawReadout" role="status" aria-live="polite" style="font-family:'Courier New',Consolas,Menlo,monospace;font-size:12px;color:#b9f5b0;white-space:nowrap;overflow-x:auto;overflow-y:hidden;">(없음)</div>
        </div>

        <div style="display:flex;gap:10px;">
          <button id="btnRemoteResetDefaults" type="button" style="
            flex: 1;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid #30373f;
            background: #171a1d;
            color: #929ca6;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
          ">
            기본값으로 복원
          </button>
          <button id="btnRemoteTest" type="button" aria-pressed="false" style="
            flex: 1;
            padding: 12px;
            border-radius: 12px;
            border: 1px solid #34d399;
            background: #34d399;
            color: #062012;
            font-size: 14px;
            font-weight: 700;
            cursor: pointer;
          ">
            테스트
          </button>
        </div>

        <div style="font-size:11px;color:#6f8a74;line-height:1.5;">
          • 저장된 신호는 앱을 껐다 켜도 폰에 그대로 기억돼요.<br/>
          • 테스트 시 왼쪽/오른쪽 칸이 초록색으로 깜빡여 바로 확인돼요.
        </div>
      </section>

      <!-- Remote Signal Diagnostic (Presentation Only) -->
      <section id="remoteSignalPanel" style="
        background: #0c1a10;
        border: 1px solid #2f5a38;
        border-radius: 12px;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span style="font-size:12px;font-weight:600;color:#b9f5b0;">📡 리모컨 신호 진단 (발표 전용)</span>
          <button id="btnToggleRemoteSignal" type="button" aria-pressed="true" style="
            padding: 4px 10px;
            border-radius: 8px;
            border: 1px solid #2f6a3c;
            background: rgba(185, 245, 176, 0.12);
            color: #b9f5b0;
            font-size: 11px;
            font-weight: 600;
            line-height: 1.2;
            cursor: pointer;
            white-space: nowrap;
          ">
            리모컨 신호 보기
          </button>
        </div>
        <div id="remoteSignalIndicator" role="status" aria-live="polite" style="
          display: block;
          font-family: 'Courier New', Consolas, Menlo, monospace;
          font-size: clamp(10px, 3vw, 13px);
          line-height: 1.3;
          color: #b9f5b0;
          background: #08120b;
          border: 1px solid #24452d;
          border-radius: 6px;
          padding: 6px 8px;
          white-space: nowrap;
          overflow-x: auto;
          overflow-y: hidden;
        ">${REMOTE_SIGNAL_IDLE_TEXT}</div>
        <div style="font-size:11px;color:#6f8a74;line-height:1.35;">
          리모컨을 눌러 보세요. 마지막 입력 1줄이 여기에 표시됩니다. (입력창에 친 글자는 기록하지 않습니다)
        </div>
      </section>

      <!-- Shared Work Knowledge (.txt / .md) — visible in BOTH Presentation and Conversation modes -->
      <section id="knowledgePanel" style="
        background: #171a1d;
        border: 1px solid #2a2f35;
        border-radius: 16px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="font-size:13px;font-weight:600;color:#e6eaee;">📚 업무 지식 (.txt / .md)</div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button id="btnLoadKnowledgeFiles" type="button" style="
              padding: 6px 10px;
              border-radius: 8px;
              border: 1px solid #30373f;
              background: #101316;
              color: #b9f5b0;
              font-size: 12px;
              font-weight: 600;
              line-height: 1.2;
              cursor: pointer;
              white-space: nowrap;
            ">
              📄 파일 불러오기 (여러 개)
            </button>
            <button id="btnClearKnowledgeFiles" type="button" style="
              padding: 6px 10px;
              border-radius: 8px;
              border: 1px solid #30373f;
              background: #101316;
              color: #929ca6;
              font-size: 12px;
              font-weight: 600;
              line-height: 1.2;
              cursor: pointer;
              white-space: nowrap;
            ">
              전체 지우기
            </button>
            <input id="knowledgeFileInput" type="file" accept="${KNOWLEDGE_FILE_ACCEPT}" multiple style="display:none;" />
          </div>
        </div>
        <div id="knowledgeFileStatus" role="status" aria-live="polite" style="
          display: none;
          font-size: 12px;
          line-height: 1.3;
          color: #b9f5b0;
          word-break: break-word;
        "></div>
        <div id="knowledgeFileList" style="display:flex;flex-direction:column;gap:4px;"></div>
        <div style="font-size:11px;color:#6f7a84;line-height:1.4;">
          ※ 안경엔 안 보이고, 발표·대화 Q&A 답변 근거로만 활용 (메모리 보관)
        </div>
      </section>

      <!-- Guidance Notice Banner -->
      <div id="companionGuidanceStatus" role="status" aria-live="polite" style="
        display: none;
        font-size: 13px;
        font-weight: 600;
        padding: 10px 14px;
        border-radius: 10px;
        background: #241616;
        border: 1px solid #7f1d1d;
        color: #fca5a5;
        text-align: center;
        letter-spacing: 0.01em;
      "></div>

      <!-- Realtime Start/Stop (Largest Button on Screen) -->
      <button id="btnStartRealtime" type="button" style="
        width: 100%;
        min-height: 60px;
        font-size: 18px;
        font-weight: 700;
        letter-spacing: 0.02em;
        border-radius: 14px;
        border: 1px solid #b9f5b0;
        background: linear-gradient(180deg, #1f3622 0%, #0e1e10 100%);
        color: #b9f5b0;
        cursor: pointer;
        box-shadow: 0 4px 20px rgba(185, 245, 176, 0.22);
        transition: transform 0.1s ease, filter 0.15s ease;
      ">
        ▶ 실시간 시작
      </button>

      <!-- Presentation Eyes-Free 2-Zone Remote (Presentation Only) -->
      <section id="eyesFreeRemotePanel" style="
        background: #171a1d;
        border: 1px solid #2a2f35;
        border-radius: 16px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      ">
        <div style="font-size:13px;font-weight:600;color:#e6eaee;">
          폰 터치 조작 (발표 전용 · 화면을 눌러 넘기기)
        </div>
        <div style="display:flex;gap:12px;min-height:160px;">
          <button id="btnEyesFreePrev" type="button" style="
            flex: 1;
            border-radius: 14px;
            border: 2px solid #344234;
            background: #101511;
            color: #e8f5e6;
            font-size: 22px;
            font-weight: 700;
            cursor: pointer;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 6px;
            touch-action: manipulation;
          ">
            <span>←</span>
            <span style="font-size:14px;font-weight:600;color:#89a887;">이전 (Prev)</span>
          </button>
          <button id="btnEyesFreeNext" type="button" style="
            flex: 1;
            border-radius: 14px;
            border: 2px solid #4a634a;
            background: #142217;
            color: #b9f5b0;
            font-size: 22px;
            font-weight: 700;
            cursor: pointer;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 6px;
            touch-action: manipulation;
          ">
            <span>→</span>
            <span style="font-size:14px;font-weight:600;color:#b9f5b0;">다음 (Next)</span>
          </button>
        </div>
        <button id="btnEyesFreeStop" type="button" style="
          width: 100%;
          padding: 12px;
          border-radius: 10px;
          border: 1px solid #3a2525;
          background: #201313;
          color: #fca5a5;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
        ">
          ■ 중지 (Stop)
        </button>
      </section>

      <!-- Script Paste Box (Presentation Only) -->
      <section id="scriptPastePanel" style="
        background: #171a1d;
        border: 1px solid #2a2f35;
        border-radius: 16px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <label for="scriptPasteArea" style="flex:1;min-width:0;font-size:13px;font-weight:600;color:#e6eaee;">
            대본 붙여넣기 (문장 단위 페이지 분할 · 3줄+1줄, 긴 문장은 4줄 그대로)
          </label>
          <button id="btnLoadScriptFile" type="button" style="
            flex-shrink: 0;
            padding: 6px 10px;
            border-radius: 8px;
            border: 1px solid #30373f;
            background: #101316;
            color: #b9f5b0;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.2;
            cursor: pointer;
            white-space: nowrap;
          ">
            📄 파일 불러오기
          </button>
          <input id="scriptFileInput" type="file" accept="${SCRIPT_FILE_ACCEPT}" style="display:none;" />
        </div>
        <div id="scriptFileStatus" role="status" aria-live="polite" style="
          display: none;
          font-size: 12px;
          line-height: 1.3;
          color: #b9f5b0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        "></div>
        <textarea id="scriptPasteArea" rows="5" style="
          width: 100%;
          box-sizing: border-box;
          background: #101316;
          border: 1px solid #30373f;
          border-radius: 8px;
          padding: 10px;
          color: #e6eaee;
          font-family: inherit;
          font-size: 13px;
          line-height: 1.4;
          resize: vertical;
        " placeholder="발표 대본을 여기에 붙여넣으세요..."></textarea>
      </section>

      <!-- Conversation Info Notice (Conversation Only) -->
      <section id="conversationInfoPanel" style="
        display: none;
        background: #171a1d;
        border: 1px solid #2a2f35;
        border-radius: 16px;
        padding: 16px;
        flex-direction: column;
        gap: 8px;
        font-size: 13px;
        color: #929ca6;
        line-height: 1.5;
      ">
        <div style="font-weight:600;color:#e6eaee;">대화 모드 (en/ja/zh ↔ ko)</div>
        <div>
          대화 모드에서는 Page Pro Max 원격 리모컨 입력이 비활성화되며 오동작을 0건으로 방지합니다.<br/>
          안경: 원문 1줄 + 번역 1줄 + 답변 2개 · 최근 5문장 문맥 반영
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;">
          <span style="font-size:12px;font-weight:600;color:#e6eaee;">대화 기록 (최근 50줄 · 폰 메모리 전용, 저장 안 함)</span>
          <button id="btnClearConversationLog" type="button" style="
            flex-shrink: 0;
            padding: 3px 10px;
            border-radius: 8px;
            border: 1px solid #30373f;
            background: #101316;
            color: #929ca6;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          ">지우기</button>
        </div>
        <div id="conversationLogList" role="log" aria-live="polite" aria-label="대화 기록" style="
          max-height: 180px;
          overflow-y: auto;
          background: #101316;
          border: 1px solid #262b31;
          border-radius: 10px;
          padding: 2px 4px;
        "></div>
      </section>

      <!-- Settings Area: Sensitivity, STT engine, API keys -->
      <section style="
        background: #14171a;
        border: 1px solid #262b31;
        border-radius: 16px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      ">
        <div style="font-size:13px;font-weight:600;color:#e6eaee;">설정 (Settings)</div>

        <!-- Page Pro Max Sensitivity Selector (180 / 280 / 420 ms) -->
        <div>
          <div style="font-size:12px;color:#929ca6;margin-bottom:6px;">
            Page Pro Max 감도 (디바운스 쿨다운)
          </div>
          <div style="display:flex;gap:6px;">
            <button id="btnSens180" type="button" class="sens-btn" style="
              flex: 1;
              padding: 6px 10px;
              border-radius: 8px;
              font-size: 12px;
              font-weight: 600;
              border: 1px solid #30373f;
              background: #171a1d;
              color: #929ca6;
              cursor: pointer;
            ">
              민감 180ms
            </button>
            <button id="btnSens280" type="button" class="sens-btn active" style="
              flex: 1;
              padding: 6px 10px;
              border-radius: 8px;
              font-size: 12px;
              font-weight: 600;
              border: 1px solid #b9f5b0;
              background: rgba(185, 245, 176, 0.12);
              color: #b9f5b0;
              cursor: pointer;
            ">
              보통 280ms (기본)
            </button>
            <button id="btnSens420" type="button" class="sens-btn" style="
              flex: 1;
              padding: 6px 10px;
              border-radius: 8px;
              font-size: 12px;
              font-weight: 600;
              border: 1px solid #30373f;
              background: #171a1d;
              color: #929ca6;
              cursor: pointer;
            ">
              둔감 420ms
            </button>
          </div>
        </div>

        <!-- STT Engine Toggle -->
        <div>
          <div style="font-size:12px;color:#929ca6;margin-bottom:6px;">STT 엔진 선택</div>
          <div style="display:flex;gap:6px;">
            <button id="btnSttSoniox" type="button" style="
              flex: 1;
              padding: 6px 10px;
              border-radius: 8px;
              font-size: 12px;
              font-weight: 600;
              border: 1px solid #b9f5b0;
              background: rgba(185, 245, 176, 0.12);
              color: #b9f5b0;
              cursor: pointer;
            ">
              Soniox (권장)
            </button>
            <button id="btnSttDeepgram" type="button" style="
              flex: 1;
              padding: 6px 10px;
              border-radius: 8px;
              font-size: 12px;
              font-weight: 600;
              border: 1px solid #30373f;
              background: #171a1d;
              color: #929ca6;
              cursor: pointer;
            ">
              Deepgram
            </button>
          </div>
        </div>

        <!-- 3 API Key Inputs -->
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:12px;color:#929ca6;">
            API 키 설정 (폰 로컬 localStorage에만 저장 · 비밀값 절대 커밋 금지)
          </div>
          <div>
            <label style="font-size:11px;color:#929ca6;display:block;margin-bottom:2px;" for="keySoniox">Soniox API Key</label>
            <input id="keySoniox" type="password" autocomplete="off" placeholder="Soniox API Key 입력" style="
              width: 100%;
              box-sizing: border-box;
              background: #101316;
              border: 1px solid #30373f;
              border-radius: 6px;
              padding: 6px 10px;
              color: #e6eaee;
              font-size: 12px;
            " />
          </div>
          <div>
            <label style="font-size:11px;color:#929ca6;display:block;margin-bottom:2px;" for="keyDeepgram">Deepgram API Key</label>
            <input id="keyDeepgram" type="password" autocomplete="off" placeholder="Deepgram API Key 입력" style="
              width: 100%;
              box-sizing: border-box;
              background: #101316;
              border: 1px solid #30373f;
              border-radius: 6px;
              padding: 6px 10px;
              color: #e6eaee;
              font-size: 12px;
            " />
          </div>
          <div>
            <label style="font-size:11px;color:#929ca6;display:block;margin-bottom:2px;" for="keyGemini">Gemini API Key</label>
            <input id="keyGemini" type="password" autocomplete="off" placeholder="Gemini API Key 입력" style="
              width: 100%;
              box-sizing: border-box;
              background: #101316;
              border: 1px solid #30373f;
              border-radius: 6px;
              padding: 6px 10px;
              color: #e6eaee;
              font-size: 12px;
            " />
          </div>
        </div>
      </section>

      <!-- Footer Hints -->
      <footer style="font-size:12px;color:#929ca6;text-align:center;line-height:1.5;">
        Page Pro Max 휠/페이지키 1틱=1페이지 · repeat 무시 · 볼륨키 hook은 WebView 특성상 best-effort 제공
      </footer>
    </div>
  `;

  // DOM references
  const previewMount = container.querySelector('#g2PreviewMount') as HTMLElement;
  const previewPageIndicator = container.querySelector('#previewPageIndicator') as HTMLElement;
  const remoteSignalPanel = container.querySelector('#remoteSignalPanel') as HTMLElement;
  const remoteSignalIndicator = container.querySelector('#remoteSignalIndicator') as HTMLElement;
  const btnToggleRemoteSignal = container.querySelector('#btnToggleRemoteSignal') as HTMLButtonElement;
  const companionGuidanceStatus = container.querySelector('#companionGuidanceStatus') as HTMLElement;
  const btnModePresentation = container.querySelector('#btnModePresentation') as HTMLButtonElement;
  const btnModeConversation = container.querySelector('#btnModeConversation') as HTMLButtonElement;
  const btnStartRealtime = container.querySelector('#btnStartRealtime') as HTMLButtonElement;
  const eyesFreeRemotePanel = container.querySelector('#eyesFreeRemotePanel') as HTMLElement;
  const scriptPastePanel = container.querySelector('#scriptPastePanel') as HTMLElement;
  const scriptPasteArea = container.querySelector('#scriptPasteArea') as HTMLTextAreaElement;
  const btnLoadScriptFile = container.querySelector('#btnLoadScriptFile') as HTMLButtonElement;
  const scriptFileInput = container.querySelector('#scriptFileInput') as HTMLInputElement;
  const scriptFileStatus = container.querySelector('#scriptFileStatus') as HTMLElement;
  const conversationInfoPanel = container.querySelector('#conversationInfoPanel') as HTMLElement;
  const conversationLogList = container.querySelector('#conversationLogList') as HTMLElement;
  const btnClearConversationLog = container.querySelector('#btnClearConversationLog') as HTMLButtonElement;
  const knowledgeFileList = container.querySelector('#knowledgeFileList') as HTMLElement;
  const knowledgeFileStatus = container.querySelector('#knowledgeFileStatus') as HTMLElement;
  const btnLoadKnowledgeFiles = container.querySelector('#btnLoadKnowledgeFiles') as HTMLButtonElement;
  const btnClearKnowledgeFiles = container.querySelector('#btnClearKnowledgeFiles') as HTMLButtonElement;
  const knowledgeFileInput = container.querySelector('#knowledgeFileInput') as HTMLInputElement;
  const btnEyesFreePrev = container.querySelector('#btnEyesFreePrev') as HTMLButtonElement;
  const btnEyesFreeNext = container.querySelector('#btnEyesFreeNext') as HTMLButtonElement;
  const btnEyesFreeStop = container.querySelector('#btnEyesFreeStop') as HTMLButtonElement;
  const remoteLearnPanel = container.querySelector('#remoteLearnPanel') as HTMLElement;
  const remoteSlotPrev = container.querySelector('#remoteSlotPrev') as HTMLButtonElement;
  const remoteSlotNext = container.querySelector('#remoteSlotNext') as HTMLButtonElement;
  const remoteSlotPrevBadge = container.querySelector('#remoteSlotPrevBadge') as HTMLElement;
  const remoteSlotNextBadge = container.querySelector('#remoteSlotNextBadge') as HTMLElement;
  const remoteSlotPrevSignal = container.querySelector('#remoteSlotPrevSignal') as HTMLElement;
  const remoteSlotNextSignal = container.querySelector('#remoteSlotNextSignal') as HTMLElement;
  const remoteSlotPrevHint = container.querySelector('#remoteSlotPrevHint') as HTMLElement;
  const remoteSlotNextHint = container.querySelector('#remoteSlotNextHint') as HTMLElement;
  const remoteRawReadout = container.querySelector('#remoteRawReadout') as HTMLElement;
  const btnRemoteResetDefaults = container.querySelector('#btnRemoteResetDefaults') as HTMLButtonElement;
  const btnRemoteTest = container.querySelector('#btnRemoteTest') as HTMLButtonElement;
  const btnSens180 = container.querySelector('#btnSens180') as HTMLButtonElement;
  const btnSens280 = container.querySelector('#btnSens280') as HTMLButtonElement;
  const btnSens420 = container.querySelector('#btnSens420') as HTMLButtonElement;
  const btnSttSoniox = container.querySelector('#btnSttSoniox') as HTMLButtonElement;
  const btnSttDeepgram = container.querySelector('#btnSttDeepgram') as HTMLButtonElement;
  const keySonioxInput = container.querySelector('#keySoniox') as HTMLInputElement;
  const keyDeepgramInput = container.querySelector('#keyDeepgram') as HTMLInputElement;
  const keyGeminiInput = container.querySelector('#keyGemini') as HTMLInputElement;

  // Initialize input values
  scriptPasteArea.value = SAMPLE_PRESENTATION_SCRIPT;
  keySonioxInput.value = apiKeys.soniox;
  keyDeepgramInput.value = apiKeys.deepgram;
  keyGeminiInput.value = apiKeys.gemini;

  function escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderConversationLog(): void {
    if (conversationTurns.length === 0) {
      conversationLogList.innerHTML =
        '<div style="font-size:12px;color:#6f7a84;padding:8px 6px;">아직 기록된 대화가 없습니다.</div>';
      return;
    }
    conversationLogList.innerHTML = conversationTurns
      .map(
        (turn) =>
          `<div style="padding:6px 6px;border-bottom:1px solid #1d2226;">` +
          `<div style="font-size:13px;color:#e6eaee;line-height:1.35;word-break:break-word;">${escapeHtml(turn.original)}</div>` +
          (turn.translation
            ? `<div style="font-size:12px;color:#b9f5b0;line-height:1.35;word-break:break-word;">↳ ${escapeHtml(turn.translation)}</div>`
            : '') +
          `</div>`
      )
      .join('');
    // Auto-scroll to the newest entry at the bottom.
    conversationLogList.scrollTop = conversationLogList.scrollHeight;
  }

  function appendConversationTurn(original: string, translation?: string): void {
    conversationTurns.push({ original, translation });
    if (conversationTurns.length > MAX_CONVERSATION_LOG_ENTRIES) {
      conversationTurns.splice(0, conversationTurns.length - MAX_CONVERSATION_LOG_ENTRIES);
    }
    renderConversationLog();
  }

  function clearConversationLog(): void {
    conversationTurns.length = 0;
    renderConversationLog();
  }

  // Shared Work Knowledge UI (.txt / .md multi-file, in-memory only)
  function showKnowledgeStatus(message: string, isError: boolean): void {
    knowledgeFileStatus.textContent = message;
    knowledgeFileStatus.style.display = 'block';
    knowledgeFileStatus.style.color = isError ? '#fca5a5' : '#b9f5b0';
  }

  function renderKnowledgeList(): void {
    const files = knowledgeStore.listFiles();
    if (files.length === 0) {
      knowledgeFileList.innerHTML =
        '<div style="font-size:12px;color:#6f7a84;padding:4px 2px;">불러온 업무 지식 파일이 없습니다.</div>';
      return;
    }
    knowledgeFileList.innerHTML = files
      .map(
        (file) =>
          `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#101316;border:1px solid #262b31;border-radius:8px;padding:6px 10px;">` +
          `<span style="font-size:12px;color:#e6eaee;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(file.name)}</span>` +
          `<span style="display:flex;align-items:center;gap:8px;flex-shrink:0;">` +
          `<span style="font-size:11px;color:#929ca6;">${formatCharCount(file.charCount)}자</span>` +
          `<button type="button" data-knowledge-remove="${escapeHtml(file.name)}" aria-label="${escapeHtml(file.name)} 제거" style="padding:2px 8px;border-radius:6px;border:1px solid #3a2525;background:#201313;color:#fca5a5;font-size:12px;font-weight:700;line-height:1.2;cursor:pointer;">×</button>` +
          `</span></div>`
      )
      .join('');
  }

  function findKnowledgeRemoveName(event: Event): string | null {
    const target = (event as unknown as {
      target?: {
        dataset?: { knowledgeRemove?: string };
        closest?: (selector: string) => { dataset?: { knowledgeRemove?: string } } | null;
      } | null;
    })?.target;
    if (!target) return null;
    if (target.dataset?.knowledgeRemove) return target.dataset.knowledgeRemove;
    if (typeof target.closest === 'function') {
      const button = target.closest('[data-knowledge-remove]');
      if (button?.dataset?.knowledgeRemove) return button.dataset.knowledgeRemove;
    }
    return null;
  }

  function updateRemoteSignal(line: string | null): void {
    lastRemoteSignal = line;
    if (remoteSignalIndicator) {
      remoteSignalIndicator.textContent = line ?? REMOTE_SIGNAL_IDLE_TEXT;
    }
  }

  function applyRemoteSignalVisibility(): void {
    if (remoteSignalIndicator) {
      remoteSignalIndicator.textContent = lastRemoteSignal ?? REMOTE_SIGNAL_IDLE_TEXT;
      remoteSignalIndicator.style.display = remoteSignalVisible ? 'block' : 'none';
    }
    if (btnToggleRemoteSignal) {
      if (typeof btnToggleRemoteSignal.setAttribute === 'function') {
        btnToggleRemoteSignal.setAttribute('aria-pressed', remoteSignalVisible ? 'true' : 'false');
      }
      btnToggleRemoteSignal.style.border = remoteSignalVisible
        ? '1px solid #2f6a3c'
        : '1px solid #30373f';
      btnToggleRemoteSignal.style.background = remoteSignalVisible
        ? 'rgba(185, 245, 176, 0.12)'
        : '#101316';
      btnToggleRemoteSignal.style.color = remoteSignalVisible ? '#b9f5b0' : '#929ca6';
    }
  }

  // -------------------------------------------------------------------------
  // 2-slot remote learning UI (v0.1.3)
  // -------------------------------------------------------------------------
  const remoteFlashState: Record<RemoteSlot, boolean> = { prev: false, next: false };
  const remoteFlashTimers: Record<RemoteSlot, ReturnType<typeof setTimeout> | null> = {
    prev: null,
    next: null,
  };

  function applyRemoteSlotVisual(
    slot: RemoteSlot,
    badgeEl: HTMLElement,
    signalEl: HTMLElement,
    hintEl: HTMLElement,
    buttonEl: HTMLButtonElement
  ): void {
    const listening = remoteController.getListeningSlot() === slot;
    const binding = remoteController.getBindings()[slot];
    const flashing = remoteFlashState[slot];

    let border = '2px solid #344234';
    let background = '#101813';
    let badgeText = '기본값';
    let badgeBg = '#1c2a20';
    let badgeColor = '#89a887';
    let signalText = DEFAULT_SLOT_DESCRIPTION[slot];
    let hintText = '탭해서 학습';

    if (flashing) {
      border = '2px solid #34d399';
      background = '#123322';
      badgeText = '테스트 일치';
      badgeBg = '#34d399';
      badgeColor = '#062012';
      signalText = binding
        ? describeRemoteBinding(binding)
        : DEFAULT_SLOT_DESCRIPTION[slot];
      hintText = '초록색으로 깜빡임';
    } else if (listening) {
      border = '2px solid #f59e0b';
      background = '#241c0c';
      badgeText = '신호 기다리는 중';
      badgeBg = '#f59e0b';
      badgeColor = '#2a1a02';
      signalText = '인식 대기중…';
      hintText = '5초 내 아무 버튼/휠';
    } else if (binding) {
      border = '2px solid #34d399';
      background = '#12261a';
      badgeText = '등록 완료';
      badgeBg = '#34d399';
      badgeColor = '#062012';
      signalText = describeRemoteBinding(binding);
      hintText = '다시 탭하면 재설정';
    }

    if (buttonEl && buttonEl.style) {
      buttonEl.style.border = border;
      buttonEl.style.background = background;
    }
    if (badgeEl) {
      if (badgeEl.style) {
        badgeEl.style.background = badgeBg;
        badgeEl.style.color = badgeColor;
      }
      badgeEl.textContent = badgeText;
    }
    if (signalEl) {
      signalEl.textContent = signalText;
      if (signalEl.style) {
        signalEl.style.border = `1px solid ${listening ? '#f59e0b' : '#2f5a38'}`;
        signalEl.style.color = listening ? '#fbbf24' : '#b9f5b0';
      }
    }
    if (hintEl) {
      hintEl.textContent = hintText;
      if (hintEl.style) {
        hintEl.style.color = listening ? '#fbbf24' : '#89a887';
      }
    }
  }

  refreshRemoteLearnUI = (): void => {
    applyRemoteSlotVisual(
      'prev',
      remoteSlotPrevBadge,
      remoteSlotPrevSignal,
      remoteSlotPrevHint,
      remoteSlotPrev
    );
    applyRemoteSlotVisual(
      'next',
      remoteSlotNextBadge,
      remoteSlotNextSignal,
      remoteSlotNextHint,
      remoteSlotNext
    );
    if (remoteRawReadout) {
      remoteRawReadout.textContent = remoteController.getLastRawSignal() ?? '(없음)';
    }
    if (btnRemoteTest) {
      const testing = remoteController.isTestMode();
      btnRemoteTest.textContent = testing ? '테스트 중지 (켜짐)' : '테스트';
      if (typeof btnRemoteTest.setAttribute === 'function') {
        btnRemoteTest.setAttribute('aria-pressed', testing ? 'true' : 'false');
      }
      if (btnRemoteTest.style) {
        btnRemoteTest.style.background = testing ? '#f59e0b' : '#34d399';
        btnRemoteTest.style.border = testing ? '1px solid #f59e0b' : '1px solid #34d399';
        btnRemoteTest.style.color = testing ? '#2a1a02' : '#062012';
      }
    }
  };

  flashRemoteSlot = (slot: RemoteSlot): void => {
    remoteFlashState[slot] = true;
    if (remoteFlashTimers[slot] !== null) {
      clearTimeout(remoteFlashTimers[slot] as ReturnType<typeof setTimeout>);
    }
    remoteFlashTimers[slot] = setTimeout(() => {
      remoteFlashTimers[slot] = null;
      remoteFlashState[slot] = false;
      refreshRemoteLearnUI();
    }, 450);
    refreshRemoteLearnUI();
  };

  function render(): void {
    const isPresentation = currentMode === 'presentation';

    // Update Mode Buttons
    btnModePresentation.style.background = isPresentation ? 'rgba(185, 245, 176, 0.16)' : 'transparent';
    btnModePresentation.style.color = isPresentation ? '#b9f5b0' : '#929ca6';
    btnModeConversation.style.background = !isPresentation ? 'rgba(185, 245, 176, 0.16)' : 'transparent';
    btnModeConversation.style.color = !isPresentation ? '#b9f5b0' : '#929ca6';

    // Show/Hide presentation-specific panels
    eyesFreeRemotePanel.style.display = isPresentation ? 'flex' : 'none';
    remoteLearnPanel.style.display = isPresentation ? 'flex' : 'none';
    scriptPastePanel.style.display = isPresentation ? 'flex' : 'none';
    remoteSignalPanel.style.display = isPresentation ? 'flex' : 'none';
    conversationInfoPanel.style.display = !isPresentation ? 'flex' : 'none';
    applyRemoteSignalVisibility();
    refreshRemoteLearnUI();

    // Guidance Banner on Companion View
    if (currentGuidance) {
      companionGuidanceStatus.textContent = currentGuidance;
      companionGuidanceStatus.style.display = 'block';
    } else {
      companionGuidanceStatus.textContent = '';
      companionGuidanceStatus.style.display = 'none';
    }

    // Update Realtime Button
    if (isRunningRealtime) {
      btnStartRealtime.textContent = `■ 실시간 중지 (${currentStt.toUpperCase()})`;
      btnStartRealtime.style.borderColor = '#f87171';
      btnStartRealtime.style.background = 'linear-gradient(180deg, #381a1a 0%, #1f0e0e 100%)';
      btnStartRealtime.style.color = '#fca5a5';
      btnStartRealtime.style.boxShadow = '0 4px 20px rgba(248, 113, 113, 0.2)';
    } else {
      btnStartRealtime.textContent = `▶ 실시간 시작 (${currentStt.toUpperCase()})`;
      btnStartRealtime.style.borderColor = '#b9f5b0';
      btnStartRealtime.style.background = 'linear-gradient(180deg, #1f3622 0%, #0e1e10 100%)';
      btnStartRealtime.style.color = '#b9f5b0';
      btnStartRealtime.style.boxShadow = '0 4px 20px rgba(185, 245, 176, 0.22)';
    }

    // Render G2 Display Preview + push the same frame to the physical G2 lens
    const connectionStatus = isRunningRealtime ? sessionManager.status : 'disconnected';
    let viewModel: DisplayViewModel;
    if (isPresentation) {
      const displayState: PresentationDisplayState = {
        ...scriptSession.getDisplayState(connectionStatus),
        qaOverlay: presentationQaManager.overlay,
      };
      viewModel = renderDisplay(displayState);
      previewMount.innerHTML = renderG2DisplayHtml(viewModel);
      previewPageIndicator.textContent = `P. ${scriptSession.getCurrentPageIndex() + 1} / ${scriptSession.getTotalPages()}`;
    } else {
      const convState: ConversationDisplayState = {
        ...conversationState,
        answerSlots: conversationQaManager.answerSlots,
        connectionStatus,
      };
      viewModel = renderDisplay(convState);
      previewMount.innerHTML = renderG2DisplayHtml(viewModel);
      previewPageIndicator.textContent = `위 원문 · 아래 번역 (2분할 컨테이너)`;
    }
    glassesDisplay.update(viewModel);
  }

  // Event Listeners
  btnModePresentation.addEventListener('click', () => {
    currentMode = 'presentation';
    remoteController.setEnabled(true);
    presentationQaManager.resetQuestionBuffer();
    render();
  });

  btnModeConversation.addEventListener('click', () => {
    currentMode = 'conversation';
    remoteController.setEnabled(false); // Remote disabled in conversation mode
    conversationSentenceBuffer.reset();
    conversationState.originalLine = 'Waiting for partner speech...';
    conversationState.translationLine = '';
    conversationState.translationStatus = 'idle';
    conversationState.rollingLines = [
      { text: 'Waiting for partner speech...', tone: 'interim' },
      { text: '', tone: 'final' },
    ];
    render();
  });

  // 2-Slot remote learning controls
  function blurButton(el: HTMLButtonElement): void {
    const candidate = el as unknown as { blur?: () => void };
    if (typeof candidate.blur === 'function') {
      candidate.blur();
    }
  }

  remoteSlotPrev.addEventListener('click', () => {
    blurButton(remoteSlotPrev);
    remoteController.beginLearning('prev');
  });

  remoteSlotNext.addEventListener('click', () => {
    blurButton(remoteSlotNext);
    remoteController.beginLearning('next');
  });

  btnRemoteResetDefaults.addEventListener('click', () => {
    blurButton(btnRemoteResetDefaults);
    remoteController.restoreDefaultBindings();
  });

  btnRemoteTest.addEventListener('click', () => {
    blurButton(btnRemoteTest);
    remoteController.setTestMode(!remoteController.isTestMode());
  });

  btnStartRealtime.addEventListener('click', async () => {
    if (isRunningRealtime) {
      isRunningRealtime = false;
      if (currentMode === 'conversation') {
        clearConversationLog();
      }
      await sessionManager.stop();
      render();
      return;
    }

    currentGuidance = null;
    // Fresh session: clear any buffered sentence from a previous run.
    conversationSentenceBuffer.reset();
    presentationQaManager.resetQuestionBuffer();
    if (currentMode === 'conversation') {
      conversationState.originalLine = 'Waiting for partner speech...';
      conversationState.translationLine = '';
      conversationState.translationStatus = 'idle';
      conversationState.rollingLines = [
        { text: 'Waiting for partner speech...', tone: 'interim' },
        { text: '', tone: 'final' },
      ];
    }
    const currentKeys = {
      soniox: keySonioxInput.value.trim(),
      deepgram: keyDeepgramInput.value.trim(),
      gemini: keyGeminiInput.value.trim(),
    };

    // Keep Gemini client key and presentation script in sync
    geminiClient.setApiKey(currentKeys.gemini);
    if (currentMode === 'presentation') {
      presentationQaManager.setScript(scriptPasteArea.value);
    }

    // Connect Gemini translation hook for Deepgram, or clear for Soniox native translation
    if (currentStt === 'deepgram') {
      sessionManager.setTranslationHook(async (text, src) =>
        translateToKoreanWithNotice(text, src)
      );
    } else {
      sessionManager.setTranslationHook(undefined);
    }

    const startResult = await sessionManager.start({
      engine: currentStt,
      mode: currentMode,
      keys: currentKeys,
    });

    if (!startResult.success) {
      isRunningRealtime = false;
      currentGuidance = startResult.guideMessage ?? '키 필요';
      if (currentMode === 'conversation') {
        conversationState.originalLine = currentGuidance;
        conversationState.translationLine = '';
        conversationState.translationStatus = 'idle';
        conversationState.rollingLines = [
          { text: currentGuidance, tone: 'interim' },
          { text: '', tone: 'interim' },
        ];
      }
      render();
      return;
    }

    isRunningRealtime = true;
    render();
  });

  // Eyes-Free 2-Zone Remote Taps
  btnEyesFreePrev.addEventListener('click', () => {
    remoteController.triggerCommand('prev', 'touch');
  });

  btnEyesFreeNext.addEventListener('click', () => {
    remoteController.triggerCommand('next', 'touch');
  });

  btnClearConversationLog.addEventListener('click', () => {
    clearConversationLog();
  });

  btnToggleRemoteSignal.addEventListener('click', () => {
    remoteSignalVisible = !remoteSignalVisible;
    applyRemoteSignalVisibility();
  });

  btnEyesFreeStop.addEventListener('click', () => {
    isRunningRealtime = false;
    void sessionManager.stop();
    remoteController.triggerCommand('stop', 'touch');
    render();
  });

  // Script Paste Input
  scriptPasteArea.addEventListener('input', () => {
    scriptSession.setScript(scriptPasteArea.value);
    presentationQaManager.setScript(scriptPasteArea.value);
    hideScriptFileStatus();
    render();
  });

  // Script File Loader (.txt / .md / text/plain)
  let scriptFileLoadToken = 0;

  function showScriptFileStatus(message: string, isError: boolean): void {
    scriptFileStatus.textContent = message;
    scriptFileStatus.style.display = 'block';
    scriptFileStatus.style.color = isError ? '#fca5a5' : '#b9f5b0';
  }

  function hideScriptFileStatus(): void {
    scriptFileStatus.textContent = '';
    scriptFileStatus.style.display = 'none';
  }

  async function handleScriptFile(file: File): Promise<void> {
    const loadToken = ++scriptFileLoadToken;
    const meta = { name: file.name, type: file.type, size: file.size };

    try {
      // Validate type/size before reading so oversized files never enter memory.
      const metaError = checkScriptFileMeta(meta);
      if (metaError) {
        if (loadToken === scriptFileLoadToken) {
          showScriptFileStatus(metaError.message, true);
        }
        return;
      }

      let rawText: string;
      try {
        rawText = await file.text();
      } catch {
        if (loadToken === scriptFileLoadToken) {
          showScriptFileStatus('파일을 읽지 못했습니다', true);
        }
        return;
      }

      if (loadToken !== scriptFileLoadToken) {
        return;
      }

      const result = processScriptFile(meta, rawText);
      if (!result.ok) {
        showScriptFileStatus(result.message, true);
        return;
      }

      // Replace the textarea text, reset to page 1, and refresh the G2 preview.
      scriptPasteArea.value = result.content;
      scriptSession.setScript(result.content);
      presentationQaManager.setScript(result.content);
      render();
      showScriptFileStatus(
        formatLoadedScriptStatus(result.fileName, scriptSession.getTotalPages()),
        false
      );
    } finally {
      // Clear so picking the same file again triggers `change`.
      scriptFileInput.value = '';
    }
  }

  btnLoadScriptFile.addEventListener('click', () => {
    scriptFileInput.click();
  });

  scriptFileInput.addEventListener('change', () => {
    const file = scriptFileInput.files && scriptFileInput.files.length > 0
      ? scriptFileInput.files[0]
      : null;
    if (!file) {
      scriptFileInput.value = '';
      return;
    }
    void handleScriptFile(file);
  });

  // Shared Work Knowledge multi-file loader (.txt / .md / text/plain)
  let knowledgeLoadToken = 0;

  async function handleKnowledgeFiles(files: File[]): Promise<void> {
    const loadToken = ++knowledgeLoadToken;
    let addedCount = 0;
    const errors: string[] = [];

    try {
      for (const file of files) {
        const meta = { name: file.name, type: file.type, size: file.size };
        // Validate type/size before reading so oversized/unsupported files never enter memory.
        const metaError = checkScriptFileMeta(meta);
        if (metaError) {
          errors.push(`${file.name}: ${metaError.message}`);
          continue;
        }

        let rawText: string;
        try {
          rawText = await file.text();
        } catch {
          errors.push(`${file.name}: 파일을 읽지 못했습니다`);
          continue;
        }

        if (loadToken !== knowledgeLoadToken) {
          return;
        }

        const result = knowledgeStore.addFile(file.name, file.size, file.type, rawText);
        if (!result.ok) {
          errors.push(`${file.name}: ${result.error ?? '파일을 불러오지 못했습니다'}`);
          continue;
        }
        addedCount++;
      }

      if (loadToken !== knowledgeLoadToken) {
        return;
      }

      renderKnowledgeList();
      const totalFiles = knowledgeStore.listFiles().length;
      const totalChars = knowledgeStore.totalChars();

      if (addedCount > 0) {
        const summary = formatKnowledgeLoadedStatus(addedCount, totalFiles, totalChars);
        showKnowledgeStatus(
          errors.length > 0 ? `${summary} · 제외 ${errors.length}건 (${errors[0]})` : summary,
          false
        );
      } else if (errors.length > 0) {
        showKnowledgeStatus(
          errors.length > 1 ? `${errors[0]} 외 ${errors.length - 1}건` : errors[0],
          true
        );
      }
    } finally {
      // Clear so picking the same files again triggers `change`.
      if (loadToken === knowledgeLoadToken) {
        knowledgeFileInput.value = '';
      }
    }
  }

  btnLoadKnowledgeFiles.addEventListener('click', () => {
    knowledgeFileInput.click();
  });

  knowledgeFileInput.addEventListener('change', () => {
    const selected = knowledgeFileInput.files ? Array.from(knowledgeFileInput.files) : [];
    if (selected.length === 0) {
      knowledgeFileInput.value = '';
      return;
    }
    void handleKnowledgeFiles(selected);
  });

  btnClearKnowledgeFiles.addEventListener('click', () => {
    knowledgeStore.clear();
    renderKnowledgeList();
    showKnowledgeStatus(`전체 지움 (총 0개 · 0자)`, false);
  });

  knowledgeFileList.addEventListener('click', (event: Event) => {
    const removeName = findKnowledgeRemoveName(event);
    if (!removeName) return;
    if (!knowledgeStore.removeFile(removeName)) return;
    renderKnowledgeList();
    const totalFiles = knowledgeStore.listFiles().length;
    const totalChars = knowledgeStore.totalChars();
    showKnowledgeStatus(
      `삭제: ${removeName} (총 ${totalFiles}개 · ${formatCharCount(totalChars)}자)`,
      false
    );
  });

  // Sensitivity Presets
  function setSensitivity(ms: RemoteSensitivityMs): void {
    currentSensitivity = ms;
    remoteController.setSensitivity(ms);

    const buttons = [
      { el: btnSens180, ms: 180 },
      { el: btnSens280, ms: 280 },
      { el: btnSens420, ms: 420 },
    ];

    for (const b of buttons) {
      if (b.ms === ms) {
        b.el.style.border = '1px solid #b9f5b0';
        b.el.style.background = 'rgba(185, 245, 176, 0.12)';
        b.el.style.color = '#b9f5b0';
      } else {
        b.el.style.border = '1px solid #30373f';
        b.el.style.background = '#171a1d';
        b.el.style.color = '#929ca6';
      }
    }
  }

  btnSens180.addEventListener('click', () => setSensitivity(180));
  btnSens280.addEventListener('click', () => setSensitivity(280));
  btnSens420.addEventListener('click', () => setSensitivity(420));

  // STT Engine Toggle
  btnSttSoniox.addEventListener('click', () => {
    currentStt = 'soniox';
    sessionManager.setTranslationHook(undefined);
    btnSttSoniox.style.border = '1px solid #b9f5b0';
    btnSttSoniox.style.background = 'rgba(185, 245, 176, 0.12)';
    btnSttSoniox.style.color = '#b9f5b0';
    btnSttDeepgram.style.border = '1px solid #30373f';
    btnSttDeepgram.style.background = '#171a1d';
    btnSttDeepgram.style.color = '#929ca6';
    // Refresh the start/stop button label immediately (SONIOX / DEEPGRAM).
    render();
  });

  btnSttDeepgram.addEventListener('click', () => {
    currentStt = 'deepgram';
    sessionManager.setTranslationHook(async (text, src) =>
      translateToKoreanWithNotice(text, src)
    );
    btnSttDeepgram.style.border = '1px solid #b9f5b0';
    btnSttDeepgram.style.background = 'rgba(185, 245, 176, 0.12)';
    btnSttDeepgram.style.color = '#b9f5b0';
    btnSttSoniox.style.border = '1px solid #30373f';
    btnSttSoniox.style.background = '#171a1d';
    btnSttSoniox.style.color = '#929ca6';
    // Refresh the start/stop button label immediately (SONIOX / DEEPGRAM).
    render();
  });

  // Local Storage API Key auto-save (input debounce + paste + change)
  const apiKeyAutoSaveDebounceMs = Math.max(
    0,
    options?.apiKeyAutoSaveDebounceMs ?? API_KEY_AUTOSAVE_DEBOUNCE_MS
  );

  function bindApiKeyAutoSave(
    input: HTMLInputElement,
    field: 'soniox' | 'deepgram' | 'gemini',
    onSaved?: (value: string) => void
  ): void {
    let saveTimer: ReturnType<typeof setTimeout> | null = null;

    const persist = (): void => {
      const value = input.value.trim();
      saveApiKeys({ [field]: value });
      onSaved?.(value);
    };

    const schedule = (delayMs: number): void => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
      }
      saveTimer = setTimeout(() => {
        saveTimer = null;
        persist();
      }, delayMs);
    };

    // Typing / pasting saves automatically so a pasted key is never lost even
    // if the user forgets to blur/tap Save. The input stays type="password".
    input.addEventListener('input', () => schedule(apiKeyAutoSaveDebounceMs));
    input.addEventListener('paste', () => {
      // The pasted text lands in the field just after the paste event.
      schedule(20);
    });
    input.addEventListener('change', () => {
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      persist();
    });
  }

  bindApiKeyAutoSave(keySonioxInput, 'soniox');
  bindApiKeyAutoSave(keyDeepgramInput, 'deepgram');
  bindApiKeyAutoSave(keyGeminiInput, 'gemini', (value) => {
    geminiClient.setApiKey(value);
  });

  // Initial render
  renderConversationLog();
  renderKnowledgeList();
  render();

  return {
    dispose: () => {
      unsubscribeBridgeReady?.();
      glassesDisplay.dispose();
      remoteSignalMonitor.destroy();
      remoteController.destroy();
      if (remoteFlashTimers.prev !== null) clearTimeout(remoteFlashTimers.prev);
      if (remoteFlashTimers.next !== null) clearTimeout(remoteFlashTimers.next);
      sessionManager.destroy();
      conversationQaManager.destroy();
      presentationQaManager.destroy();
    },
    getSttEngine: () => currentStt,
    getSessionManager: () => sessionManager,
    getGuidanceMessage: () => currentGuidance,
    getGeminiClient: () => geminiClient,
    getConversationQaManager: () => conversationQaManager,
    getPresentationQaManager: () => presentationQaManager,
    getKnowledgeStore: () => knowledgeStore,
    getGlassesDisplay: () => glassesDisplay,
    getScriptSession: () => scriptSession,
    getRemoteController: () => remoteController,
  };
}
