import type { ConversationDisplayState } from '../types/display.ts';

export type RollingLine = ConversationDisplayState['rollingLines'][number];

export interface RollingTranscriptUpdate {
  text: string;
  isFinal: boolean;
}

export interface RollingPairUpdate {
  /** Spoken (original) text from the STT stream. */
  original: string;
  /** Translated text for the same utterance, when the stream provides one. */
  translation?: string;
  isFinal: boolean;
}

const EMPTY_FINAL_LINE: RollingLine = { text: '', tone: 'final' };
const EMPTY_INTERIM_LINE: RollingLine = { text: '', tone: 'interim' };

function lastFinalizedLine(current: readonly RollingLine[]): RollingLine | null {
  for (let i = current.length - 1; i >= 0; i -= 1) {
    const line = current[i];
    if (line && line.tone === 'final' && line.text.trim().length > 0) {
      return { text: line.text, tone: 'final' };
    }
  }
  return null;
}

function normalizeTwoLines(current: readonly RollingLine[]): RollingLine[] {
  const line0 = current[0] ?? EMPTY_FINAL_LINE;
  const line1 = current[1] ?? EMPTY_FINAL_LINE;
  return [{ ...line0 }, { ...line1 }];
}

/**
 * Pure update of the conversation mode 2-line rolling transcript buffer.
 *
 * Layout: line 0 = last finalized line, line 1 = current interim or newest final.
 * - An interim update NEVER overwrites the last finalized line: line 0 keeps the
 *   last finalized text (tone: 'final') and line 1 becomes the interim line.
 * - A final update shifts the previous finalized line into line 0 (tone: 'final')
 *   and puts the new final sentence in line 1 (tone: 'final').
 * - An interim line is never promoted to 'final' tone; only finalized text can be final.
 */
export function updateRollingLines(
  current: readonly RollingLine[],
  update: RollingTranscriptUpdate
): RollingLine[] {
  if (!update.text || update.text.trim().length === 0) {
    return normalizeTwoLines(current);
  }

  const previousFinal = lastFinalizedLine(current);
  const line0: RollingLine = previousFinal ?? { ...EMPTY_FINAL_LINE };

  if (update.isFinal) {
    return [line0, { text: update.text, tone: 'final' }];
  }

  return [line0, { text: update.text, tone: 'interim' }];
}

/**
 * Pure update of the conversation mode 2-line rolling transcript buffer for
 * streams that carry an original/translation pair (Option 1: always show
 * original on line 0 and translation on line 1 together).
 *
 * Layout when `translation` is present:
 * - line 0 = original text, tone 'interim' (G2_PALETTE.interim = #9eb59c, dimmer)
 *   so the translation stands out against it.
 * - line 1 = translation text, tone 'final' (#b9f5b0, bright) when finalized,
 *   otherwise tone 'interim'.
 * - An empty update preserves the visible pair unchanged.
 *
 * When `translation` is absent/blank (monolingual stream, error guidance such
 * as "Gemini 키 필요", or an original-only interim frame), it delegates to
 * updateRollingLines() so single-language text still displays without ever
 * blanking both lines.
 */
export function updatePairRollingLines(
  current: readonly RollingLine[],
  update: RollingPairUpdate
): RollingLine[] {
  const original = typeof update.original === 'string' ? update.original : '';
  const translation = typeof update.translation === 'string' ? update.translation : '';
  const hasOriginal = original.trim().length > 0;
  const hasTranslation = translation.trim().length > 0;

  if (!hasOriginal && !hasTranslation) {
    // Empty update: keep the last finalized pair (or current lines) intact.
    return normalizeTwoLines(current);
  }

  if (!hasTranslation) {
    // No translation for this update: fall back to the single-stream rolling
    // behavior so monolingual text and guidance messages stay visible.
    return updateRollingLines(current, { text: original, isFinal: update.isFinal });
  }

  // Pair present: keep original on line 0 (dimmer) and translation on line 1.
  const previousLine0 = current[0] ?? EMPTY_INTERIM_LINE;
  const originalLine: RollingLine = hasOriginal
    ? { text: original, tone: 'interim' }
    : { text: previousLine0.text, tone: 'interim' };
  const translationLine: RollingLine = {
    text: translation,
    tone: update.isFinal ? 'final' : 'interim',
  };

  return [originalLine, translationLine];
}
