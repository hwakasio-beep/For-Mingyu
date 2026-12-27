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
}

export interface SmallTalkSttAdapter {
  readonly isConnected: boolean;
  connect(config: SttPluginConfig): Promise<void>;
  disconnect(): Promise<void>;
  onTranscript(listener: (event: SttTranscriptEvent) => void): () => void;
}

export interface ByokHintConfig {
  provider: string;
  model: string;
  /** Provided by user at runtime (BYOK). Stored locally only. */
  apiKey: string;
  endpointUrl?: string;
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
