/**
 * Pure multi-file Work Knowledge store shared by Presentation Mode and
 * Conversation Mode.
 *
 * - In-memory only: loaded work documents are NEVER persisted (no localStorage).
 * - Reuses the script-loader validation/normalization (UTF-8 BOM strip,
 *   CRLF/CR -> LF, 1 MB per-file guard, `.txt`/`.md`/`text/plain`).
 * - Limits: max 10 files / max 120,000 characters combined (friendly Korean errors).
 * - Re-uploading a file with the same filename replaces the existing entry.
 * - `buildContextSnippet(query, maxChars)` selects the most relevant chunks
 *   on-device (simple whitespace + Korean/English bigram keyword scoring).
 *   Zero network calls.
 */

import {
  checkScriptFileMeta,
  processScriptFile,
  type ScriptFileMeta,
} from './script-loader.ts';

/** `accept` attribute for the shared knowledge `<input type="file" multiple>`. */
export const KNOWLEDGE_FILE_ACCEPT = '.txt,.md,text/plain';

/** Maximum number of loaded knowledge files. */
export const MAX_KNOWLEDGE_FILES = 10;

/** Maximum combined character count across all loaded knowledge files. */
export const MAX_KNOWLEDGE_TOTAL_CHARS = 120000;

/** Default maximum length of the context snippet passed to Gemini. */
export const DEFAULT_KNOWLEDGE_SNIPPET_CHARS = 12000;

/** Soft target size (characters) of a single knowledge chunk for scoring. */
export const KNOWLEDGE_CHUNK_TARGET_CHARS = 900;

export interface KnowledgeFileEntry {
  name: string;
  charCount: number;
}

export interface KnowledgeAddResult {
  ok: boolean;
  entry?: KnowledgeFileEntry;
  error?: string;
}

export type KnowledgeAddErrorCode =
  | 'unsupported-type'
  | 'too-large'
  | 'empty'
  | 'too-many-files'
  | 'total-too-large';

/** Minimal interface a Q&A manager needs to fetch query-relevant knowledge. */
export interface KnowledgeContextProvider {
  buildContextSnippet(query: string, maxChars?: number): string;
}

interface KnowledgeFileRecord extends KnowledgeFileEntry {
  content: string;
}

interface QueryToken {
  token: string;
  weight: number;
}

interface ScoredChunk {
  fileName: string;
  fileIndex: number;
  chunkIndex: number;
  text: string;
  score: number;
}

