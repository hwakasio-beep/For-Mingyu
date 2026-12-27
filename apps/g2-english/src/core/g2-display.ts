/**
 * Even G2 monochrome/grayscale display specifications (576 x 288 px).
 * UX principles from Issue #2:
 * - Keep text within 1-2 short lines per information block.
 * - One primary piece of information per glance.
 * - High contrast grayscale tones optimized for waveguide readability.
 */

export const G2_DISPLAY = {
  WIDTH: 576,
  HEIGHT: 288,
  PADDING_X: 28,
  PADDING_Y: 22,
  MAX_EXPRESSION_LINES: 2,
  MAX_CHARS_PER_LINE: 34,
  HEADER_HEIGHT: 34,
  FOOTER_HEIGHT: 34,
} as const;

export const G2_PALETTE = {
  background: "#050705",
  surface: "#0d120d",
  border: "#344234",
  textPrimary: "#e8f5e6",
  textSecondary: "#9eb59c",
  textMuted: "#627560",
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
