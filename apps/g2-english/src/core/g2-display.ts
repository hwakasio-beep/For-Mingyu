/**
 * Even G2 monochrome/grayscale display specifications (576 x 288 px).
 * UX principles from Issue #2 & #4:
 * - Keep text within 1-2 short lines per information block.
 * - Minimum header 14px / footer 13px for waveguide readability.
 * - 280ms double-tap debounce and >10px drag ignore.
 */

export const G2_DISPLAY = {
  WIDTH: 576,
  HEIGHT: 288,
  PADDING_X: 24,
  PADDING_Y: 16,
  MAX_EXPRESSION_LINES: 2,
  MAX_CHARS_PER_LINE: 34,
  MAX_HEARD_CHARS: 34,
  HEADER_HEIGHT: 28,
  FOOTER_HEIGHT: 28,
} as const;

export const G2_TYPOGRAPHY = {
  headerPx: 14,
  footerPx: 13,
  heardPx: 14,
  primaryHintPx: 28,
  secondaryHintPx: 25,
  nuancePx: 16,
  flashcardPrimaryPx: 28,
  flashcardComparePx: 24,
} as const;

export const G2_GESTURE = {
  DOUBLE_TAP_DEBOUNCE_MS: 280,
  DRAG_IGNORE_PX: 10,
} as const;

export const G2_PALETTE = {
  background: "#050705",
  surface: "#0d120d",
  border: "#344234",
  divider: "#1b241b",
  textPrimary: "#e8f5e6",
  textSecondary: "#9eb59c",
  // Brighter than the initial #627560 so 13-16px muted text stays legible on
  // near-black G2 lenses in bright environments (~7.8:1 on #050705).
  textMuted: "#89a887",
  accent: "#b9f5b0",
} as const;

/**
 * Splits a short sentence into at most `maxLines` lines tailored
 * for the 576x288 G2 viewport so text never overflows or crowds the lens.
 */
export function wrapForG2(
  text: string,
  maxCharsPerLine: number = G2_DISPLAY.MAX_CHARS_PER_LINE,
  maxLines: number = G2_DISPLAY.MAX_EXPRESSION_LINES
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        const lastIdx = maxLines - 1;
        lines[lastIdx] = `${lines[lastIdx].slice(0, Math.max(0, maxCharsPerLine - 1))}…`;
        return lines;
      }
      current = word;
    } else {
      lines.push(`${word.slice(0, Math.max(0, maxCharsPerLine - 1))}…`);
      if (lines.length === maxLines) return lines;
      current = "";
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines;
}

/**
 * Summarizes a heard utterance into a single short line (default 34 chars max)
 * for the top line of the 576x288 Wingman hint display.
 */
export function summarizeHeardUtterance(
  text: string,
  maxChars: number = G2_DISPLAY.MAX_HEARD_CHARS
): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}