/** Formats a number with thousands separators (e.g. 12430 -> "12,430"). */
export function formatCharCount(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** One-line inline status for a successful multi-file load. */
export function formatKnowledgeLoadedStatus(
  addedCount: number,
  totalFiles: number,
  totalChars: number
): string {
  const safeAdded = Math.max(0, Math.floor(addedCount));
  const safeTotal = Math.max(0, Math.floor(totalFiles));
  return `불러옴: ${safeAdded}개 파일 추가 (총 ${safeTotal}개 · ${formatCharCount(totalChars)}자)`;
}

/**
 * Resolves a query-relevant knowledge snippet from an optional provider.
 * Never throws: a broken provider must not break Q&A.
 */
export function resolveKnowledgeContext(
  provider: KnowledgeContextProvider | undefined,
  query: string
): string | undefined {
  if (!provider) {
    return undefined;
  }
  try {
    const snippet = provider.buildContextSnippet(query);
    const trimmed = typeof snippet === 'string' ? snippet.trim() : '';
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

const CJK_PATTERN = /[\uAC00-\uD7A3\u3131-\u318E\u3040-\u30FF\u4E00-\u9FFF]/;

/** Very common English/Korean question words ignored during keyword scoring. */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'has', 'have', 'his', 'how', 'its', 'may', 'new', 'now', 'old',
  'see', 'two', 'who', 'did', 'does', 'done', 'let', 'say', 'she', 'too', 'use', 'what',
  'when', 'where', 'which', 'while', 'with', 'this', 'that', 'these', 'those', 'from',
  'into', 'about', 'after', 'before', 'between', 'could', 'should', 'would', 'will',
  'shall', 'been', 'being', 'were', 'there', 'their', 'them', 'then', 'than', 'they',
  'your', 'yours', 'please', 'tell', 'give', 'make', 'made', 'just', 'also', 'very',
  'some', 'any', 'more', 'most', 'much', 'many', 'such', 'only', 'over', 'under',
  'again', 'further', 'once', 'here', 'each', 'both', 'few', 'other', 'own', 'same',
  'to', 'of', 'in', 'on', 'at', 'by', 'as', 'is', 'it', 'be', 'do', 'if', 'or', 'an',
  'a', 'am', 'we', 'he', 'me', 'my', 'no', 'up', 'us', 'yes', 'why', '정리', '알려줘',
  '알려주세요', '무엇', '뭐야', '뭐지', '인가요', '일까요', '있나요', '하나요', '되나요',
  '어떻게', '어떤', '그거', '이거', '저거',
]);

/**
 * Tokenizes a query into weighted keywords.
 * - Whole words (length >= 2, minus stop words): weight 3 (English + Korean).
 * - Character bigrams for Hangul/Kana/Hanzi words: weight 1 (handles Korean
 *   particles such as "예산은" matching "예산").
 */
function extractQueryTokens(query: string): QueryToken[] {
  const lower = (query ?? '').toLowerCase();
  const words = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const weights = new Map<string, number>();

  for (const word of words) {
    if (word.length < 2 || STOP_WORDS.has(word)) {
      continue;
    }
    weights.set(word, Math.max(weights.get(word) ?? 0, 3));
    if (CJK_PATTERN.test(word)) {
      for (let i = 0; i < word.length - 1; i++) {
        const bigram = word.slice(i, i + 2);
        weights.set(bigram, Math.max(weights.get(bigram) ?? 0, 1));
      }
    }
  }

  return [...weights.entries()].map(([token, weight]) => ({ token, weight }));
}

/** Splits a document into paragraph-packed chunks of roughly <= target chars. */
function splitIntoChunks(content: string, targetChars: number): string[] {
  const paragraphs = content
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim().length > 0) {
      chunks.push(current.trim());
    }
    current = '';
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length > targetChars) {
      flush();
      for (let offset = 0; offset < paragraph.length; offset += targetChars) {
        const slice = paragraph.slice(offset, offset + targetChars).trim();
        if (slice.length > 0) {
          chunks.push(slice);
        }
      }
      continue;
    }

    if (current.length > 0 && current.length + 2 + paragraph.length > targetChars) {
      flush();
    }
    current = current.length > 0 ? `${current}\n\n${paragraph}` : paragraph;
  }
  flush();

  return chunks;
}

function countOccurrences(haystack: string, needle: string, maxCount = 8): number {
  if (!needle) {
    return 0;
  }
  let count = 0;
  let from = 0;
  while (count < maxCount) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) {
      break;
    }
    count++;
    from = index + needle.length;
  }
  return count;
}

function scoreChunk(text: string, fileName: string, tokens: QueryToken[]): number {
  if (tokens.length === 0) {
    return 0;
  }
  const haystack = text.toLowerCase();
  const nameLower = fileName.toLowerCase();
  let score = 0;

  for (const { token, weight } of tokens) {
    const occurrences = countOccurrences(haystack, token);
    if (occurrences > 0) {
      score += occurrences * weight;
    }
    if (nameLower.includes(token)) {
      score += weight;
    }
  }

  return score;
}

export class KnowledgeStore implements KnowledgeContextProvider {
  private _files: KnowledgeFileRecord[] = [];

  public get fileCount(): number {
    return this._files.length;
  }

  public get maxFiles(): number {
    return MAX_KNOWLEDGE_FILES;
  }

  public get maxTotalChars(): number {
    return MAX_KNOWLEDGE_TOTAL_CHARS;
  }

  /**
   * Adds a knowledge file, or replaces the existing entry when a file with
   * the same filename is re-uploaded.
   */
  public addFile(
    name: string,
    size: number | undefined,
    type: string | undefined,
    content: string
  ): KnowledgeAddResult {
    const meta: ScriptFileMeta = {
      name: (name ?? '').trim(),
      type,
      size,
    };

    // Reuse the shared script-loader guards (type/size check first, then
    // BOM strip + CRLF normalization + empty/1MB content guard).
    const metaError = checkScriptFileMeta(meta);
    if (metaError) {
      return { ok: false, error: metaError.message };
    }

    const processed = processScriptFile(meta, typeof content === 'string' ? content : '');
    if (!processed.ok) {
      return { ok: false, error: processed.message };
    }

    const fileName = processed.fileName;
    const charCount = processed.content.length;
    const existingIndex = this._files.findIndex((file) => file.name === fileName);
    const existing = existingIndex >= 0 ? this._files[existingIndex] : null;

    if (!existing && this._files.length >= MAX_KNOWLEDGE_FILES) {
      return {
        ok: false,
        error: `업무 지식 파일은 최대 ${MAX_KNOWLEDGE_FILES}개까지 불러올 수 있습니다`,
      };
    }

    const nextTotalChars = this.totalChars() - (existing ? existing.charCount : 0) + charCount;
    if (nextTotalChars > MAX_KNOWLEDGE_TOTAL_CHARS) {
      return {
        ok: false,
        error: `업무 지식을 합쳐서 최대 ${formatCharCount(MAX_KNOWLEDGE_TOTAL_CHARS)}자까지만 불러올 수 있습니다`,
      };
    }

    const record: KnowledgeFileRecord = {
      name: fileName,
      charCount,
      content: processed.content,
    };

    if (existingIndex >= 0) {
      this._files[existingIndex] = record;
    } else {
      this._files.push(record);
    }

    return {
      ok: true,
      entry: { name: fileName, charCount },
    };
  }

