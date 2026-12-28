import { G2_DISPLAY } from './display-constants.ts';
import {
  joinTextFragments,
  splitAtClauseBoundaries,
  splitSentences,
} from './sentence.ts';

export interface TextWrapOptions {
  /**
   * Maximum visual width budget per line.
   * Default: 36 (English letters count as 1.0, CJK/Hangul count as 1.8).
   * 36 units = 36 English chars (within 34~38) or 20 Hangul chars (within 18~22).
   */
  maxBudget?: number;
  /**
   * Maximum lines to return. If omitted, all lines are returned.
   */
  maxLines?: number;
  /**
   * Whether to append an ellipsis '…' if content exceeds maxLines.
   */
  truncateWithEllipsis?: boolean;
}

/**
 * Returns true if the character is a full-width character (CJK, Hangul, etc.)
 */
export function isFullWidthChar(ch: string): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 0x1100 && code <= 0x11ff) || // Hangul Jamo
    (code >= 0x3000 && code <= 0x303f) || // CJK punctuation
    (code >= 0x3040 && code <= 0x309f) || // Hiragana
    (code >= 0x30a0 && code <= 0x30ff) || // Katakana
    (code >= 0x3130 && code <= 0x318f) || // Hangul Compatibility Jamo
    (code >= 0x4e00 && code <= 0x9fff) || // CJK Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0xff01 && code <= 0xff60) || // Fullwidth ASCII
    (code >= 0xffe0 && code <= 0xffe6)
  );
}

/**
 * Calculates visual width of text.
 * ASCII chars = 1.0 unit. Hangul / CJK = 1.8 units.
 */
export function getVisualWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += isFullWidthChar(ch) ? 1.8 : 1.0;
  }
  return width;
}

/**
 * Wraps text into lines using word boundaries (spaces) respecting the visual width budget.
 * Handles English 34~38 chars and Korean 18~22 chars per line seamlessly.
 *
 * Truncation note: `truncateWithEllipsis` only adds '…' when content was actually
 * dropped because it exceeded `maxLines`. Text that fits exactly within `maxLines`
 * is returned untouched (no premature ellipsis).
 */
export function wrapText(text: string, options: TextWrapOptions = {}): string[] {
  const budget = options.maxBudget ?? G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
  const maxLines = options.maxLines;
  const truncate = options.truncateWithEllipsis ?? false;

  const paragraphs = text
    .split(/\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
  const resultLines: string[] = [];

  // Returns true when the screen line budget is exhausted after pushing this line.
  const pushLine = (line: string): boolean => {
    if (!line) return false;
    resultLines.push(line);
    return maxLines !== undefined && resultLines.length >= maxLines;
  };

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const words = paragraphs[pIdx].split(/\s+/).filter(Boolean);
    let currentLine = '';

    for (let wIdx = 0; wIdx < words.length; wIdx += 1) {
      const word = words[wIdx];
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (getVisualWidth(candidate) <= budget) {
        currentLine = candidate;
        continue;
      }

      // Candidate exceeds budget: flush the current line. More content (this word) remains,
      // so hitting maxLines here is a genuine truncation.
      if (currentLine) {
        const exhausted = pushLine(currentLine);
        currentLine = '';
        if (exhausted) {
          return finalizeLines(resultLines, budget, truncate);
        }
      }

      if (getVisualWidth(word) <= budget) {
        currentLine = word;
        continue;
      }

      // The single word is wider than a line budget: split it into chunks.
      const chunks = splitLongWord(word, budget);
      for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
        const isLastChunk = cIdx === chunks.length - 1;
        if (isLastChunk) {
          currentLine = chunks[cIdx];
        } else if (pushLine(chunks[cIdx])) {
          // Another chunk of the same word still remains: genuine truncation.
          return finalizeLines(resultLines, budget, truncate);
        }
      }
    }

    if (currentLine) {
      const hasMoreParagraphs = pIdx < paragraphs.length - 1;
      const exhausted = pushLine(currentLine);
      currentLine = '';
      if (exhausted) {
        // Exact fit on the last paragraph is NOT truncation.
        return hasMoreParagraphs
          ? finalizeLines(resultLines, budget, truncate)
          : resultLines.slice(0, maxLines);
      }
    }
  }

  return resultLines;
}

/** Splits a single over-budget word into chunks that each fit within the budget. */
function splitLongWord(word: string, budget: number): string[] {
  const chunks: string[] = [];
  let slice = '';
  for (const ch of word) {
    if (slice && getVisualWidth(slice + ch) > budget) {
      chunks.push(slice);
      slice = ch;
    } else {
      slice += ch;
    }
  }
  if (slice) {
    chunks.push(slice);
  }
  return chunks;
}

