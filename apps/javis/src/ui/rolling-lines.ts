import { TRANSLATION_PENDING_TEXT } from '../core/display-model.ts';

export type RollingLine = { text: string; tone: 'final' | 'interim' };
export { TRANSLATION_PENDING_TEXT };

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
 * Legacy single-stream 2-line rolling transcript buffer.
 *
 * Kept for backwards compatibility and monolingual/guidance streams.
 * Conversation Mode itself uses updatePairRollingLines(), where index 0 is
 * ALWAYS the original (top) and index 1 is ALWAYS the translation (bottom).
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
 * Fixed-slot paired rolling buffer (v0.1.3).
 *
 * INVARIANT — the two lines NEVER swap:
 * - index 0 (rendered on TOP, lines 0–1) is ALWAYS the original speech.
 * - index 1 (rendered on BOTTOM, lines 2–3) is ALWAYS the Korean translation.
 *
 * When a new original arrives before its translation is ready, the top shows
 * the new original and the bottom shows `번역 중…` (pending, dim). The old
 * translation is NEVER promoted to line 0 above the new original.
 */
export function updatePairRollingLines(
  current: readonly RollingLine[],
  update: RollingPairUpdate
): RollingLine[] {
  const original = typeof update.original === 'string' ? update.original.trim() : '';
  const translation = typeof update.translation === 'string' ? update.translation.trim() : '';
  const hasOriginal = original.length > 0;
  const hasTranslation = translation.length > 0;

  if (!hasOriginal && !hasTranslation) {
    // Empty update: keep the last pair intact.
    return normalizeTwoLines(current);
  }

  const previousOriginal = current[0] ?? EMPTY_INTERIM_LINE;

  if (hasTranslation) {
    const originalLine: RollingLine = hasOriginal
      ? { text: original, tone: 'interim' }
      : { text: previousOriginal.text, tone: 'interim' };
    const translationLine: RollingLine = {
      text: translation,
      tone: update.isFinal ? 'final' : 'interim',
    };
    return [originalLine, translationLine];
  }

  // Original only (translation not ready yet): TOP = new original, BOTTOM = pending.
  return [
    { text: original, tone: 'interim' },
    { text: TRANSLATION_PENDING_TEXT, tone: 'interim' },
  ];
}
