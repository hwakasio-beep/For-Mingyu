import type { ConnectionStatus } from './app-state.ts';

export type TextTone = 'final' | 'interim' | 'muted' | 'accent' | 'primary';

export interface DisplayLine {
  text: string;
  tone: TextTone;
  isContinuation?: boolean;
}

/**
 * Status dot displayed at top right of the Even G2 display.
 * '●' when connected, '!' when disconnected / reconnecting.
 */
export type StatusDot = '●' | '!';

export interface PresentationQaOverlayState {
  questionText: string;
  koreanMeaning: string;
  recommendedAnswer: string;
}

export interface PresentationDisplayState {
  mode: 'presentation';
  scriptLines: string[];
  currentLineIndex: number;
  /**
   * Sentence-paginated page sentences (v0.1.4). When present these are the
   * exact COMPLETE sentences of the current page (1–4 sentences, e.g. page 1 =
   * sentences 1–4). `scriptLines`/`currentLineIndex` remain for backwards
   * compatibility.
   */
  pageLines?: string[];
  /** Kept for compatibility. v0.1.4 has no dim preview line (it is always null). */
  previewLine?: string | null;
  pageNumber?: number;
  totalPages?: number;
  connectionStatus: ConnectionStatus;
  qaOverlay?: PresentationQaOverlayState | null;
}

export type TranslationStatus = 'idle' | 'pending' | 'ready' | 'error';

export interface ConversationDisplayState {
  mode: 'conversation';
  /**
   * Backwards-compatible paired transcript lines: index 0 is ALWAYS the
   * original (rendered on top, lines 0–1) and index 1 is ALWAYS the
   * translation (rendered on bottom, lines 2–3). The explicit semantic slots
   * below take precedence when present.
   */
  rollingLines?: Array<{ text: string; tone: 'final' | 'interim' }>;
  /** Explicit semantic slot: spoken original — ALWAYS top (lines 0–1). */
  originalLine?: string;
  /** Explicit semantic slot: Korean translation — ALWAYS bottom (lines 2–3). */
  translationLine?: string;
  /** Translation state for the current original (pending → '번역 중…'). */
  translationStatus?: TranslationStatus;
  answerSlots: string[];
  connectionStatus: ConnectionStatus;
}

export type DisplayState = PresentationDisplayState | ConversationDisplayState;

export interface PresentationNormalViewModel {
  type: 'presentation-normal';
  statusDot: StatusDot;
  /** Current page: 1–4 COMPLETE sentences (never sliced, truncated or ellipsized). */
  currentLines: DisplayLine[];
  /** Always null in v0.1.4 (kept for compatibility; no dim preview line). */
  previewLine: DisplayLine | null;
  /** Flattened lines: the same 1–4 complete sentences as currentLines. */
  totalLines: DisplayLine[];
  pageNumber: number;
  totalPages: number;
}

export interface PresentationQaViewModel {
  type: 'presentation-qa';
  statusDot: StatusDot;
  /** Korean question wrapped as 'Q. …' — ALWAYS on top (2 lines, 3 for a long question). */
  questionLines: DisplayLine[];
  /** English answer wrapped as 'A. …' — ALWAYS on bottom (2 lines, or 1 with a 3-line question). */
  answerLines: DisplayLine[];
  /** Flattened visual lines for the 576×288 screen: exactly 4 lines (Q top, A bottom). */
  totalLines: DisplayLine[];
  /** Full Korean question text (no prefix) for the native-wrapping G2 top container. */
  questionFullText?: string;
  /** Full English answer text (no prefix) for the native-wrapping G2 bottom container. */
  answerFullText?: string;
}

export interface ConversationViewModel {
  type: 'conversation';
  statusDot: StatusDot;
  /**
   * Top block (original) followed by bottom block (translation):
   * - without suggestions: lines 0–1 original, lines 2–3 translation (4 lines)
   * - with suggestions: line 0 original, line 1 translation (2 lines)
   */
  rollingLines: DisplayLine[];
  /** Wrapped suggestion visual lines (0–2 lines; empty when no suggestions are active). */
  answerSlots: DisplayLine[];
  /** Explicit top block: original text lines (lines 0–1, or line 0 with suggestions). */
  originalLines: DisplayLine[];
  /** Explicit bottom block: translation lines (lines 2–3, or line 1 with suggestions). */
  translationLines: DisplayLine[];
  /** Flattened visual lines for the 576×288 screen: exactly 4 lines. */
  totalLines: DisplayLine[];
  /** Full original text (not line-clamped) for the G2 top container (native wrapping). */
  originalFullText?: string;
  /** Full translation text (pending/error placeholder included) for the G2 bottom container. */
  translationFullText?: string;
}

export type DisplayViewModel =
  | PresentationNormalViewModel
  | PresentationQaViewModel
  | ConversationViewModel;
