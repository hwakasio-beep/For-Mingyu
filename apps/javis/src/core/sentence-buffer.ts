import { G2_DISPLAY } from './display-constants.ts';
import { wrapText } from './text-wrap.ts';
import {
  isSentenceComplete,
  joinTextFragments,
  normalizeSpaces,
  splitSentences,
} from './sentence.ts';

/**
 * Sentence accumulator shared by Conversation Mode and Presentation Q&A.
 *
 * Real-time STT engines (Soniox, Deepgram) finalize short 1–3 word chunks at
 * every endpoint/pause. Rendering those chunks directly made the glasses flash
 * tiny fragments and let old/new sentences swap places. This accumulator:
 *
 * - treats every incoming event as a *snapshot* of the currently active
 *   speech segment (both engines emit cumulative snapshots within a segment),
 * - keeps earlier finalized chunks of the same sentence on screen while the
 *   active segment grows (interim words are appended, never erasing earlier
 *   words of the sentence),
 * - merges consecutive short finalized chunks until sentence-ending
 *   punctuation (`.` `?` `!` `。` `？` `！`) or a full-sentence cap
 *   (~2 lines on the 576×288 screen),
 * - never delays/interims: every event produces an immediate snapshot.
 */

export interface SentenceAccumulatorOptions {
  /** Visual width budget per line. Default 36 (576×288 English line). */
  maxBudget?: number;
  /** Full-sentence cap in wrapped lines. Default 2 lines. */
  maxLines?: number;
}

export interface SentenceBufferEvent {
  text: string;
  isFinal: boolean;
  translation?: string;
  /**
   * Monotonic segment index assigned by the STT client. Events with the same
   * index are snapshots of the same speech segment. When omitted, the
   * accumulator treats an unfinalized last chunk as the open segment.
   */
  segmentIndex?: number;
}

export interface SentenceUpdate {
  /** Current sentence original text (finalized sentence chunks + live interim tail). */
  original: string;
  /** Translation accumulated for the current sentence so far ('' when none yet). */
  translation: string;
  /** True while the current sentence is waiting for (more) translation. */
  translationPending: boolean;
  /** True when the current sentence is complete (punctuation or cap reached). */
  isComplete: boolean;
  /** True only on the update that closes a complete sentence. */
  sentenceFinalized: boolean;
  /** The complete sentence text when `sentenceFinalized` is true. */
  finalizedOriginal?: string;
  /** The complete sentence translation when available. */
  finalizedTranslation?: string;
}

interface SegmentChunk {
  segmentIndex?: number;
  text: string;
  translation: string;
  finalized: boolean;
}

function joinTranslations(parts: readonly string[]): string {
  let out = '';
  for (const part of parts) {
    out = joinTextFragments(out, part);
  }
  return normalizeSpaces(out);
}

/** Joins chunk texts with single spaces (works for CJK too via normalized spaces). */
function joinOriginals(parts: readonly string[]): string {
  let out = '';
  for (const part of parts) {
    out = joinTextFragments(out, part);
  }
  return normalizeSpaces(out);
}

/**
 * Splits text at the last whole-word boundary that fits within `maxLines`.
 * Returns null when the entire text already fits.
 */
export function splitTextAtCap(
  text: string,
  maxLines: number,
  maxBudget: number
): { head: string; rest: string } | null {
  const normalized = normalizeSpaces(text);
  if (!normalized) return null;
  if (wrapText(normalized, { maxBudget }).length <= maxLines) {
    return null;
  }

  // 1) Prefer a complete sentence boundary when the text holds several sentences.
  const sentences = splitSentences(normalized);
  if (sentences.length > 1) {
    let head = '';
    let splitIndex = 0;
    for (let i = 0; i < sentences.length; i += 1) {
      const candidate = head ? `${head} ${sentences[i]}` : sentences[i];
      if (wrapText(candidate, { maxBudget }).length <= maxLines) {
        head = candidate;
        splitIndex = i + 1;
      } else {
        break;
      }
    }
    if (head && splitIndex < sentences.length) {
      return { head, rest: sentences.slice(splitIndex).join(' ') };
    }
  }

  // 2) One over-long sentence: split at the last whole-word boundary that fits.
  const words = normalized.split(' ');
  let head = '';
  let splitIndex = 0;
  for (let i = 0; i < words.length; i += 1) {
    const candidate = head ? `${head} ${words[i]}` : words[i];
    if (wrapText(candidate, { maxBudget }).length <= maxLines) {
      head = candidate;
      splitIndex = i + 1;
    } else {
      break;
    }
  }
  if (!head) {
    // A single word wider than the cap: keep it as the head (never loop forever).
    return { head: words[0], rest: words.slice(1).join(' ') };
  }
  return { head, rest: words.slice(splitIndex).join(' ') };
}

export class SentenceAccumulator {
  private readonly _maxBudget: number;
  private readonly _maxLines: number;

  private _chunks: SegmentChunk[] = [];
  private _closed = false;
  private _lastSnapshot: SentenceUpdate = {
    original: '',
    translation: '',
    translationPending: false,
    isComplete: false,
    sentenceFinalized: false,
  };

  constructor(options: SentenceAccumulatorOptions = {}) {
    this._maxBudget = options.maxBudget ?? G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;
    this._maxLines = Math.max(1, options.maxLines ?? 2);
  }

  /** Clears all in-progress sentence state (session stop / reconnect / restart). */
  public reset(): void {
    this._chunks = [];
    this._closed = false;
    this._lastSnapshot = {
      original: '',
      translation: '',
      translationPending: false,
      isComplete: false,
      sentenceFinalized: false,
    };
  }

  /** Current display snapshot without mutating state. */
  public get snapshot(): SentenceUpdate {
    return { ...this._lastSnapshot };
  }

