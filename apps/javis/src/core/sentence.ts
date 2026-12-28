/**
 * Sentence-boundary helpers shared by presentation pagination, conversation
 * full-sentence display and Presentation Q&A.
 *
 * Everything here is pure (no DOM, no timers, no I/O) so the whole codebase
 * splits text at the exact same boundaries.
 */

/** Sentence-ending punctuation recognised for English and CJK text. */
export const SENTENCE_TERMINATORS = ['.', '?', '!', '。', '？', '！'] as const;

const TERMINATOR_SET = new Set<string>(SENTENCE_TERMINATORS);
const CLOSING_SET = new Set<string>([
  '"',
  '”',
  '’',
  "'",
  ')',
  ']',
  '}',
  '»',
  '」',
  '』',
  '》',
  '〉',
]);

/**
 * Abbreviations whose trailing period is NOT a sentence boundary.
 * `etc.`, `Inc.`, `Ltd.`, `Co.` are intentionally omitted: in scripts and
 * speech they almost always close a sentence, so treating them as boundaries
 * is the safer default.
 */
const ABBREVIATIONS = new Set<string>([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'rev',
  'gen',
  'col',
  'lt',
  'capt',
  'sgt',
  'gov',
  'sen',
  'rep',
  'vs',
  'approx',
  'fig',
  'vol',
  'pp',
  'al',
  'cf',
  'dept',
  'univ',
  'assn',
  'bros',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
]);

const CLAUSE_BREAKS = new Set<string>(['，', ',', ';', '；', ':', '—']);

/** True when the character is sentence-ending punctuation. */
export function isSentenceTerminator(ch: string): boolean {
  return TERMINATOR_SET.has(ch);
}

/** Strips trailing closing quotes/brackets and whitespace. */
function stripTrailingClosers(text: string): string {
  let end = text.length;
  while (end > 0 && (/\s/.test(text[end - 1]) || CLOSING_SET.has(text[end - 1]))) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * True when the text ends with sentence-ending punctuation (optionally
 * followed by closing quotes/brackets and whitespace).
 */
export function isSentenceComplete(text: string): boolean {
  const trimmed = stripTrailingClosers(text);
  if (!trimmed) return false;
  return TERMINATOR_SET.has(trimmed[trimmed.length - 1]);
}

/** Reads the token immediately before a dot (letters, digits and inner dots). */
function tokenBeforeDot(text: string, dotIndex: number): string {
  let start = dotIndex;
  while (start > 0 && /[A-Za-z0-9.]/.test(text[start - 1])) {
    start -= 1;
  }
  return text.slice(start, dotIndex);
}

/** Next non-space character after `index` (skipping closing quotes). */
function nextMeaningfulChar(text: string, index: number): string {
  let i = index;
  while (i < text.length && (/\s/.test(text[i]) || CLOSING_SET.has(text[i]))) {
    i += 1;
  }
  return i < text.length ? text[i] : '';
}

/**
 * Decides whether the dot at `dotIndex` ends a sentence.
 * - decimals (`3.14`) and dotted abbreviations (`e.g.`, `i.e.`, `U.S.`) stay intact
 * - title abbreviations (`Mr.`, `Mrs.`, `Dr.`) stay intact
 * - a lowercase continuation after the dot is not treated as a new sentence
 */
function isDotSentenceBoundary(text: string, dotIndex: number): boolean {
  const prev = dotIndex > 0 ? text[dotIndex - 1] : '';
  const next = dotIndex + 1 < text.length ? text[dotIndex + 1] : '';

  // Decimal number: 3.14, 0.5
  if (prev && next && /[0-9]/.test(prev) && /[0-9]/.test(next)) {
    return false;
  }

  const token = tokenBeforeDot(text, dotIndex);
  const lower = token.toLowerCase();
  // Title / month / common abbreviations (Mr., Mrs., Dr., Jan., ...).
  if (!token.includes('.') && lower && ABBREVIATIONS.has(lower)) {
    return false;
  }
  // Single uppercase initial such as "J. Smith" or "J. K. Rowling".
  if (/^[A-Z]$/.test(token)) {
    const after = nextMeaningfulChar(text, dotIndex + 1);
    if (after && /[A-Z]/.test(after)) {
      return false;
    }
  }

  const after = nextMeaningfulChar(text, dotIndex + 1);
  // "U.S. economy" / "e.g. apples" style lowercase continuation: keep attached.
  // (A dotted initialism followed by an uppercase sentence start or end of text
  // — "... at 5 p.m. They left." — IS a boundary.)
  if (after && /[a-z]/.test(after)) {
    return false;
  }
  return true;
}

/**
 * Splits text into sentence units. Paragraph/newline breaks are always
 * respected as boundaries. Abbreviations, dotted initialisms and decimals do
 * not cause false splits. The tail without terminal punctuation is returned as
 * its own unit (callers decide whether to wait for more speech).
 */
export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\uFEFF/g, '');
  const results: string[] = [];

  for (const rawParagraph of normalized.split('\n')) {
    const paragraph = rawParagraph.trim();
    if (!paragraph) continue;

    let start = 0;
    let i = 0;
    while (i < paragraph.length) {
      const ch = paragraph[i];
      if (!TERMINATOR_SET.has(ch)) {
        i += 1;
        continue;
      }

      let end = i + 1;

      if (ch === '.') {
        // Ellipsis run ("..." / "...."): only the final dot can close a sentence.
        let runEnd = i;
        while (runEnd + 1 < paragraph.length && paragraph[runEnd + 1] === '.') {
          runEnd += 1;
        }
        if (runEnd > i) {
          end = runEnd + 1;
          i = runEnd;
        } else if (!isDotSentenceBoundary(paragraph, i)) {
          i += 1;
          continue;
        }
      } else {
        // Group repeated terminators (?!, !!, ??) into one boundary.
        while (
          end < paragraph.length &&
          (paragraph[end] === '?' ||
            paragraph[end] === '!' ||
            paragraph[end] === '？' ||
            paragraph[end] === '！')
        ) {
          end += 1;
        }
      }

      // Attach closing quotes/brackets to the finished sentence.
      while (end < paragraph.length && CLOSING_SET.has(paragraph[end])) {
        end += 1;
      }

      const sentence = paragraph.slice(start, end).trim();
      if (sentence) {
        results.push(sentence);
      }
      start = end;
      i = end;
    }

    const tail = paragraph.slice(start).trim();
    if (tail) {
      results.push(tail);
    }
  }

  return results;
}

/**
 * Splits a sentence at clause boundaries (`,` `;` `:` `—` and CJK variants),
 * keeping the delimiter with the clause it closes. Used only as a last-resort
 * split for sentences longer than one screen.
 */
export function splitAtClauseBoundaries(sentence: string): string[] {
  const clauses: string[] = [];
  let current = '';
  for (let i = 0; i < sentence.length; i += 1) {
    const ch = sentence[i];
    current += ch;
    if (CLAUSE_BREAKS.has(ch)) {
      // Em-dash is often surrounded by spaces ("word — word"); swallow following space.
      const piece = current.trim();
      if (piece) {
        clauses.push(piece);
      }
      current = '';
    }
  }
  const tail = current.trim();
  if (tail) {
    clauses.push(tail);
  }
  return clauses.length > 0 ? clauses : [sentence.trim()].filter(Boolean);
}

/** Joins two text fragments with a single space when both are non-empty. */
export function joinTextFragments(left: string, right: string): string {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/** Normalizes repeated whitespace to single spaces. */
export function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
