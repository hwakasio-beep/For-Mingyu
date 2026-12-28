import { isQuestion } from './question-detector.ts';
import { resolveKnowledgeContext, type KnowledgeContextProvider } from './knowledge-store.ts';
import { SentenceAccumulator, type SentenceAccumulatorOptions } from './sentence-buffer.ts';
import { G2_DISPLAY } from './display-constants.ts';
import { normalizeSpaces } from './sentence.ts';
import type { GeminiApiClient, PresentationQaResponse } from '../gemini/gemini-client.ts';
import type { PresentationQaOverlayState } from '../types/display.ts';
import type { RemoteCommand } from '../types/remote.ts';

export const PRESENTATION_QA_AUTO_HIDE_MS = 12000;
export const PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE =
  '번역 오류: 질문을 한국어로 번역하지 못했습니다.';
/** Audience questions may be longer than conversation lines: cap at 3 lines without punctuation. */
export const PRESENTATION_QA_MAX_QUESTION_LINES = 3;

export interface PresentationQaManagerOptions {
  geminiClient: GeminiApiClient;
  autoHideMs?: number;
  onOverlayChange?: (overlay: PresentationQaOverlayState | null) => void;
  /** Clean banner message when the Korean question translation fails. */
  onTranslationError?: (message: string) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** Optional in-memory Work Knowledge store (shared with Conversation Mode). */
  knowledgeStore?: KnowledgeContextProvider;
  /** Overrides for the question sentence accumulator (tests). */
  questionBufferOptions?: SentenceAccumulatorOptions;
}

export class PresentationQaManager {
  private readonly _geminiClient: GeminiApiClient;
  private readonly _autoHideMs: number;
  private _onOverlayChange?: (overlay: PresentationQaOverlayState | null) => void;
  private _onTranslationError?: (message: string) => void;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;
  private readonly _knowledgeStore?: KnowledgeContextProvider;
  private readonly _questionBuffer: SentenceAccumulator;

  private _overlay: PresentationQaOverlayState | null = null;
  private _autoHideTimer: unknown = null;
  private _activeRequestId = 0;

  constructor(options: PresentationQaManagerOptions) {
    this._geminiClient = options.geminiClient;
    this._autoHideMs = options.autoHideMs ?? PRESENTATION_QA_AUTO_HIDE_MS;
    this._onOverlayChange = options.onOverlayChange;
    this._onTranslationError = options.onTranslationError;
    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn = options.clearTimeoutFn ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this._knowledgeStore = options.knowledgeStore;
    this._questionBuffer = new SentenceAccumulator(
      options.questionBufferOptions ?? {
        maxBudget: G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT,
        maxLines: PRESENTATION_QA_MAX_QUESTION_LINES,
      }
    );
  }

  public get overlay(): PresentationQaOverlayState | null {
    return this._overlay;
  }

  /** Re-binds UI callbacks (used when the companion view receives an injected manager). */
  public setCallbacks(callbacks: {
    onOverlayChange?: (overlay: PresentationQaOverlayState | null) => void;
    onTranslationError?: (message: string) => void;
  }): void {
    if (callbacks.onOverlayChange) this._onOverlayChange = callbacks.onOverlayChange;
    if (callbacks.onTranslationError) this._onTranslationError = callbacks.onTranslationError;
  }

  public isOverlayActive(): boolean {
    return this._overlay !== null;
  }

  /**
   * Preloads presentation script into Gemini context (called once at start or on paste).
   */
  public setScript(script: string): void {
    this._geminiClient.preloadPresentationScript(script);
  }

  /** Clears the in-progress question buffer (e.g. when the live session restarts). */
  public resetQuestionBuffer(): void {
    this._questionBuffer.reset();
  }

  /**
   * Immediately dismisses the Q&A overlay (e.g. when Page Pro Max next slide is pressed).
   */
  public dismissOverlay(): boolean {
    if (!this._overlay) {
      return false;
    }
    this.clearTimer();
    this._overlay = null;
    this._onOverlayChange?.(null);
    return true;
  }

  /**
   * Handles remote command interaction.
   * If 'next' command arrives while Q&A overlay is showing, dismisses the overlay immediately.
   */
  public handleRemoteCommand(command: RemoteCommand): boolean {
    if (command === 'next' || command === 'prev') {
      // Invalidate any in-flight Gemini request and cancel its timer so a late reply
      // never pops onto the next slide.
      this._activeRequestId++;
      this.clearTimer();
      return this.dismissOverlay();
    }
    return false;
  }

  private notifyTranslationError(message: string): void {
    try {
      this._onTranslationError?.(message);
    } catch {
      // Listener failures must never break the Q&A pipeline
    }
  }

  /**
   * Processes incoming presentation STT transcript (English only).
   *
   * Short finalized chunks (1–3 words) are accumulated into ONE complete English
   * sentence (ending `. ? !` or the 3-line cap) before Gemini is called, so a
   * question never flashes partial overlays. Interim fragments never trigger.
   */
  public async handleTranscript(event: {
    text: string;
    isFinal: boolean;
    segmentIndex?: number;
  }): Promise<void> {
    const update = this._questionBuffer.push({
      text: event.text,
      isFinal: event.isFinal,
      segmentIndex: event.segmentIndex,
    });

    // Only a complete, finalized sentence triggers the Q&A overlay.
    if (!update.sentenceFinalized || !update.finalizedOriginal) {
      return;
    }

    const text = normalizeSpaces(update.finalizedOriginal);
    if (!text) {
      return;
    }

    // Presentation mode is strictly English questions
    const questionDetected = isQuestion(text, 'en');
    if (!questionDetected) {
      return;
    }

    const requestId = ++this._activeRequestId;

    try {
      const knowledgeContext = resolveKnowledgeContext(this._knowledgeStore, text);
      const response: PresentationQaResponse =
        await this._geminiClient.generatePresentationAnswer(text, undefined, knowledgeContext);

      if (this._activeRequestId !== requestId) {
        return;
      }

      const koreanMeaning = normalizeSpaces(response.koreanMeaning ?? '');
      const isEcho =
        koreanMeaning.length > 0 &&
        koreanMeaning.toLowerCase() === text.toLowerCase();
      if (
        response.translationFailed === true ||
        koreanMeaning.length === 0 ||
        isEcho
      ) {
        // Clean error banner instead of a broken/duplicated overlay.
        this.clearTimer();
        this._overlay = null;
        this._onOverlayChange?.(null);
        this.notifyTranslationError(PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE);
        return;
      }

      const overlay: PresentationQaOverlayState = {
        questionText: text,
        koreanMeaning: response.koreanMeaning,
        recommendedAnswer: response.recommendedAnswer,
      };

      this.clearTimer();
      this._overlay = overlay;
      this._onOverlayChange?.(overlay);

      // Start 12-second auto-dismiss timer
      this.scheduleAutoHide();
    } catch {
      if (this._activeRequestId !== requestId) {
        return;
      }
      this.notifyTranslationError(PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE);
    }
  }

  private scheduleAutoHide(): void {
    this.clearTimer();
    this._autoHideTimer = this._setTimeoutFn(() => {
      this._autoHideTimer = null;
      this._overlay = null;
      this._onOverlayChange?.(null);
    }, this._autoHideMs);
  }

  private clearTimer(): void {
    if (this._autoHideTimer !== null) {
      this._clearTimeoutFn(this._autoHideTimer);
      this._autoHideTimer = null;
    }
  }

  public destroy(): void {
    this.clearTimer();
    this._activeRequestId++;
    this._overlay = null;
    this._questionBuffer.reset();
  }
}
