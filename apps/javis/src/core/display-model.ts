import type {
  DisplayLine,
  DisplayState,
  DisplayViewModel,
  PresentationDisplayState,
  PresentationNormalViewModel,
  PresentationQaViewModel,
  ConversationDisplayState,
  ConversationViewModel,
  StatusDot,
} from '../types/display.ts';
import type { ConnectionStatus } from '../types/app-state.ts';
import { G2_DISPLAY } from './display-constants.ts';

export function resolveStatusDot(connectionStatus: ConnectionStatus): StatusDot {
  return connectionStatus === 'connected' ? '●' : '!';
}

/**
 * Pure rendering function for Presentation Normal mode.
 * Layout: Exactly 4 lines total
 * - Current 3 lines (bright/final tone, prominent)
 * - Next 1 line (dim/interim tone, preview)
 */
export function renderPresentationNormal(
  state: PresentationDisplayState
): PresentationNormalViewModel {
  const statusDot = resolveStatusDot(state.connectionStatus);
  const totalScriptLines = state.scriptLines.length;
  const currentStart = Math.max(0, state.currentLineIndex);

  const currentRaw = state.scriptLines.slice(
    currentStart,
    currentStart + G2_DISPLAY.PRESENTATION_CURRENT_LINES
  );

  const currentLines: DisplayLine[] = currentRaw.map((text) => ({
    text,
    tone: 'final',
  }));

  // Pad currentLines up to 3 lines if at the end of a short script
  while (currentLines.length < G2_DISPLAY.PRESENTATION_CURRENT_LINES) {
    currentLines.push({ text: '', tone: 'final' });
  }

  const previewIdx = currentStart + G2_DISPLAY.PRESENTATION_CURRENT_LINES;
  const previewText = previewIdx < totalScriptLines ? state.scriptLines[previewIdx] : '';
  const previewLine: DisplayLine | null = previewText
    ? { text: previewText, tone: 'interim' }
    : null;

  const totalLines: DisplayLine[] = [
    ...currentLines,
    previewLine ?? { text: '', tone: 'interim' },
  ];

  const linesPerPage = G2_DISPLAY.PRESENTATION_CURRENT_LINES;
  const totalPages = Math.max(1, Math.ceil(totalScriptLines / linesPerPage));
  const pageNumber = Math.min(totalPages, Math.floor(currentStart / linesPerPage) + 1);

  return {
    type: 'presentation-normal',
    statusDot,
    currentLines,
    previewLine,
    totalLines,
    pageNumber,
    totalPages,
  };
}

/**
 * Pure rendering function for Presentation Q&A reserved overlay mode.
 * Layout: Exactly 4 lines total
 * - Script context 2 lines (muted/interim tone)
 * - Bottom panel: Korean meaning 1 line (muted) + English answer 1 line (accent/final)
 */
export function renderPresentationQa(
  state: PresentationDisplayState
): PresentationQaViewModel {
  if (!state.qaOverlay) {
    throw new Error('qaOverlay state is required for renderPresentationQa');
  }

  const statusDot = resolveStatusDot(state.connectionStatus);
  const currentStart = Math.max(0, state.currentLineIndex);

  const rawScript = state.scriptLines.slice(
    currentStart,
    currentStart + G2_DISPLAY.PRESENTATION_QA_SCRIPT_LINES
  );

  const scriptLines: DisplayLine[] = rawScript.map((text) => ({
    text,
    tone: 'muted',
  }));

  while (scriptLines.length < G2_DISPLAY.PRESENTATION_QA_SCRIPT_LINES) {
    scriptLines.push({ text: '', tone: 'muted' });
  }

  const koreanMeaning: DisplayLine = {
    text: state.qaOverlay.koreanMeaning,
    tone: 'muted',
  };

  const recommendedAnswer: DisplayLine = {
    text: state.qaOverlay.recommendedAnswer,
    tone: 'accent',
  };

  const totalLines: DisplayLine[] = [
    scriptLines[0],
    scriptLines[1],
    koreanMeaning,
    recommendedAnswer,
  ];

  return {
    type: 'presentation-qa',
    statusDot,
    scriptLines,
    koreanMeaning,
    recommendedAnswer,
    totalLines,
  };
}

/**
 * Pure rendering function for Conversation mode.
 * Layout: Exactly 4 lines total
 * - 2-line rolling transcript area (tones: 'final' or 'interim')
 * - 2-line recommended answer slots (tone: 'accent' / 'primary')
 */
export function renderConversation(
  state: ConversationDisplayState
): ConversationViewModel {
  const statusDot = resolveStatusDot(state.connectionStatus);

  // Take the last 2 lines of rolling transcript
  const rollingRaw = state.rollingLines.slice(-G2_DISPLAY.CONVERSATION_ROLLING_LINES);
  const rollingLines: DisplayLine[] = rollingRaw.map((item) => ({
    text: item.text,
    tone: item.tone,
  }));

  while (rollingLines.length < G2_DISPLAY.CONVERSATION_ROLLING_LINES) {
    rollingLines.unshift({ text: '', tone: 'interim' });
  }

  const answerSlots: DisplayLine[] = [
    { text: state.answerSlots[0] || '', tone: 'accent' },
    { text: state.answerSlots[1] || '', tone: 'primary' },
  ];

  const totalLines: DisplayLine[] = [
    rollingLines[0],
    rollingLines[1],
    answerSlots[0],
    answerSlots[1],
  ];

  return {
    type: 'conversation',
    statusDot,
    rollingLines,
    answerSlots,
    totalLines,
  };
}

/**
 * Main dispatcher to render any display state into its view model.
 */
export function renderDisplay(state: DisplayState): DisplayViewModel {
  if (state.mode === 'presentation') {
    if (state.qaOverlay) {
      return renderPresentationQa(state);
    }
    return renderPresentationNormal(state);
  }

  return renderConversation(state);
}