function finalizeLines(lines: string[], budget: number, truncate: boolean): string[] {
  const copy = [...lines];
  if (truncate) {
    applyEllipsis(copy, budget);
  }
  return copy;
}

function applyEllipsis(lines: string[], budget: number): void {
  if (lines.length === 0) return;
  const lastIdx = lines.length - 1;
  let text = lines[lastIdx];
  while (text.length > 0 && getVisualWidth(`${text}…`) > budget) {
    text = text.slice(0, -1);
  }
  lines[lastIdx] = `${text.trimEnd()}…`;
}

/**
 * Splits one clause that is still longer than a full screen into word chunks
 * that each wrap within `maxLines`. Words are never cut in the middle.
 */
function splitClauseByWords(clause: string, maxLines: number, budget: number): string[] {
  const words = clause.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (wrapText(candidate, { maxBudget: budget }).length <= maxLines) {
      current = candidate;
      continue;
    }
    if (current) {
      chunks.push(current);
    }
    current = word;
  }
  if (current) {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [clause];
}

/**
 * Splits a single sentence that is longer than one full screen into page-sized
 * pieces. Clause boundaries (`,`, `;`, `—`) are preferred; only when a single
 * clause is still too long are words moved to the next piece — never a
 * mid-word or mid-phrase cut, and never an ellipsis.
 */
export function splitLongSentenceIntoPages(
  sentence: string,
  maxLines: number,
  budget: number = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT
): string[][] {
  const clauses = splitAtClauseBoundaries(sentence);
  // Break every over-long clause into word-level chunks first, then pack.
  const units: string[] = [];
  for (const clause of clauses) {
    if (wrapText(clause, { maxBudget: budget }).length <= maxLines) {
      units.push(clause);
    } else {
      units.push(...splitClauseByWords(clause, maxLines, budget));
    }
  }

  const pages: string[][] = [];
  let current = '';
  for (const unit of units) {
    const candidate = joinTextFragments(current, unit);
    if (current && wrapText(candidate, { maxBudget: budget }).length > maxLines) {
      pages.push(wrapText(current, { maxBudget: budget }));
      current = unit;
    } else {
      current = candidate;
    }
  }
  if (current) {
    pages.push(wrapText(current, { maxBudget: budget }));
  }
  return pages.length > 0 ? pages : [wrapText(sentence, { maxBudget: budget })];
}

/**
 * Splits presentation script into pages at COMPLETE SENTENCE boundaries.
 *
 * Layout rules (576×288 Even G2, default 3 current lines + 1 preview line):
 * - Sentences are wrapped and kept intact: a sentence never continues onto the
 *   next page.
 * - Normal pages hold up to `linesPerPage` (3) lines, packed from consecutive
 *   complete sentences. The 4th display line stays free as the dim preview of
 *   the next page.
 * - A single sentence that wraps to 4 lines (the full screen) gets its own
 *   4-line page intact, with no ellipsis and no preview line.
 * - A sentence longer than 4 lines is split only at a clause boundary (`,`, `;`,
 *   `—`), or — if one clause is still too long — by whole words, never in the
 *   middle of a word/phrase and never with `...` truncation.
 */
export function paginateScript(
  script: string,
  linesPerPage: number = G2_DISPLAY.PRESENTATION_CURRENT_LINES
): string[][] {
  const budget = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
  const sentences = splitSentences(script);

  if (sentences.length === 0) {
    return [[]];
  }

  const normalPageLines = Math.max(1, Math.floor(linesPerPage));
  const fullScreenLines = normalPageLines + 1; // one long sentence may use the preview line
  const pages: string[][] = [];
  let current: string[] = [];

  const flush = (): void => {
    if (current.length > 0) {
      pages.push(current);
      current = [];
    }
  };

  const placeBlock = (lines: string[]): void => {
    if (lines.length === 0) return;
    if (lines.length > normalPageLines) {
      // A full-screen sentence stays whole on its own page (no preview line).
      flush();
      pages.push(lines.slice(0, fullScreenLines));
      return;
    }
    if (current.length + lines.length > normalPageLines) {
      flush();
    }
    current.push(...lines);
    if (current.length >= normalPageLines) {
      flush();
    }
  };

  for (const sentence of sentences) {
    const wrapped = wrapText(sentence, { maxBudget: budget });
    if (wrapped.length === 0) continue;
    if (wrapped.length <= fullScreenLines) {
      placeBlock(wrapped);
      continue;
    }
    for (const block of splitLongSentenceIntoPages(sentence, fullScreenLines, budget)) {
      placeBlock(block);
    }
  }

  flush();
  return pages.length > 0 ? pages : [[]];
}
