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
  TranslationStatus,
} from '../types/display.ts';
import type { ConnectionStatus } from '../types/app-state.ts';
import { G2_DISPLAY } from './display-constants.ts';
import { wrapText } from './text-wrap.ts';
import { splitSentences } from './sentence.ts';

/** Total visual lines that fit on the 576×288 Even G2 display (all modes). */
export const MAX_LINES = 4;

/** Bottom-line placeholder while the Korean translation has not arrived yet. */
export const TRANSLATION_PENDING_TEXT = '번역 중…';
/** Bottom-line placeholder when the translation request failed. */
export const TRANSLATION_ERROR_TEXT = '번역 오류';

const LINE_BUDGET = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
const QA_QUESTION_PREFIX = 'Q. ';
const QA_ANSWER_PREFIX = 'A. ';

export function resolveStatusDot(connectionStatus: ConnectionStatus): StatusDot {
  return connectionStatus === 'connected' ? '●' : '!';
}

/**
 * Picks the longest prefix of `text` that ends at a COMPLETE sentence boundary
 * and fits in `slots` wrapped lines. Returns null when even the first sentence
 * does not fit (then the caller falls back to word-boundary ellipsis, never a
 * mid-word cut).
 */
function fitAtTextBoundary(text: string, prefix: string, slots: number): string | null {
  const fits = (candidate: string): boolean =>
    wrapText(`${prefix}${candidate}`, { maxBudget: LINE_BUDGET }).length <= slots;

  const sentences = splitSentences(text);
  if (sentences.length <= 1) {
    return null;
  }
  let best = '';
  for (let k = 1; k < sentences.length; k += 1) {
    const candidate = sentences.slice(0, k).join(' ');
    if (fits(candidate)) {
      best = candidate;
    } else {
      break;
    }
  }
  return best || null;
}

/**
 * Wraps one text block and lays it out over an exact number of display slots.
 * - Wraps at word boundaries with wrapText() (Korean 18~20 chars / English 34~36 chars).
 * - When text exceeds the allotted slots, prefers dropping whole trailing
 *   sentences/clauses (sentenceAware) so a sentence is never cut mid-way.
 * - Only as a last resort is the overflowing text ellipsized at a word boundary.
 * - Padded remaining slots are blank lines.
 * - Lines after the first wrapped line carry `isContinuation: true`.
 */
