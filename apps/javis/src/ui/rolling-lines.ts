import type { ConversationDisplayState } from '../types/display.ts';

export type RollingLine = ConversationDisplayState['rollingLines'][number];

export interface RollingTranscriptUpdate {
  text: string;
  isFinal: boolean;
}

const EMPTY_FINAL_LINE: RollingLine = { text: '', tone: 'final' };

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