  /** Removes a single loaded file by filename. Returns true when removed. */
  public removeFile(name: string): boolean {
    const trimmed = (name ?? '').trim();
    const index = this._files.findIndex((file) => file.name === trimmed);
    if (index < 0) {
      return false;
    }
    this._files.splice(index, 1);
    return true;
  }

  /** Removes every loaded knowledge file. */
  public clear(): void {
    this._files.length = 0;
  }

  /** Lightweight metadata list for the phone UI (name + character count). */
  public listFiles(): KnowledgeFileEntry[] {
    return this._files.map((file) => ({ name: file.name, charCount: file.charCount }));
  }

  /** Combined character count across all loaded files. */
  public totalChars(): number {
    return this._files.reduce((sum, file) => sum + file.charCount, 0);
  }

  /**
   * Returns the most relevant knowledge chunks for a query, capped at
   * `maxChars`. When everything fits, returns all files concatenated with
   * `=== filename ===` headers. Pure on-device keyword scoring, no network.
   */
  public buildContextSnippet(
    query: string,
    maxChars: number = DEFAULT_KNOWLEDGE_SNIPPET_CHARS
  ): string {
    if (this._files.length === 0) {
      return '';
    }

    const limit = Number.isFinite(maxChars) ? Math.floor(maxChars) : DEFAULT_KNOWLEDGE_SNIPPET_CHARS;
    if (limit <= 0) {
      return '';
    }

    const renderBlock = (fileName: string, text: string): string => `=== ${fileName} ===\n${text}`;

    // Small enough: return everything concatenated with file headers.
    const full = this._files
      .map((file) => renderBlock(file.name, file.content.trim()))
      .join('\n\n');
    if (full.length <= limit) {
      return full;
    }

    const tokens = extractQueryTokens(query);
    const scored: ScoredChunk[] = [];

    this._files.forEach((file, fileIndex) => {
      const chunks = splitIntoChunks(file.content, KNOWLEDGE_CHUNK_TARGET_CHARS);
      chunks.forEach((chunkText, chunkIndex) => {
        scored.push({
          fileName: file.name,
          fileIndex,
          chunkIndex,
          text: chunkText,
          score: scoreChunk(chunkText, file.name, tokens),
        });
      });
    });

    if (scored.length === 0) {
      return '';
    }

    const relevant = scored
      .filter((chunk) => chunk.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.fileIndex - b.fileIndex || a.chunkIndex - b.chunkIndex
      );

    // When nothing matches the query keywords, fall back to leading chunks in
    // document order so the model still gets usable context.
    const candidates = relevant.length > 0 ? relevant : scored;

    const selected: ScoredChunk[] = [];
    let used = 0;
    for (const chunk of candidates) {
      const blockLength = renderBlock(chunk.fileName, chunk.text).length;
      const separatorLength = selected.length > 0 ? 2 : 0;
      if (used + separatorLength + blockLength <= limit) {
        selected.push(chunk);
        used += separatorLength + blockLength;
      } else if (selected.length === 0) {
        selected.push(chunk);
        break;
      }
    }

    // Preserve source order for readability.
    selected.sort((a, b) => a.fileIndex - b.fileIndex || a.chunkIndex - b.chunkIndex);

    const parts: string[] = [];
    let remaining = limit;
    for (const chunk of selected) {
      const separatorLength = parts.length > 0 ? 2 : 0;
      if (remaining < separatorLength + 1) {
        break;
      }
      remaining -= separatorLength;

      const block = renderBlock(chunk.fileName, chunk.text);
      if (block.length <= remaining) {
        parts.push(block);
        remaining -= block.length;
      } else {
        if (remaining > 0) {
          parts.push(block.slice(0, remaining));
        }
        break;
      }
    }

    return parts.join('\n\n');
  }
}
