/**
 * Security utilities for masking API keys and sensitive tokens.
 * API keys and tokens must never appear in logs, console messages, error objects, or UI text.
 */

const REDACTED_LABEL = '[REDACTED]';

/**
 * Masks a sensitive key string for safe debugging display if ever needed (e.g., 'sk-...1234' -> '***').
 * Always hides the key body.
 */
export function maskKey(key: string | null | undefined): string {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= 8) return '***';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-3)}`;
}

/**
 * Removes any occurrences of known sensitive keys from a string or error message.
 */
export function sanitizeMessage(
  message: string,
  sensitiveKeys: readonly (string | null | undefined)[] = []
): string {
  if (!message || typeof message !== 'string') return '';
  let sanitized = message;

  for (const rawKey of sensitiveKeys) {
    if (!rawKey || typeof rawKey !== 'string') continue;
    const key = rawKey.trim();
    if (key.length < 4) continue; // Avoid over-sanitizing common short substrings

    // Replace literal key
    sanitized = sanitized.replaceAll(key, REDACTED_LABEL);

    // Also replace URL-encoded key if applicable
    try {
      const encoded = encodeURIComponent(key);
      if (encoded !== key) {
        sanitized = sanitized.replaceAll(encoded, REDACTED_LABEL);
      }
    } catch {
      // Ignore encoding error
    }
  }

  // Generic heuristic for token query params or bearer authorization headers
  sanitized = sanitized.replace(/(token|key|api_key|apiKey|password)=([^&\s]+)/gi, '$1=' + REDACTED_LABEL);
  sanitized = sanitized.replace(/(Bearer\s+)[A-Za-z0-9_\-.]+/gi, '$1' + REDACTED_LABEL);

  return sanitized;
}

/**
 * Creates a sanitized Error instance that guarantees no raw API keys are included in its message or stack.
 */
export function createSafeError(
  error: unknown,
  sensitiveKeys: readonly (string | null | undefined)[] = []
): Error {
  const originalMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : 'Unknown error occurred';

  const cleanMessage = sanitizeMessage(originalMessage, sensitiveKeys);
  const safeError = new Error(cleanMessage);

  if (error instanceof Error && error.stack) {
    safeError.stack = sanitizeMessage(error.stack, sensitiveKeys);
  }

  return safeError;
}
