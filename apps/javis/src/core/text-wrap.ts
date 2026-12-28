import { G2_DISPLAY } from './display-constants.ts';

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
 * Splits presentation script into page chunks (default 3 lines per page).
 */
export function paginateScript(
  script: string,
  linesPerPage: number = G2_DISPLAY.PRESENTATION_CURRENT_LINES
): string[][] {
  const allLines = wrapText(script, {
    maxBudget: G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT,
  });

  if (allLines.length === 0) {
    return [[]];
  }

  const pages: string[][] = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }
  return pages;
}
