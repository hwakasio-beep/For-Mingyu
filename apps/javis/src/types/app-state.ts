/**
 * Application Modes for JAVIS.
 * - 'presentation': Script teleprompter on G2 (4 lines: 3 current + 1 preview), Page Pro Max remote enabled.
 * - 'conversation': 2-line rolling transcript + 2-line suggestions, remote disabled.
 */
export type AppMode = 'presentation' | 'conversation';

/**
 * Supported STT Engines for Phase 2/3.
 */
export type SttEngine = 'soniox' | 'deepgram';

/**
 * Remote debounce sensitivities in milliseconds.
 * - 180: Sensitive (fast presentations)
 * - 280: Normal (default)
 * - 420: Conservative (avoids accidental page flips)
 */
export type RemoteSensitivityMs = 180 | 280 | 420;

export const DEFAULT_REMOTE_SENSITIVITY_MS: RemoteSensitivityMs = 280;

/**
 * Connection status for the glasses / STT bridge.
 * - 'connected': Active live connection (dot '●')
 * - 'disconnected': Idle / stopped (dot '!')
 * - 'connecting': Initial handshake in progress (dot '!')
 * - 'reconnecting': Reconnecting after socket drop / backoff timer active (dot '!')
 */
export type ConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'connecting'
  | 'reconnecting';

/**
 * User API Keys stored strictly in phone localStorage.
 * NEVER hardcoded, logged, or sent over git.
 */
export interface ApiKeys {
  soniox: string;
  deepgram: string;
  gemini: string;
}

export interface AppConfig {
  mode: AppMode;
  sttEngine: SttEngine;
  remoteSensitivity: RemoteSensitivityMs;
  apiKeys: ApiKeys;
}