function layoutBlock(
  text: string,
  tone: TextTone,
  slots: number,
  prefix = '',
  options: { sentenceAware?: boolean } = {}
): DisplayLine[] {
  const trimmed = text.trim();
  const prefixed = trimmed ? `${prefix}${trimmed}` : '';
  const lines: DisplayLine[] = [];

  if (prefixed) {
    const full = wrapText(prefixed, { maxBudget: LINE_BUDGET });
    let wrapped: string[];
    if (full.length <= slots) {
      wrapped = full;
    } else {
      const fitted = options.sentenceAware
        ? fitAtTextBoundary(trimmed, prefix, slots)
        : null;
      if (fitted) {
        wrapped = wrapText(`${prefix}${fitted}`, { maxBudget: LINE_BUDGET }).slice(0, slots);
      } else {
        wrapped = wrapText(prefixed, {
          maxBudget: LINE_BUDGET,
          maxLines: slots,
          truncateWithEllipsis: true,
        });
      }
    }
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
 * Layout: exactly 4 lines total.
 * - Sentence-paginated page state (`pageLines`): shows that page verbatim
 *   (3 bright lines + 1 dim preview of the next page, OR 4 bright lines when a
 *   single sentence fills the whole screen with no preview).
 * - Legacy state (`scriptLines` + `currentLineIndex`): 3 current lines + 1 preview.
 */
export function renderPresentationNormal(
  state: PresentationDisplayState
): PresentationNormalViewModel {
  const statusDot = resolveStatusDot(state.connectionStatus);
  const totalScriptLines = state.scriptLines.length;

  let currentLines: DisplayLine[];
  let previewLine: DisplayLine | null;
  let pageNumber: number;
  let totalPages: number;

  if (Array.isArray(state.pageLines) && state.pageLines.length > 0) {
    const visible = state.pageLines.slice(0, MAX_LINES);
    currentLines = visible.map((text) => ({ text, tone: 'final' as TextTone }));
    const fullScreenPage = visible.length >= MAX_LINES;

    if (!fullScreenPage) {
      while (currentLines.length < G2_DISPLAY.PRESENTATION_CURRENT_LINES) {
        currentLines.push({ text: '', tone: 'final' });
      }
    }

    const previewText = fullScreenPage ? '' : (state.previewLine ?? '').trim();
    previewLine = previewText ? { text: previewText, tone: 'interim' } : null;

    totalPages = Math.max(1, state.totalPages ?? 1);
    pageNumber = Math.min(totalPages, Math.max(1, state.pageNumber ?? 1));
  } else {
    const currentStart = Math.max(0, state.currentLineIndex);

    const currentRaw = state.scriptLines.slice(
      currentStart,
      currentStart + G2_DISPLAY.PRESENTATION_CURRENT_LINES
    );

    currentLines = currentRaw.map((text) => ({
      text,
      tone: 'final',
    }));

    // Pad currentLines up to 3 lines if at the end of a short script
    while (currentLines.length < G2_DISPLAY.PRESENTATION_CURRENT_LINES) {
      currentLines.push({ text: '', tone: 'final' });
    }

    const previewIdx = currentStart + G2_DISPLAY.PRESENTATION_CURRENT_LINES;
    const previewText = previewIdx < totalScriptLines ? state.scriptLines[previewIdx] : '';
    previewLine = previewText
      ? { text: previewText, tone: 'interim' }
      : null;

    const linesPerPage = G2_DISPLAY.PRESENTATION_CURRENT_LINES;
    totalPages = Math.max(1, Math.ceil(totalScriptLines / linesPerPage));
    pageNumber = Math.min(totalPages, Math.floor(currentStart / linesPerPage) + 1);
  }

  const totalLines: DisplayLine[] = [
    ...currentLines,
    previewLine ?? { text: '', tone: 'interim' },
  ].slice(0, MAX_LINES);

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
 * Layout: exactly 4 visual lines (576×288), the script is hidden while open.
 * - Lines 0–1 (or 0–2 for a long question): Korean question ("Q. …") — ALWAYS TOP
 * - Lines 2–3 (or line 3 for a long question): English answer ("A. …") — ALWAYS BOTTOM
 *
 * Overflow safety: when a long Korean question needs 3 lines, Q takes lines 0–2
 * and the English answer keeps line 3 (3 + 1) so nothing is dropped unnecessarily.
 * Overflowing text drops whole trailing sentences/clauses first (no mid-sentence
 * ellipsis); word-boundary ellipsis is only the final fallback.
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
  // A 3-line question borrows line 2 from the answer area (3+1) so the answer stays visible.
  const questionSlots =
    questionNeeded <= G2_DISPLAY.PRESENTATION_QA_QUESTION_LINES
      ? G2_DISPLAY.PRESENTATION_QA_QUESTION_LINES
      : G2_DISPLAY.PRESENTATION_QA_OVERFLOW_QUESTION_LINES;
  const answerSlots = MAX_LINES - questionSlots;

  const questionLines = layoutBlock(
    questionText,
    'final',
    questionSlots,
    QA_QUESTION_PREFIX,
    { sentenceAware: true }
  );
  const answerLines = layoutBlock(
    answerText,
    'accent',
    answerSlots,
    QA_ANSWER_PREFIX,
    { sentenceAware: true }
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

interface ResolvedSlots {
  originalText: string;
  originalTone: TextTone;
  translationText: string;
  translationTone: TextTone;
  status: TranslationStatus;
  usedSemanticFields: boolean;
}

/**
 * Resolves the explicit semantic slots. `rollingLines[0]` is ALWAYS original
 * and `rollingLines[1]` is ALWAYS translation; explicit `originalLine` /
 * `translationLine` take precedence.
 */
function resolveConversationSlots(state: ConversationDisplayState): ResolvedSlots {
  const legacyOriginal = state.rollingLines?.[0];
  const legacyTranslation = state.rollingLines?.[1];
  const usedSemanticFields =
    typeof state.originalLine === 'string' || typeof state.translationLine === 'string';

  const originalText = (usedSemanticFields
    ? state.originalLine ?? ''
    : legacyOriginal?.text ?? ''
  ).trim();

  let translationText = (usedSemanticFields
    ? state.translationLine ?? ''
    : legacyTranslation?.text ?? ''
  ).trim();

  // Defensive: if the "translation" is just the original echoed back (failed
  // translation), never render the sentence twice.
  if (translationText && translationText === originalText) {
    translationText = '';
  }

  const status: TranslationStatus =
    state.translationStatus ?? (usedSemanticFields ? 'idle' : 'idle');

  const originalTone: TextTone = legacyOriginal?.tone ?? 'interim';
  let translationTone: TextTone = legacyTranslation?.tone ?? 'final';
  if (status === 'pending' || status === 'error') {
    translationTone = 'interim';
  }

  return {
    originalText,
    originalTone,
    translationText,
    translationTone,
    status,
    usedSemanticFields,
  };
}

/**
 * Pure rendering function for Conversation mode (v0.1.3 fixed semantic slots).
 * Layout: exactly 4 visual lines on the 576×288 screen.
 *
 * - Without suggested replies: TOP lines 0–1 = original, BOTTOM lines 2–3 =
 *   Korean translation. The two blocks NEVER swap, even while the translation
 *   is still pending (pending shows `번역 중…` on the bottom lines).
 * - With suggested replies: line 0 = original, line 1 = translation, lines 2–3
 *   = the two suggested replies (fixed order, zero flipping).
 */
export function renderConversation(
  state: ConversationDisplayState
): ConversationViewModel {
  const statusDot = resolveStatusDot(state.connectionStatus);
  const slots = resolveConversationSlots(state);
  const { originalText, originalTone, translationText, translationTone, status } = slots;

  const original = originalText;
  let bottomText = translationText;
  if (!bottomText && originalText) {
    if (status === 'pending') {
      bottomText = TRANSLATION_PENDING_TEXT;
    } else if (status === 'error') {
      bottomText = TRANSLATION_ERROR_TEXT;
    }
  }

  const answerBlocks = state.answerSlots
    .map((text) => (text ?? '').trim())
    .filter((text) => text.length > 0)
    .slice(0, G2_DISPLAY.CONVERSATION_ANSWER_SLOTS)
    .map((text, idx) => ({
      text,
      tone: (idx === 0 ? 'accent' : 'primary') as TextTone,
    }));

  if (answerBlocks.length > 0) {
    // Fixed 1 + 1 + 2 grid: line 0 original, line 1 translation, lines 2–3 replies.
    const originalLines = layoutBlock(original, originalTone, 1);
    const translationLines = layoutBlock(bottomText, translationTone, 1);
    const answerLines = answerBlocks.map(
      (block) => layoutBlock(block.text, block.tone, 1)[0]
    );
    const rollingLines = [...originalLines, ...translationLines];
    const totalLines = [...rollingLines, ...answerLines];
    while (totalLines.length < MAX_LINES) {
      totalLines.push({ text: '', tone: 'interim' });
    }

    return {
      type: 'conversation',
      statusDot,
      rollingLines,
      answerSlots: answerLines,
      originalLines,
      translationLines,
      totalLines: totalLines.slice(0, MAX_LINES),
    };
  }

  if (!original && !bottomText) {
    const blank = [0, 1, 2, 3].map(() => ({ text: '', tone: 'interim' as TextTone }));
    return {
      type: 'conversation',
      statusDot,
      rollingLines: blank,
      answerSlots: [],
      originalLines: blank.slice(0, 2),
      translationLines: blank.slice(2, 4),
      totalLines: blank,
    };
  }

  if (!bottomText) {
    // Only the original exists (legacy/monolingual state): keep it on TOP and
    // let it use the full 4-line budget — never move it below.
    const originalLines = layoutBlock(original, originalTone, MAX_LINES, '', {
      sentenceAware: true,
    });
    return {
      type: 'conversation',
      statusDot,
      rollingLines: originalLines,
      answerSlots: [],
      originalLines,
      translationLines: [],
      totalLines: originalLines,
    };
  }

  if (!original) {
    // Only a translation exists (defensive): keep it on the BOTTOM lines.
    const blankTop = [0, 1].map(() => ({ text: '', tone: 'interim' as TextTone }));
    const translationLines = layoutBlock(bottomText, translationTone, 2, '', {
      sentenceAware: true,
    });
    const all = [...blankTop, ...translationLines];
    return {
      type: 'conversation',
      statusDot,
      rollingLines: all,
      answerSlots: [],
      originalLines: blankTop,
      translationLines,
      totalLines: all,
    };
  }

  // Standard 2 + 2: original ALWAYS lines 0–1, translation ALWAYS lines 2–3.
  const originalLines = layoutBlock(original, originalTone, 2, '', {
    sentenceAware: true,
  });
  const translationLines = layoutBlock(bottomText, translationTone, 2, '', {
    sentenceAware: true,
  });
  const rollingLines = [...originalLines, ...translationLines];

  return {
    type: 'conversation',
    statusDot,
    rollingLines,
    answerSlots: [],
    originalLines,
    translationLines,
    totalLines: rollingLines,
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
