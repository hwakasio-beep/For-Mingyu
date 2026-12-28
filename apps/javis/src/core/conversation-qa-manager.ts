import { isQuestion, detectLanguage, type SupportedQuestionLanguage } from './question-detector.ts';
import type { GeminiApiClient } from '../gemini/gemini-client.ts';

export const CONVERSATION_AUTO_HIDE_MS = 5000;

export interface ConversationQaManagerOptions {
  geminiClient: GeminiApiClient;
  autoHideMs?: number;
  onAnswerSlotsChange?: (slots: [string, string]) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
}

export class ConversationQaManager {
  private readonly _geminiClient: GeminiApiClient;
  private readonly _autoHideMs: number;
  private readonly _onAnswerSlotsChange?: (slots: [string, string]) => void;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;

  private _answerSlots: [string, string] = ['', ''];
  private _latestConfirmedQuestion: string | null = null;
  private _autoHideTimer: unknown = null;
  private _activeRequestId = 0;

  constructor(options: ConversationQaManagerOptions) {
    this._geminiClient = options.geminiClient;
    this._autoHideMs = options.autoHideMs ?? CONVERSATION_AUTO_HIDE_MS;
    this._onAnswerSlotsChange = options.onAnswerSlotsChange;
    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn = options.clearTimeoutFn ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  public get answerSlots(): [string, string] {
    return this._answerSlots;
  }

  public get latestConfirmedQuestion(): string | null {
    return this._latestConfirmedQuestion;
  }

  public hasActiveAnswers(): boolean {
    return Boolean(this._answerSlots[0] || this._answerSlots[1]);
  }

  /**
   * Resets all answers and cancels timers.
   */
  public reset(): void {
    this.clearTimer();
    this._latestConfirmedQuestion = null;
    this.setAnswerSlots(['', '']);
  }

  /**
   * Processes incoming transcript update from STT stream.
   * - Interim speech (isFinal: false) is ignored to prevent flickering.
   * - Confirmed question (isFinal: true) updates locked question and queries Gemini.
   * - Confirmed statement (isFinal: true) starts 5s auto-hide timer without overwriting answers.
   */
  public async handleTranscript(event: {
    text: string;
    isFinal: boolean;
    language?: string;
  }): Promise<void> {
    const text = event.text.trim();
    if (!text || !event.isFinal) {
      return;
    }

    const questionDetected = isQuestion(text, event.language);

    if (questionDetected) {
      // New confirmed question -> update latest-confirmed-question lock
      this._latestConfirmedQuestion = text;
      this.clearTimer();

      const lang: SupportedQuestionLanguage =
        (event.language && event.language !== 'multi' && event.language !== 'unknown'
          ? (event.language.toLowerCase().slice(0, 2) as SupportedQuestionLanguage)
          : detectLanguage(text));

      const requestId = ++this._activeRequestId;

      try {
        const slots = await this._geminiClient.generateConversationSuggestions(text, lang);
        if (this._activeRequestId === requestId) {
          this.setAnswerSlots(slots);
        }
      } catch {
        if (this._activeRequestId === requestId) {
          this.setAnswerSlots(['', '']);
        }
      }
    } else {
      // Plain statement: if answers are active, schedule 5s auto-hide without flickering
      if (this.hasActiveAnswers()) {
        this.scheduleAutoHide();
      }
    }
  }

  private scheduleAutoHide(): void {
    this.clearTimer();
    this._autoHideTimer = this._setTimeoutFn(() => {
      this._autoHideTimer = null;
      this.setAnswerSlots(['', '']);
      this._latestConfirmedQuestion = null;
    }, this._autoHideMs);
  }

  private clearTimer(): void {
    if (this._autoHideTimer !== null) {
      this._clearTimeoutFn(this._autoHideTimer);
      this._autoHideTimer = null;
    }
  }

  private setAnswerSlots(slots: [string, string]): void {
    this._answerSlots = slots;
    this._onAnswerSlotsChange?.(slots);
  }

  public destroy(): void {
    this.clearTimer();
    this._activeRequestId++;
  }
}
