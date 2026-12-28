import type { ApiKeys } from '../types/app-state.ts';

const STORAGE_KEY_SONIOX = 'javis_api_key_soniox';
const STORAGE_KEY_DEEPGRAM = 'javis_api_key_deepgram';
const STORAGE_KEY_GEMINI = 'javis_api_key_gemini';

function safeGetItem(key: string): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key) || '';
    }
  } catch {
    // Ignore localStorage access failures (e.g. private browsing restrictions)
  }
  return '';
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (value) {
        window.localStorage.setItem(key, value.trim());
      } else {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore localStorage access failures
  }
}

/**
 * Loads API keys from browser localStorage.
 * Keys are never logged, printed, or sent outside the device.
 */
export function loadApiKeys(): ApiKeys {
  return {
    soniox: safeGetItem(STORAGE_KEY_SONIOX),
    deepgram: safeGetItem(STORAGE_KEY_DEEPGRAM),
    gemini: safeGetItem(STORAGE_KEY_GEMINI),
  };
}

/**
 * Saves API keys strictly into browser localStorage.
 */
export function saveApiKeys(keys: Partial<ApiKeys>): void {
  if (keys.soniox !== undefined) safeSetItem(STORAGE_KEY_SONIOX, keys.soniox);
  if (keys.deepgram !== undefined) safeSetItem(STORAGE_KEY_DEEPGRAM, keys.deepgram);
  if (keys.gemini !== undefined) safeSetItem(STORAGE_KEY_GEMINI, keys.gemini);
}
