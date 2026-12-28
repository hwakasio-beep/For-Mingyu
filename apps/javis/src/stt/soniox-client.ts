import type {
  SttClientConfig,
  SttErrorEvent,
  SttStreamingClient,
  SttTranscriptEvent,
} from './types.ts';
import type { SttEngine } from '../types/app-state.ts';
import { createSafeError, sanitizeMessage } from '../security/masking.ts';
import { toExactPcmArrayBuffer } from './pcm-buffer.ts';

export const SONIOX_WS_URL = 'wss://stt-rt.soniox.com/transcribe-websocket';
/** Current active Soniox real-time model (stt-rt-preview is no longer listed). */
export const SONIOX_DEFAULT_MODEL = 'stt-rt-v6';
/** WebSocket subprotocol used to send the API key at connection time. */
export const SONIOX_API_KEY_PROTOCOL = 'soniox-api-key';
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

const WS_OPEN_STATE = 1;

export interface SonioxToken {
  text?: string;
  is_final?: boolean;
  /** 'original' | 'translation' | 'none' (optional; absent means spoken/original text) */
  translation_status?: string;
  language?: string;
  source_language?: string;
}

export interface SonioxMessagePayload {
  tokens?: SonioxToken[];
  text?: string;
  translation?: string;
  is_final?: boolean;
  finished?: boolean;
  error_code?: number | string;
  error_type?: string;
  error_message?: string;
}

export interface SonioxClientOptions {
  /** Injectable WebSocket constructor for unit tests */
  webSocketClass?: typeof WebSocket;
}

export class SonioxSttClient implements SttStreamingClient {
  public readonly engine: SttEngine = 'soniox';

  private _socket: WebSocket | null = null;
  private _connected = false;
  private _connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private _errorSurfaced = false;
  private _apiKey = '';

  private _finalOriginalText = '';
  private _nonFinalOriginalText = '';
  private _finalTranslationText = '';
  private _nonFinalTranslationText = '';
  /** Monotonic speech-segment index shared by all snapshots of one utterance. */
  private _segmentIndex = 0;

  private readonly _listeners = new Set<(event: SttTranscriptEvent) => void>();
  private readonly _errorListeners = new Set<(event: SttErrorEvent) => void>();
  private readonly _wsClass: typeof WebSocket;

  constructor(options: SonioxClientOptions = {}) {
    this._wsClass =
      options.webSocketClass ??
      (typeof WebSocket !== 'undefined' ? WebSocket : (null as unknown as typeof WebSocket));
  }

  public get isConnected(): boolean {
    return this._connected;
  }

