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
  connectionStatus: ConnectionStatus;
  qaOverlay?: PresentationQaOverlayState | null;
}

export interface ConversationDisplayState {
  mode: 'conversation';
  rollingLines: Array<{ text: string; tone: 'final' | 'interim' }>;
  answerSlots: string[];
  connectionStatus: ConnectionStatus;
}

export type DisplayState = PresentationDisplayState | ConversationDisplayState;

export interface PresentationNormalViewModel {
  type: 'presentation-normal';
  statusDot: StatusDot;
  currentLines: DisplayLine[]; // exactly up to 3 lines (bright/final)
  previewLine: DisplayLine | null; // exactly 1 line (dim/interim/preview)
  totalLines: DisplayLine[]; // flattened 4 lines for direct rendering
  pageNumber: number;
  totalPages: number;
}

export interface PresentationQaViewModel {
  type: 'presentation-qa';
  statusDot: StatusDot;
  /** Korean question wrapped as 'Q. …': 2 lines normally, 3 lines when a long question overflows. */
  questionLines: DisplayLine[];
  /** English answer wrapped as 'A. …': 2 lines normally, 1 line when the question takes 3 lines. */
  answerLines: DisplayLine[];
  /** Flattened visual lines for the 576×288 screen: exactly 4 lines (question lines then answer lines). */
  totalLines: DisplayLine[];
}

export interface ConversationViewModel {
  type: 'conversation';
  statusDot: StatusDot;
  /** Wrapped transcript visual lines (2 lines with suggestions active; up to 4 lines without suggestions). */
  rollingLines: DisplayLine[];
  /** Wrapped suggestion visual lines (0–3 lines; empty when no suggestions are active). */
  answerSlots: DisplayLine[];
  /** Flattened visual lines for the 576×288 screen: exactly 4 lines. */
  totalLines: DisplayLine[];
}

export type DisplayViewModel =
  | PresentationNormalViewModel
  | PresentationQaViewModel
  | ConversationViewModel;
