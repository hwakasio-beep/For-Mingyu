/**
 * Pure helpers for loading a presentation script from a local text file.
 *
 * No DOM, no network, and no persistence: the caller reads the file text and
 * decides what to do with the returned, normalized content.
 */

/** Maximum script file size: 1 MB (prevents freezing the phone WebView). */
export const MAX_SCRIPT_FILE_BYTES = 1024 * 1024;

/** `accept` attribute for the hidden `<input type="file">`. */
export const SCRIPT_FILE_ACCEPT = '.txt,.md,text/plain';

const SUPPORTED_EXTENSIONS = new Set(['.txt', '.md']);
const SUPPORTED_MIME_TYPES = new Set(['text/plain', 'text/markdown']);
const UTF8_ENCODER = new TextEncoder();

export interface ScriptFileMeta {
  name: string;
  type?: string;
  size?: number;
}

export type ScriptFileErrorCode = 'unsupported-type' | 'too-large' | 'empty';

export interface ScriptFileError {
  ok: false;
  code: ScriptFileErrorCode;
  message: string;
}

export interface LoadedScriptFile {
  ok: true;
  fileName: string;
  /** Normalized script text: leading BOM stripped, CRLF/CR converted to LF. */
  content: string;
  byteLength: number;
}

export type ScriptFileLoadResult = LoadedScriptFile | ScriptFileError;

const ERROR_MESSAGES: Record<ScriptFileErrorCode, string> = {
  'unsupported-type': '지원하지 않는 파일 형식입니다 (.txt, .md만 가능)',
  'too-large': '파일이 너무 큽니다 (최대 1MB)',
  empty: '파일이 비어 있습니다',
};

function fail(code: ScriptFileErrorCode): ScriptFileError {
  return { ok: false, code, message: ERROR_MESSAGES[code] };
}

function getExtension(fileName: string): string {
  const lower = fileName.trim().toLowerCase();
  const dotIndex = lower.lastIndexOf('.');
  return dotIndex >= 0 ? lower.slice(dotIndex) : '';
}

function getMimeType(rawType: string | undefined): string {
  return (rawType ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Loose acceptance check: a `.txt`/`.md` extension OR a plain-text MIME type
 * passes, since some mobile file pickers report an empty MIME type for `.md`.
 */
export function isSupportedScriptFile(meta: ScriptFileMeta): boolean {
  const extension = getExtension(meta.name);
  const mimeType = getMimeType(meta.type);
  return SUPPORTED_EXTENSIONS.has(extension) || SUPPORTED_MIME_TYPES.has(mimeType);
}

/**
 * Validates file metadata only, so callers can reject unsupported or oversized
 * files before reading their contents into memory.
 */
export function checkScriptFileMeta(meta: ScriptFileMeta): ScriptFileError | null {
  if (!isSupportedScriptFile(meta)) {
    return fail('unsupported-type');
  }
  if (
    typeof meta.size === 'number' &&
    Number.isFinite(meta.size) &&
    meta.size > MAX_SCRIPT_FILE_BYTES
  ) {
    return fail('too-large');
  }
  return null;
}

/**
 * Strips a leading UTF-8 BOM (`\uFEFF`) and normalizes CRLF / CR to LF.
 */
export function normalizeScriptText(rawText: string): string {
  return rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/**
 * Validates and normalizes a picked script file.
 *
 * - Rejects unsupported extension/MIME types (`.txt`, `.md`, `text/plain`).
 * - Rejects files larger than 1 MB (metadata size and UTF-8 content bytes).
 * - Rejects empty or whitespace-only content.
 * - Strips a leading UTF-8 BOM and normalizes CRLF/CR to LF.
 */
export function processScriptFile(
  meta: ScriptFileMeta,
  rawText: string
): ScriptFileLoadResult {
  const metaError = checkScriptFileMeta(meta);
  if (metaError) {
    return metaError;
  }

  if (UTF8_ENCODER.encode(rawText).length > MAX_SCRIPT_FILE_BYTES) {
    return fail('too-large');
  }

  const content = normalizeScriptText(rawText);
  if (content.trim().length === 0) {
    return fail('empty');
  }

  return {
    ok: true,
    fileName: meta.name.trim() || 'script',
    content,
    byteLength: UTF8_ENCODER.encode(content).length,
  };
}

/** One-line inline status for a successfully loaded script file. */
export function formatLoadedScriptStatus(fileName: string, pageCount: number): string {
  const safePageCount = Math.max(1, Math.floor(pageCount));
  return `불러옴: ${fileName} (${safePageCount}페이지)`;
}