  public async connect(config: SttClientConfig): Promise<void> {
    const rawKey = config.apiKey?.trim() ?? '';
    if (!rawKey) {
      throw new Error('Soniox 키 필요');
    }
    this._apiKey = rawKey;

    await this.disconnect();

    const endpoint = config.endpointUrl?.trim() || SONIOX_WS_URL;
    const timeoutMs = config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

    if (!this._wsClass) {
      throw new Error('WebSocket is not available in the current runtime environment.');
    }

    let ws: WebSocket;
    try {
      // Soniox WebSocket authentication: the API key travels in the subprotocol list
      // (browser WebSocket cannot set Authorization headers; the JSON `api_key` field
      // is deprecated and refused from 2027-01-15).
      ws = new this._wsClass(endpoint, [SONIOX_API_KEY_PROTOCOL, rawKey]);
    } catch (err) {
      throw createSafeError(err, [rawKey]);
    }
    this._socket = ws;
    this._connected = false;
    this._errorSurfaced = false;
    this._segmentIndex = 0;
    this.resetBuffer();

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const clearTimer = (): void => {
        if (this._connectTimeoutTimer !== null) {
          clearTimeout(this._connectTimeoutTimer);
          this._connectTimeoutTimer = null;
        }
      };

      const finishResolve = (): void => {
        if (settled) return;
        settled = true;
        clearTimer();
        resolve();
      };

      const finishReject = (err: Error): void => {
        if (settled) return;
        settled = true;
        clearTimer();
        reject(err);
      };

      this._connectTimeoutTimer = setTimeout(() => {
        if (this._socket !== ws) {
          finishReject(new Error('Soniox connection attempt cancelled.'));
          return;
        }
        const err = new Error(`Soniox connection timed out after ${timeoutMs}ms.`);
        finishReject(err);
        this.surfaceError(ws, 'connect_timeout', err.message, true);
        this.abandonSocket(ws);
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (this._socket !== ws) return;

        // Language config by mode (or an explicit selected language):
        // - presentation: 'en' only
        // - conversation: 'en', 'ja', 'zh', 'ko' with translation target 'ko'
        const isPresentation = config.mode === 'presentation';
        const explicitLanguage = config.language?.trim().toLowerCase();
        const hintedLanguage =
          explicitLanguage &&
          explicitLanguage !== 'multi' &&
          explicitLanguage !== 'auto' &&
          explicitLanguage !== 'unknown'
            ? explicitLanguage
            : '';
        const languageHints = hintedLanguage
          ? [hintedLanguage]
          : isPresentation
          ? ['en']
          : ['en', 'ja', 'zh', 'ko'];

        const initPayload: Record<string, unknown> = {
          model: SONIOX_DEFAULT_MODEL,
          audio_format: 'pcm_s16le',
          sample_rate: 16000,
          num_channels: 1,
          language_hints: languageHints,
        };

        if (!isPresentation) {
          initPayload.translation = {
            type: 'one_way',
            target_language: config.targetLanguage || 'ko',
          };
        }

        try {
          ws.send(JSON.stringify(initPayload));
        } catch (sendErr) {
          const safeErr = createSafeError(sendErr, [this._apiKey]);
          finishReject(safeErr);
          this.surfaceError(ws, 'config_failed', safeErr.message, true);
          this.abandonSocket(ws);
          return;
        }

        this._connected = true;
        finishResolve();
      });

      ws.addEventListener('error', () => {
        if (this._socket !== ws) return;
        this._connected = false;
        const errMessage = 'Failed to connect to Soniox real-time STT WebSocket.';
        const safeErr = new Error(sanitizeMessage(errMessage, [this._apiKey]));
        finishReject(safeErr);
        this.surfaceError(ws, 'socket_error', safeErr.message, true);
        this.abandonSocket(ws);
      });

      ws.addEventListener('message', (event: MessageEvent) => {
        if (this._socket !== ws) return;
        this.handleMessage(ws, event.data, finishReject);
      });

      ws.addEventListener('close', (event: CloseEvent) => {
        if (this._socket !== ws) return;
        const wasConnected = this._connected;
        this._connected = false;
        this._socket = null;
        clearTimer();
        this.resetBuffer();

        if (!settled) {
          const closeErr = new Error(`Soniox closed before handshake (code ${event?.code ?? 1006}).`);
          finishReject(closeErr);
        } else if (wasConnected && !this._errorSurfaced) {
          this.surfaceError(
            ws,
            'connection_closed',
            `Soniox connection closed unexpectedly (code ${event?.code ?? 1006}).`,
            true
          );
        }
      });
    });
  }

  public sendAudioChunk(chunk: ArrayBuffer | Uint8Array | Int16Array): void {
    const ws = this._socket;
    if (!ws || !this._connected || ws.readyState !== WS_OPEN_STATE) {
      return;
    }

    try {
      ws.send(toExactPcmArrayBuffer(chunk));
    } catch {
      // Chunk drop on transient socket error
    }
  }

  public async disconnect(): Promise<void> {
    if (this._connectTimeoutTimer !== null) {
      clearTimeout(this._connectTimeoutTimer);
      this._connectTimeoutTimer = null;
    }

    const ws = this._socket;
    this._socket = null;
    this._connected = false;
    this.resetBuffer();

    if (!ws) return;

    if (ws.readyState === WS_OPEN_STATE) {
      try {
        // Soniox protocol: empty text frame indicates end of audio
        ws.send('');
      } catch {
        // Best effort
      }
    }

    try {
      ws.close();
    } catch {
      // Ignore
    }
  }

  public onTranscript(listener: (event: SttTranscriptEvent) => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  public onError(listener: (event: SttErrorEvent) => void): () => void {
    this._errorListeners.add(listener);
    return () => {
      this._errorListeners.delete(listener);
    };
  }

  private resetBuffer(): void {
    this._finalOriginalText = '';
    this._nonFinalOriginalText = '';
    this._finalTranslationText = '';
    this._nonFinalTranslationText = '';
  }

  private abandonSocket(ws: WebSocket): void {
    if (this._socket === ws) {
      this._socket = null;
      this._connected = false;
      this.resetBuffer();
    }
    try {
      ws.close();
    } catch {
      // Ignore
    }
  }

  private surfaceError(
    ws: WebSocket,
    code: string,
    rawMessage: string,
    fatal = false
  ): void {
    if (this._socket !== ws && this._socket !== null) return;
    this._errorSurfaced = true;
    const sanitizedMsg = sanitizeMessage(rawMessage, [this._apiKey]);
    const event: SttErrorEvent = {
      code,
      message: sanitizedMsg,
      fatal,
      source: 'soniox',
    };
    for (const listener of this._errorListeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener failures
      }
    }
  }

  private emitTranscript(
    text: string,
    isFinal: boolean,
    translation?: string,
    segmentIndex?: number
  ): void {
    const event: SttTranscriptEvent = {
      text,
      isFinal,
      translation,
      timestampMs: Date.now(),
      source: 'soniox',
      segmentIndex,
    };
    for (const listener of this._listeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener failures
      }
    }
  }

  private processTokens(tokens: readonly SonioxToken[], fallbackTranslation?: string): void {
    // Soniox returns original and translation tokens in the same `tokens[]` array,
    // tagged by `translation_status`. Keep independent final/provisional buffers so
    // the two streams are never concatenated together.
    let finalOriginalChunk = '';
    let nonFinalOriginalChunk = '';
    let finalTranslationChunk = '';
    let nonFinalTranslationChunk = '';
    const pendingTranslationTokens: string[] = [];
    let sawOriginalToken = false;
    let sawTranslationToken = false;

    for (const token of tokens) {
      if (!token || typeof token.text !== 'string' || token.text.length === 0) continue;

      if (token.translation_status === 'translation') {
        sawTranslationToken = true;
        if (token.is_final === true) {
          finalTranslationChunk += token.text;
        } else if (token.is_final === false) {
          nonFinalTranslationChunk += token.text;
        } else {
          // Some translation tokens omit is_final; resolve their finality below
          // based on whether the spoken (original) stream is still provisional.
          pendingTranslationTokens.push(token.text);
        }
        continue;
      }

      // 'original', 'none', undefined or other -> spoken/original text
      sawOriginalToken = true;
      if (token.is_final === true) {
        finalOriginalChunk += token.text;
      } else {
        nonFinalOriginalChunk += token.text;
      }
    }

    if (sawOriginalToken) {
      if (finalOriginalChunk.length > 0) {
        this._finalOriginalText += finalOriginalChunk;
      }
      // Soniox resends non-final tokens on each response: replace provisional text.
      this._nonFinalOriginalText = nonFinalOriginalChunk;
    }

    if (pendingTranslationTokens.length > 0) {
      const originalsPending = this._nonFinalOriginalText.trim().length > 0;
      const pendingText = pendingTranslationTokens.join('');
      if (originalsPending) {
        nonFinalTranslationChunk += pendingText;
      } else {
        // Translation tokens that follow finalized originals are final.
        finalTranslationChunk += pendingText;
      }
    }

    if (sawTranslationToken) {
      if (finalTranslationChunk.length > 0) {
        this._finalTranslationText += finalTranslationChunk;
      }
      this._nonFinalTranslationText = nonFinalTranslationChunk;
    }

    const originalText = `${this._finalOriginalText}${this._nonFinalOriginalText}`
      .replace(/\s+/g, ' ')
      .trim();
    let translationText = `${this._finalTranslationText}${this._nonFinalTranslationText}`
      .replace(/\s+/g, ' ')
      .trim();

    if (!translationText && typeof fallbackTranslation === 'string') {
      translationText = fallbackTranslation.replace(/\s+/g, ' ').trim();
    }

    if (!originalText && !translationText) return;

    const utteranceComplete =
      this._nonFinalOriginalText.trim().length === 0 &&
      this._nonFinalTranslationText.trim().length === 0;
    const segmentIndex = this._segmentIndex;
    if (utteranceComplete) {
      this._segmentIndex += 1;
      this.resetBuffer();
    }

    this.emitTranscript(originalText, utteranceComplete, translationText || undefined, segmentIndex);
  }

  private handleMessage(
    ws: WebSocket,
    rawData: unknown,
    rejectPending: (err: Error) => void
  ): void {
    if (this._socket !== ws) return;
    if (typeof rawData !== 'string') return;

    let payload: SonioxMessagePayload;
    try {
      payload = JSON.parse(rawData) as SonioxMessagePayload;
    } catch {
      return;
    }

    if (!payload || typeof payload !== 'object') return;

    // Handle Soniox error frame
    if (
      payload.error_code !== undefined ||
      payload.error_type !== undefined ||
      payload.error_message !== undefined
    ) {
      const code =
        typeof payload.error_type === 'string' && payload.error_type.trim()
          ? payload.error_type.trim()
          : String(payload.error_code ?? 'soniox_error');
      const message =
        typeof payload.error_message === 'string' && payload.error_message.trim()
          ? payload.error_message.trim()
          : `Soniox reported an error (${code}).`;

      const safeMsg = sanitizeMessage(message, [this._apiKey]);
      this._connected = false;
      this.surfaceError(ws, code, safeMsg, true);
      rejectPending(new Error(`Soniox error (${code}): ${safeMsg}`));
      this.abandonSocket(ws);
      return;
    }

    if (payload.finished === true) {
      if (Array.isArray(payload.tokens) && payload.tokens.length > 0) {
        this.processTokens(payload.tokens, payload.translation);
      }
      this._connected = false;
      this.surfaceError(ws, 'stream_finished', 'Soniox stream finished unexpectedly.', true);
      this.abandonSocket(ws);
      return;
    }

    if (Array.isArray(payload.tokens)) {
      if (payload.tokens.length === 0) return;
      this.processTokens(payload.tokens, payload.translation);
      return;
    }

    // Direct text frame fallback
    if (typeof payload.text === 'string') {
      const text = payload.text.replace(/\s+/g, ' ').trim();
      if (!text) return;
      const isFinal = typeof payload.is_final === 'boolean' ? payload.is_final : true;
      const segmentIndex = this._segmentIndex;
      if (isFinal) {
        this._segmentIndex += 1;
      }
      this.emitTranscript(text, isFinal, payload.translation, segmentIndex);
    }
  }
}
