import { isQuestion } from './question-detector.ts';
import { resolveKnowledgeContext, type KnowledgeContextProvider } from './knowledge-store.ts';
import type { GeminiApiClient, PresentationQaResponse } from '../gemini/gemini-client.ts';
import type { PresentationQaOverlayState } from '../types/display.ts';
import type { RemoteCommand } from '../types/remote.ts';

export const PRESENTATION_QA_AUTO_HIDE_MS = 12000;

export interface PresentationQaManagerOptions {
  geminiClient: GeminiApiClient;
  autoHideMs?: number;
  onOverlayChange?: (overlay: PresentationQaOverlayState | null) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** Optional in-memory Work Knowledge store (shared with Conversation Mode). */
  knowledgeStore?: KnowledgeContextProvider;
}

export class PresentationQaManager {
  private readonly _geminiClient: GeminiApiClient;
  private readonly _autoHideMs: number;
  private readonly _onOverlayChange?: (overlay: PresentationQaOverlayState | null) => void;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;
  private readonly _knowledgeStore?: KnowledgeContextProvider;

  private _overlay: PresentationQaOverlayState | null = null;
  private _autoHideTimer: unknown = null;
  private _activeRequestId = 0;

  constructor(options: PresentationQaManagerOptions) {
    this._geminiClient = options.geminiClient;
    this._autoHideMs = options.autoHideMs ?? PRESENTATION_QA_AUTO_HIDE_MS;
    this._onOverlayChange = options.onOverlayChange;
    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn = options.clearTimeoutFn ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this._knowledgeStore = options.knowledgeStore;
  }

  public get overlay(): PresentationQaOverlayState | null {
    return this._overlay;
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
    if (command === 'next') {
      // Invalidate any in-flight Gemini request and cancel its timer so a late reply
      // never pops onto the next slide.
      this._activeRequestId++;
      this.clearTimer();
      return this.dismissOverlay();
    }
    return false;
  }

  /**
   * Processes incoming presentation STT transcript (English only).
   * Triggers Q&A overlay for finalized questions.
   */
  public async handleTranscript(event: {
    text: string;
    isFinal: boolean;
  }): Promise<void> {
    const text = event.text.trim();
    if (!text || !event.isFinal) {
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
      // Safe fallback: do not open broken overlay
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
  }
}
