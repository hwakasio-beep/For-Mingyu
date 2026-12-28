import { isQuestion, detectLanguage, type SupportedQuestionLanguage } from './question-detector.ts';
import { resolveKnowledgeContext, type KnowledgeContextProvider } from './knowledge-store.ts';
import type { GeminiApiClient, ConversationContextTurn } from '../gemini/gemini-client.ts';

export const CONVERSATION_AUTO_HIDE_MS = 5000;
export const MAX_RECENT_TURNS = 5;

export interface ConversationQaManagerOptions {
  geminiClient: GeminiApiClient;
  autoHideMs?: number;
  onAnswerSlotsChange?: (slots: [string, string]) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** Optional in-memory Work Knowledge store (shared with Presentation Mode). */
  knowledgeStore?: KnowledgeContextProvider;
}

export class ConversationQaManager {
  private readonly _geminiClient: GeminiApiClient;
  private readonly _autoHideMs: number;
  private readonly _onAnswerSlotsChange?: (slots: [string, string]) => void;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;
  private readonly _knowledgeStore?: KnowledgeContextProvider;

  private _answerSlots: [string, string] = ['', ''];
  private _latestConfirmedQuestion: string | null = null;
  private _autoHideTimer: unknown = null;
  private _activeRequestId = 0;
  /** Ring buffer of the last MAX_RECENT_TURNS finalized turns (original + optional translation). */
  private _recentTurns: ConversationContextTurn[] = [];

  constructor(options: ConversationQaManagerOptions) {
    this._geminiClient = options.geminiClient;
    this._autoHideMs = options.autoHideMs ?? CONVERSATION_AUTO_HIDE_MS;
    this._onAnswerSlotsChange = options.onAnswerSlotsChange;
    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn = options.clearTimeoutFn ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this._knowledgeStore = options.knowledgeStore;
  }

  public get answerSlots(): [string, string] {
    return this._answerSlots;
  }

  public get latestConfirmedQuestion(): string | null {
    return this._latestConfirmedQuestion;
  }

  /** Snapshot of the recent finalized turns (oldest to newest, capped at MAX_RECENT_TURNS). */
  public get recentTurns(): ConversationContextTurn[] {
    return this._recentTurns.map((turn) => ({ ...turn }));
  }

  public hasActiveAnswers(): boolean {
    return Boolean(this._answerSlots[0] || this._answerSlots[1]);
  }

  /**
   * Resets all answers, recent-turn context and cancels timers.
   */
  public reset(): void {
    this.clearTimer();
    this._latestConfirmedQuestion = null;
    this._recentTurns = [];
    this.setAnswerSlots(['', '']);
  }

  /**
   * Processes incoming transcript update from STT stream.
   * - Interim speech (isFinal: false) is ignored to prevent flickering.
   * - Every finalized transcript (statements & questions) is recorded in the recent-turn buffer.
   * - Confirmed question (isFinal: true) updates locked question and queries Gemini with the
   *   previous finalized turns (up to 5, excluding the current question itself).
   * - Korean (`ko`) utterances are the user's own speech: recorded in history but never trigger
   *   foreign-language reply suggestions.
   * - Confirmed statement (isFinal: true) starts 5s auto-hide timer without overwriting answers.
   */
  public async handleTranscript(event: {
    text: string;
    isFinal: boolean;
    language?: string;
    translation?: string;
  }): Promise<void> {
    const text = event.text.trim();
    if (!text || !event.isFinal) {
      return;
    }

    const lang: SupportedQuestionLanguage =
      event.language && event.language !== 'multi' && event.language !== 'unknown'
        ? (event.language.toLowerCase().slice(0, 2) as SupportedQuestionLanguage)
        : detectLanguage(text);

    // Previous finalized turns only (the current utterance is appended afterwards).
    const recentTurns = this._recentTurns.slice(-MAX_RECENT_TURNS);

    // Record every finalized turn (questions, statements, and Korean user speech).
    this.recordTurn({
      original: text,
      translation: event.translation?.trim() || undefined,
    });

    // Never generate English/foreign reply suggestions for the user's own Korean speech.
    const questionDetected = lang !== 'ko' && isQuestion(text, event.language);

    if (questionDetected) {
      // New confirmed question -> update latest-confirmed-question lock
      this._latestConfirmedQuestion = text;
      this.clearTimer();

      const requestId = ++this._activeRequestId;

      try {
        const knowledgeContext = resolveKnowledgeContext(this._knowledgeStore, text);
        const slots = await this._geminiClient.generateConversationSuggestions(
          text,
          lang,
          recentTurns,
          knowledgeContext
        );
        if (this._activeRequestId === requestId) {
          // Fresh reply supersedes any earlier statement's 5s countdown.
          this.clearTimer();
          this.setAnswerSlots(slots);
        }
      } catch {
        if (this._activeRequestId === requestId) {
          this.clearTimer();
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

  private recordTurn(turn: ConversationContextTurn): void {
    if (!turn.original.trim()) {
      return;
    }
    this._recentTurns.push(turn);
    if (this._recentTurns.length > MAX_RECENT_TURNS) {
      this._recentTurns.splice(0, this._recentTurns.length - MAX_RECENT_TURNS);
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
