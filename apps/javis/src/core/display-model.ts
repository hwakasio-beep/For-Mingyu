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
  TextTone,
} from '../types/display.ts';
import type { ConnectionStatus } from '../types/app-state.ts';
import { G2_DISPLAY } from './display-constants.ts';
import { wrapText } from './text-wrap.ts';

/** Total visual lines that fit on the 576×288 Even G2 display (all modes). */
export const MAX_LINES = 4;

const LINE_BUDGET = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
const QA_QUESTION_PREFIX = 'Q. ';
const QA_ANSWER_PREFIX = 'A. ';

export function resolveStatusDot(connectionStatus: ConnectionStatus): StatusDot {
  return connectionStatus === 'connected' ? '●' : '!';
}

/**
 * Wraps one text block and lays it out over an exact number of display slots.
 * - Wraps at word boundaries with wrapText() (Korean 18~20 chars / English 34~36 chars).
 * - Only ellipsizes when the text genuinely exceeds the allotted slots.
 * - Padded remaining slots are blank lines.
 * - Lines after the first wrapped line carry `isContinuation: true`.
 */
function layoutBlock(
  text: string,
  tone: TextTone,
  slots: number,
  prefix = ''
): DisplayLine[] {
  const trimmed = text.trim();
  const prefixed = trimmed ? `${prefix}${trimmed}` : '';
  const lines: DisplayLine[] = [];

  if (prefixed) {
    const full = wrapText(prefixed, { maxBudget: LINE_BUDGET });
    const wrapped =
      full.length > slots
        ? wrapText(prefixed, {
            maxBudget: LINE_BUDGET,
            maxLines: slots,
            truncateWithEllipsis: true,
          })
        : full;
    wrapped.forEach((lineText, idx) => {
      lines.push(
        idx > 0
          ? { text: lineText, tone, isContinuation: true }
          : { text: lineText, tone }
      );
    });
  }

  while (lines.length < slots) {
    lines.push({ text: '', tone });
  }

  return lines.slice(0, slots);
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
 * Pure rendering function for the full-screen Presentation Q&A overlay.
 * Layout: Exactly 4 visual lines (576×288), the script is hidden while the overlay is open.
 * - Lines 0–1: Korean question wrapped across up to 2 full lines ("Q. …")
 * - Lines 2–3: English answer wrapped across up to 2 full lines ("A. …")
 *
 * Overflow safety: when a rare long Korean question needs 3 lines, Q takes lines 0–2
 * and the English answer keeps line 3 (3 + 1) so nothing is dropped unnecessarily.
 * The script page itself is left untouched and comes back intact when the overlay closes.
 */
export function renderPresentationQa(
  state: PresentationDisplayState
): PresentationQaViewModel {
  if (!state.qaOverlay) {
    throw new Error('qaOverlay state is required for renderPresentationQa');
  }

  const statusDot = resolveStatusDot(state.connectionStatus);
  const questionText = (state.qaOverlay.koreanMeaning ?? '').trim();
  const answerText = (state.qaOverlay.recommendedAnswer ?? '').trim();

  const questionPrefixed = questionText
    ? `${QA_QUESTION_PREFIX}${questionText}`
    : '';
  const questionNeeded = questionPrefixed
    ? wrapText(questionPrefixed, { maxBudget: LINE_BUDGET }).length
    : 0;

  // Default 2+2: Q on lines 0–1, A on lines 2–3.
  // A 3-line question borrows line 2 from the answer area (3+1) to keep the answer visible.
  const questionSlots =
    questionNeeded <= G2_DISPLAY.PRESENTATION_QA_QUESTION_LINES
      ? G2_DISPLAY.PRESENTATION_QA_QUESTION_LINES
      : G2_DISPLAY.PRESENTATION_QA_OVERFLOW_QUESTION_LINES;
  const answerSlots = MAX_LINES - questionSlots;

  const questionLines = layoutBlock(
    questionText,
    'final',
    questionSlots,
    QA_QUESTION_PREFIX
  );
  const answerLines = layoutBlock(
    answerText,
    'accent',
    answerSlots,
    QA_ANSWER_PREFIX
  );
  const totalLines = [...questionLines, ...answerLines].slice(0, MAX_LINES);

  return {
    type: 'presentation-qa',
    statusDot,
    questionLines,
    answerLines,
    totalLines,
  };
}

/**
 * Pure rendering function for Conversation mode.
 * Layout: Exactly 4 visual lines on the 576×288 screen.
 * - With suggested replies active: transcript lines 0–1 (wrapped at most 1 line each
 *   so a normal-length original/translation stays intact) + suggestion lines 2–3.
 *   A long transcript block may borrow an unused extra line when only one suggestion is active.
 * - Without suggested replies: the transcript gets the whole screen — rolling entry 0
 *   (original) wraps across lines 0–1 and rolling entry 1 (translation) across lines 2–3,
 *   so the whole sentence is visible on the glasses without single-line truncation.
 */
export function renderConversation(
  state: ConversationDisplayState
): ConversationViewModel {
  const statusDot = resolveStatusDot(state.connectionStatus);

  // Last 2 rolling entries: [older/original, latest/translation]
  const rollingRaw = state.rollingLines.slice(-G2_DISPLAY.CONVERSATION_ROLLING_LINES);
  const entries: Array<{ text: string; tone: 'final' | 'interim' }> = rollingRaw.map(
    (item) => ({
      text: (item.text ?? '').trim(),
      tone: item.tone,
    })
  );
  while (entries.length < G2_DISPLAY.CONVERSATION_ROLLING_LINES) {
    entries.unshift({ text: '', tone: 'interim' });
  }

  interface Block {
    text: string;
    tone: TextTone;
    need: number;
    alloc: number;
  }

  const rollingBlocks: Block[] = entries
    .map((entry) => ({
      text: entry.text,
      tone: entry.tone as TextTone,
      need: entry.text ? wrapText(entry.text, { maxBudget: LINE_BUDGET }).length : 0,
      alloc: 1,
    }))
    .filter((block) => block.need > 0);

  // Defensive: if the "translation" is just the original sentence echoed back
  // (e.g. a failed translation), show the sentence once instead of twice.
  if (
    rollingBlocks.length === 2 &&
    rollingBlocks[0].text.length > 0 &&
    rollingBlocks[0].text === rollingBlocks[1].text
  ) {
    rollingBlocks.splice(0, 1);
  }

  const answerBlocks: Block[] = state.answerSlots
    .map((text, idx) => ({
      text: (text ?? '').trim(),
      tone: (idx === 0 ? 'accent' : 'primary') as TextTone,
      need: 0,
      alloc: 0,
    }))
    .filter((block) => block.text.length > 0)
    .map((block) => ({
      ...block,
      need: wrapText(block.text, { maxBudget: LINE_BUDGET }).length,
      alloc: 1,
    }));

  if (answerBlocks.length === 0) {
    let rollingLines: DisplayLine[];
    if (rollingBlocks.length === 0) {
      rollingLines = [0, 1, 2, 3].map(() => ({ text: '', tone: 'interim' as TextTone }));
    } else if (rollingBlocks.length === 1) {
      // Single utterance: the full 4-line budget so the whole sentence is visible.
      rollingLines = layoutBlock(rollingBlocks[0].text, rollingBlocks[0].tone, MAX_LINES);
    } else {
      // Original across lines 0–1, translation across lines 2–3 (up to 2 lines each).
      const first = rollingBlocks[rollingBlocks.length - 2];
      const second = rollingBlocks[rollingBlocks.length - 1];
      rollingLines = [
        ...layoutBlock(first.text, first.tone, 2),
        ...layoutBlock(second.text, second.tone, 2),
      ];
    }
    return {
      type: 'conversation',
      statusDot,
      rollingLines,
      answerSlots: [],
      totalLines: rollingLines,
    };
  }

  // Suggested replies active: 1 line minimum per non-empty block, then give leftover
  // lines to blocks that still need more (latest translation first, then original, then replies).
  let usedLines = rollingBlocks.length + answerBlocks.length;
  const priority: Block[] = [
    ...rollingBlocks.slice().reverse(),
    ...answerBlocks,
  ];
  while (usedLines < MAX_LINES) {
    const target = priority.find((block) => block.alloc < block.need);
    if (!target) break;
    target.alloc += 1;
    usedLines += 1;
  }

  const rollingLines: DisplayLine[] = rollingBlocks.flatMap((block) =>
    layoutBlock(block.text, block.tone, block.alloc)
  );
  const answerLines: DisplayLine[] = answerBlocks.flatMap((block) =>
    layoutBlock(block.text, block.tone, block.alloc)
  );

  // Keep the suggestion area at the bottom: pad the transcript to 2 lines when room allows.
  const rollingTarget = Math.max(
    rollingLines.length,
    Math.min(2, MAX_LINES - answerLines.length)
  );
  while (rollingLines.length < rollingTarget) {
    rollingLines.push({ text: '', tone: 'interim' });
  }

  const totalLines: DisplayLine[] = [...rollingLines, ...answerLines];
  while (totalLines.length < MAX_LINES) {
    totalLines.push({ text: '', tone: 'interim' });
  }

  return {
    type: 'conversation',
    statusDot,
    rollingLines,
    answerSlots: answerLines,
    totalLines: totalLines.slice(0, MAX_LINES),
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
