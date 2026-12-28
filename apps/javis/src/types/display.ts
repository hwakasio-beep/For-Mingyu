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
  scriptLines: DisplayLine[]; // exactly 2 lines
  koreanMeaning: DisplayLine; // 1 line
  recommendedAnswer: DisplayLine; // 1 line
  totalLines: DisplayLine[]; // flattened 4 lines
}

export interface ConversationViewModel {
  type: 'conversation';
  statusDot: StatusDot;
  rollingLines: DisplayLine[]; // exactly 2 lines
  answerSlots: DisplayLine[]; // exactly 2 lines
  totalLines: DisplayLine[]; // flattened 4 lines
}

export type DisplayViewModel =
  | PresentationNormalViewModel
  | PresentationQaViewModel
  | ConversationViewModel;
