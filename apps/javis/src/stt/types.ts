import type { AppMode, SttEngine } from '../types/app-state.ts';

/** Required 16kHz / 16-bit LE / mono PCM format for both Soniox and Deepgram */
export const AUDIO_PCM_CONFIG = {
  sampleRate: 16000,
  bitDepth: 16,
  channels: 1,
  encoding: 'linear16',
} as const;

export interface SttTranscriptEvent {
  text: string;
  isFinal: boolean;
  language?: string;
  translation?: string;
  timestampMs: number;
  source: SttEngine;
  /**
   * Monotonic speech-segment index (v0.1.3). All interim/final snapshots of the
   * same utterance segment share one index; a new segment increments it. Used
   * by SentenceAccumulator to place late translation responses on the right
   * sentence chunk.
   */
  segmentIndex?: number;
}

export interface SttErrorEvent {
  code: string;
  message: string;
  fatal?: boolean;
  source: SttEngine;
}

export interface SttClientConfig {
  apiKey: string;
  mode: AppMode;
  targetLanguage?: string;
  /**
   * Optional source-language hint from the selected mode/language (ISO code
   * such as 'en', 'ja', 'zh', 'ko', or 'multi' for conversation mode).
   */
  language?: string;
  endpointUrl?: string;
  connectTimeoutMs?: number;
  /** Optional translation hook placeholder for engines without native translation (e.g. Deepgram) */
  translationHook?: TranslationHook;
}

/**
 * Placeholder hook interface for Deepgram real-time translation (to be implemented with Gemini in Phase 3/3).
 */
export type TranslationHook = (
  text: string,
  sourceLang?: string,
  targetLang?: string
) => Promise<string>;

export interface SttStreamingClient {
  readonly isConnected: boolean;
  readonly engine: SttEngine;
  connect(config: SttClientConfig): Promise<void>;
  sendAudioChunk(chunk: ArrayBuffer | Uint8Array | Int16Array): void;
  disconnect(): Promise<void>;
  onTranscript(listener: (event: SttTranscriptEvent) => void): () => void;
  onError(listener: (event: SttErrorEvent) => void): () => void;
}

/**
 * Early validation result for API keys before opening sockets or audio streams.
 */
export interface EarlyKeyValidationResult {
  valid: boolean;
  guideMessage?: string;
}