  /** The last completed sentence translation (used for dimmed fallback display). */
  public get lastCompletedTranslation(): string {
    return this._lastCompletedTranslation;
  }

  private _lastCompletedTranslation = '';

  /**
   * Feeds one STT transcript event and returns the immediate display snapshot.
   */
  public push(event: SentenceBufferEvent): SentenceUpdate {
    const text = normalizeSpaces(event.text ?? '');
    const translation =
      typeof event.translation === 'string' ? normalizeSpaces(event.translation) : '';

    if (!text) {
      // Empty snapshot: keep whatever is currently displayed.
      return { ...this._lastSnapshot, sentenceFinalized: false, finalizedOriginal: undefined, finalizedTranslation: undefined };
    }

    const segmentIndex =
      typeof event.segmentIndex === 'number' && Number.isFinite(event.segmentIndex)
        ? event.segmentIndex
        : undefined;

    let chunk: SegmentChunk | undefined;

    if (segmentIndex !== undefined) {
      if (event.isFinal) {
        // If a newer segment is already finalized, any earlier segment whose
        // final translation was dropped/superseded can no longer change: close
        // it with the last snapshot we received so the sentence can finish.
        for (const item of this._chunks) {
          if (
            item.segmentIndex !== undefined &&
            item.segmentIndex < segmentIndex &&
            !item.finalized
          ) {
            item.finalized = true;
          }
        }
      }
      chunk = this._chunks.find((item) => item.segmentIndex === segmentIndex);
      if (!chunk) {
        if (this._closed) {
          this._startNewSentence();
        }
        chunk = {
          segmentIndex,
          text,
          translation,
          finalized: event.isFinal,
        };
        this._chunks.push(chunk);
      } else {
        // Snapshot replacement for the same segment (interim grows / finalizes).
        if (!chunk.finalized) {
          chunk.text = text;
          if (translation) {
            chunk.translation = translation;
          }
          chunk.finalized = event.isFinal;
        } else {
          // Late final for an already-closed segment (e.g. Deepgram translation
          // hook resolving after the next interim): attach translation only.
          if (event.isFinal) {
            if (translation) {
              chunk.translation = translation;
            }
            if (text.length >= chunk.text.length) {
              chunk.text = text;
            }
          } else if (!this._closed) {
            // Revised interim snapshot for this segment.
            chunk.text = text;
            if (translation) chunk.translation = translation;
          }
        }
      }
    } else {
      const last = this._chunks.length > 0 ? this._chunks[this._chunks.length - 1] : undefined;
      if (last && !last.finalized) {
        chunk = last;
        chunk.text = text;
        if (translation) {
          chunk.translation = translation;
        }
        chunk.finalized = event.isFinal;
      } else {
        if (this._closed) {
          this._startNewSentence();
        }
        chunk = { text, translation, finalized: event.isFinal };
        this._chunks.push(chunk);
      }
    }

    return this._evaluate();
  }

  private _startNewSentence(): void {
    this._chunks = [];
    this._closed = false;
  }

  private _evaluate(): SentenceUpdate {
    // Drop empty chunks (e.g. translation-only placeholders).
    const chunks = this._chunks.filter((c) => c.text.length > 0);
    if (chunks.length === 0) {
      return { ...this._lastSnapshot, sentenceFinalized: false, finalizedOriginal: undefined, finalizedTranslation: undefined };
    }

    const joinedOriginal = joinOriginals(chunks.map((c) => c.text));
    const joinedTranslation = joinTranslations(chunks.map((c) => c.translation));
    const allFinalized = chunks.every((c) => c.finalized);

    // --- Cap overflow while a segment is still growing: roll the overflow to a
    // new sentence so the display never grows past the full-sentence cap.
    const wrappedLines = wrapText(joinedOriginal, { maxBudget: this._maxBudget });
    if (wrappedLines.length > this._maxLines) {
      const split = splitTextAtCap(joinedOriginal, this._maxLines, this._maxBudget);
      if (split && split.rest) {
        const finalizedOriginal = split.head;
        const finalizedTranslation = joinedTranslation;
        this._lastCompletedTranslation = finalizedTranslation || this._lastCompletedTranslation;
        this._chunks = [
          {
            segmentIndex: undefined,
            text: split.rest,
            translation: '',
            finalized: false,
          },
        ];
        const update: SentenceUpdate = {
          original: split.rest,
          translation: '',
          translationPending: true,
          isComplete: false,
          sentenceFinalized: true,
          finalizedOriginal,
          finalizedTranslation: finalizedTranslation || undefined,
        };
        this._closed = false;
        this._lastSnapshot = update;
        return update;
      }
    }

    const reachedCap = wrappedLines.length >= this._maxLines;
    const terminated = isSentenceComplete(joinedOriginal);
    let sentenceFinalized = false;
    let finalizedOriginal: string | undefined;
    let finalizedTranslation: string | undefined;

    if (!this._closed && allFinalized && (terminated || reachedCap)) {
      this._closed = true;
      sentenceFinalized = true;
      finalizedOriginal = joinedOriginal;
      finalizedTranslation = joinedTranslation || undefined;
      if (joinedTranslation) {
        this._lastCompletedTranslation = joinedTranslation;
      }
    } else if (!this._closed && terminated) {
      // Punctuation shown in an interim snapshot: keep it visible as the live
      // tail; completion is reported once the segment is finalized.
    }

    const translationPending =
      joinedTranslation.length === 0 || chunks.some((c) => c.translation.length === 0);

    const update: SentenceUpdate = {
      original: joinedOriginal,
      translation: joinedTranslation,
      translationPending,
      isComplete: this._closed,
      sentenceFinalized,
      finalizedOriginal,
      finalizedTranslation,
    };
    this._lastSnapshot = update;
    return update;
  }
}
