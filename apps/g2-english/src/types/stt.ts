/**
 * Reusable STT & BYOK hint interfaces designed to stay compatible
 * with Issue #1's Soniox real-time STT plugin specification.
 *
 * Security rule: Never hardcode API keys here. Load them at runtime
 * from user-provided BYOK local settings or environment variables.
 */

import type { SmallTalkCategoryId } from "./smalltalk.js";

export type SttLanguageMode = "en" | "ko" | "en-ko";

export interface SttTranscriptEvent {
  text: string;
  /** Extracted English core sentence when mixed en/ko code-switching occurs. */
  englishCore?: string;
  isFinal: boolean;
  language: "en" | "ko" | "mixed";
  timestampMs: number;
  source?: "live" | "mock";
}

export interface SttPluginConfig {
  /** Provided by user at runtime (BYOK). Never commit a real key. */
  apiKey: string;
  languageMode: SttLanguageMode;
  endpointUrl?: string;
  /** Max time (ms) to wait for the WebSocket to open before connect() rejects. Default 10000ms. */
  connectTimeoutMs?: number;
}

/** Surfaced via `onError` for auth/config failures, server errors, and premature stream end. */
export interface SttErrorEvent {
  /** Machine-readable code (Soniox error_type/error_code or a client-side code). */
  code: string;
  message: string;
  /** True when the stream cannot continue without reconnecting. */
  fatal: boolean;
  source?: "live" | "mock";
}

export interface SmallTalkSttAdapter {
  readonly isConnected: boolean;
  connect(config: SttPluginConfig): Promise<void>;
  disconnect(): Promise<void>;
  onTranscript(listener: (event: SttTranscriptEvent) => void): () => void;
  onError(listener: (event: SttErrorEvent) => void): () => void;
}

export interface ByokHintConfig {
  provider: string;
  model: string;
  /** Provided by user at runtime (BYOK). Stored locally only. */
  apiKey: string;
  /** Must be an `https:` URL; anything else is rejected and falls back to local hints. */
  endpointUrl?: string;
  /** Optional explicit host allowlist (exact, case-insensitive hostname match). */
  allowedHosts?: readonly string[];
  timeoutMs?: number;
}

export interface SmallTalkHintSuggestion {
  expression: string;
  koreanNuance: string;
  category?: SmallTalkCategoryId;
  categoryLabelKo?: string;
}

export interface SmallTalkHintProvider {
  suggestReplies(
    partnerUtterance: string,
    config?: ByokHintConfig
  ): Promise<SmallTalkHintSuggestion[]>;
}
