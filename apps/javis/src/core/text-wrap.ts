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
 */
export function wrapText(text: string, options: TextWrapOptions = {}): string[] {
  const budget = options.maxBudget ?? G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
  const maxLines = options.maxLines;
  const truncate = options.truncateWithEllipsis ?? false;

  const rawParagraphs = text.split(/\r?\n/);
  const resultLines: string[] = [];

  for (const paragraph of rawParagraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      if (resultLines.length > 0 || rawParagraphs.length > 1) {
        // Empty paragraph line if desired, but skip excessive blank lines
      }
      continue;
    }

    const words = trimmed.split(/\s+/).filter(Boolean);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (getVisualWidth(candidate) <= budget) {
        currentLine = candidate;
        continue;
      }

      // Candidate exceeds budget
      if (currentLine) {
        resultLines.push(currentLine);
        if (maxLines !== undefined && resultLines.length === maxLines) {
          if (truncate) {
            applyEllipsis(resultLines, budget);
          }
          return resultLines;
        }
        // Try fitting the word on the fresh line
        if (getVisualWidth(word) <= budget) {
          currentLine = word;
        } else {
          // The single word is wider than the line budget: break character by character
          currentLine = breakAndPushWord(word, budget, resultLines, maxLines, truncate);
          if (maxLines !== undefined && resultLines.length >= maxLines) {
            return resultLines.slice(0, maxLines);
          }
        }
      } else {
        // Current line was empty and word alone exceeds budget: break word
        currentLine = breakAndPushWord(word, budget, resultLines, maxLines, truncate);
        if (maxLines !== undefined && resultLines.length >= maxLines) {
          return resultLines.slice(0, maxLines);
        }
      }
    }

    if (currentLine) {
      resultLines.push(currentLine);
      if (maxLines !== undefined && resultLines.length === maxLines) {
        if (truncate) {
          applyEllipsis(resultLines, budget);
        }
        return resultLines;
      }
    }
  }

  return resultLines;
}

function breakAndPushWord(
  word: string,
  budget: number,
  lines: string[],
  maxLines?: number,
  truncate?: boolean
): string {
  let slice = '';
  for (const ch of word) {
    if (getVisualWidth(slice + ch) > budget) {
      lines.push(slice);
      if (maxLines !== undefined && lines.length === maxLines) {
        if (truncate) {
          applyEllipsis(lines, budget);
        }
        return '';
      }
      slice = ch;
    } else {
      slice += ch;
    }
  }
  return slice;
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
