import type {
  SttClientConfig,
  SttErrorEvent,
  SttStreamingClient,
  SttTranscriptEvent,
  TranslationHook,
} from './types.ts';
import type { SttEngine } from '../types/app-state.ts';
import { sanitizeMessage } from '../security/masking.ts';
import { toExactPcmArrayBuffer } from './pcm-buffer.ts';

export const DEEPGRAM_WS_BASE_URL = 'wss://api.deepgram.com/v1/listen';
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
/** Non-fatal notice when Gemini returned no Korean translation for a final utterance. */
export const DEEPGRAM_TRANSLATION_ERROR_CODE = 'translation_failed';
export const DEEPGRAM_TRANSLATION_ERROR_MESSAGE = '번역 오류: 번역 결과를 받지 못했습니다.';

/**
 * Resolves the Deepgram `language` query parameter from the selected mode or
 * an explicit language hint.
 * - Presentation mode is English only -> `en`.
 * - Conversation mode with no explicit source language -> `multi` (nova-3
 *   multilingual / code-switching across en/ja/zh/ko).
 * - An explicit selected language (e.g. `ja`, `zh`, `ko`, `en`) wins.
 */
export function resolveDeepgramLanguage(mode: SttClientConfig['mode'], language?: string): string {
  const normalized = typeof language === 'string' ? language.trim().toLowerCase() : '';
  if (normalized && normalized !== 'auto' && normalized !== 'unknown') {
    return normalized;
  }
  return mode === 'presentation' ? 'en' : 'multi';
}

const WS_OPEN_STATE = 1;

export interface DeepgramAlternative {
  transcript?: string;
  confidence?: number;
  languages?: string[];
}

export interface DeepgramChannel {
  alternatives?: DeepgramAlternative[];
}

export interface DeepgramMessagePayload {
  is_final?: boolean;
  speech_final?: boolean;
  channel?: DeepgramChannel;
  type?: string;
  error?: string;
  message?: string;
}

export interface DeepgramClientOptions {
  /** Injectable WebSocket constructor for unit tests */
  webSocketClass?: typeof WebSocket;
}

export class DeepgramSttClient implements SttStreamingClient {
  public readonly engine: SttEngine = 'deepgram';

  private _socket: WebSocket | null = null;
  private _connected = false;
  private _connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private _errorSurfaced = false;
  private _apiKey = '';
  private _translationHook?: TranslationHook;
  /** Monotonic per-message sequence used to drop late out-of-order translations. */
  private _messageSeq = 0;
  /** Highest FINAL message sequence already emitted (interims never advance it). */
  private _lastEmittedSeq = 0;
  /** Monotonic speech-segment index shared by all snapshots of one segment. */
  private _segmentIndex = 0;

  private readonly _listeners = new Set<(event: SttTranscriptEvent) => void>();
  private readonly _errorListeners = new Set<(event: SttErrorEvent) => void>();
  private readonly _wsClass: typeof WebSocket;

  constructor(options: DeepgramClientOptions = {}) {
    this._wsClass =
      options.webSocketClass ??
      (typeof WebSocket !== 'undefined' ? WebSocket : (null as unknown as typeof WebSocket));
  }

  public get isConnected(): boolean {
    return this._connected;
  }

  public setTranslationHook(hook?: TranslationHook): void {
    this._translationHook = hook;
  }

  public async connect(config: SttClientConfig): Promise<void> {
    const rawKey = config.apiKey?.trim() ?? '';
    if (!rawKey) {
      throw new Error('Deepgram 키 필요');
    }
    this._apiKey = rawKey;
    this._translationHook = config.translationHook ?? this._translationHook;

    await this.disconnect();

    const baseUrl = config.endpointUrl?.trim() || DEEPGRAM_WS_BASE_URL;
    const timeoutMs = config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

    if (!this._wsClass) {
      throw new Error('WebSocket is not available in the current runtime environment.');
    }

    // Build URL query parameters
    const url = new URL(baseUrl);
    url.searchParams.set('model', 'nova-3');
    url.searchParams.set('encoding', 'linear16');
    url.searchParams.set('sample_rate', '16000');
    url.searchParams.set('channels', '1');
    url.searchParams.set('interim_results', 'true');
    url.searchParams.set('smart_format', 'true');

    // Language hint: presentation is English-only; conversation uses nova-3
    // `language=multi` for multilingual code-switching unless an explicit
    // selected source language is supplied. Never send detect_language (not
    // supported on Deepgram streaming).
    url.searchParams.set('language', resolveDeepgramLanguage(config.mode, config.language));

    // Browser WebSocket authentication: pass ['token', apiKey] as subprotocol
    const endpointUrl = url.toString();
    const ws = new this._wsClass(endpointUrl, ['token', rawKey]);
    this._socket = ws;
    this._connected = false;
    this._errorSurfaced = false;
    this._messageSeq = 0;
    this._lastEmittedSeq = 0;
    this._segmentIndex = 0;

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
          finishReject(new Error('Deepgram connection attempt cancelled.'));
          return;
        }
        const err = new Error(`Deepgram connection timed out after ${timeoutMs}ms.`);
        finishReject(err);
        this.surfaceError(ws, 'connect_timeout', err.message, true);
        this.abandonSocket(ws);
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (this._socket !== ws) return;
        this._connected = true;
        finishResolve();
      });

      ws.addEventListener('error', () => {
        if (this._socket !== ws) return;
        this._connected = false;
        const errMessage = 'Failed to connect to Deepgram real-time STT WebSocket.';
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

        if (!settled) {
          const closeErr = new Error(
            `Deepgram closed before handshake (code ${event?.code ?? 1006}).`
          );
          finishReject(closeErr);
        } else if (wasConnected && !this._errorSurfaced) {
          this.surfaceError(
            ws,
            'connection_closed',
            `Deepgram connection closed unexpectedly (code ${event?.code ?? 1006}).`,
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

    if (!ws) return;

    if (ws.readyState === WS_OPEN_STATE) {
      try {
        // Deepgram protocol: send CloseStream JSON frame
        ws.send(JSON.stringify({ type: 'CloseStream' }));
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

  private abandonSocket(ws: WebSocket): void {
    if (this._socket === ws) {
      this._socket = null;
      this._connected = false;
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
    // Only a fatal error suppresses the later 'connection_closed' notice.
    if (fatal) {
      this._errorSurfaced = true;
    }
    const sanitizedMsg = sanitizeMessage(rawMessage, [this._apiKey]);
    const event: SttErrorEvent = {
      code,
      message: sanitizedMsg,
      fatal,
      source: 'deepgram',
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
      source: 'deepgram',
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

  private handleMessage(
    ws: WebSocket,
    rawData: unknown,
    rejectPending: (err: Error) => void
  ): void {
    if (this._socket !== ws) return;
    if (typeof rawData !== 'string') return;

    let payload: DeepgramMessagePayload;
    try {
      payload = JSON.parse(rawData) as DeepgramMessagePayload;
    } catch {
      return;
    }

    if (!payload || typeof payload !== 'object') return;

    if (payload.type === 'Error' || payload.error) {
      const errMessage = payload.error || payload.message || 'Deepgram streaming error';
      const safeMsg = sanitizeMessage(errMessage, [this._apiKey]);
      this._connected = false;
      this.surfaceError(ws, 'deepgram_error', safeMsg, true);
      rejectPending(new Error(`Deepgram error: ${safeMsg}`));
      this.abandonSocket(ws);
      return;
    }

    const alt = payload.channel?.alternatives?.[0];
    const text = alt?.transcript?.trim();
    if (!text) return;

    const isFinal = payload.is_final === true;
    const seq = ++this._messageSeq;
    // Interim snapshots and the final snapshot of one speech segment share an
    // index; the next segment increments it.
    const segmentIndex = this._segmentIndex;
    if (isFinal) {
      this._segmentIndex += 1;
    }

    // Never run the (costly) translation hook on interim partial utterances, and only
    // translate finalized sentences when a hook is present (e.g. Gemini for Deepgram).
    if (isFinal && this._translationHook) {
      this._translationHook(text)
        .then((translation) => {
          const cleaned = typeof translation === 'string' ? translation.trim() : '';
          if (!cleaned) {
            // Failed/empty translation: never duplicate the original as a translation.
            this.emitFinalIfFresh(seq, text, undefined, segmentIndex);
            this.surfaceError(
              ws,
              DEEPGRAM_TRANSLATION_ERROR_CODE,
              DEEPGRAM_TRANSLATION_ERROR_MESSAGE,
              false
            );
            return;
          }
          this.emitFinalIfFresh(seq, text, cleaned, segmentIndex);
        })
        .catch((err: unknown) => {
          this.emitFinalIfFresh(seq, text, undefined, segmentIndex);
          const reason =
            err instanceof Error && err.message.trim()
              ? err.message.trim()
              : DEEPGRAM_TRANSLATION_ERROR_MESSAGE;
          const message = reason.startsWith('번역 오류:')
            ? reason
            : `번역 오류: ${reason}`;
          this.surfaceError(ws, DEEPGRAM_TRANSLATION_ERROR_CODE, message, false);
        });
      return;
    }

    if (isFinal) {
      this.emitFinalIfFresh(seq, text, undefined, segmentIndex);
    } else {
      // Interim snapshots are provisional and go out immediately. They never
      // advance `_lastEmittedSeq`, so a translation that resolves a moment later
      // for the finalized segment is NOT dropped just because the next segment's
      // interim already arrived (v0.1.3 fix).
      if (this._socket === null) return;
      this.emitTranscript(text, false, undefined, segmentIndex);
    }
  }

  /**
   * Emits a FINAL transcript only if no newer final has already been emitted, so
   * a late translation response can never overwrite a fresher final sentence.
   * Interim snapshots never block a pending final translation.
   */
  private emitFinalIfFresh(
    seq: number,
    text: string,
    translation?: string,
    segmentIndex?: number
  ): void {
    if (this._socket === null) return;
    if (seq <= this._lastEmittedSeq) return;
    this._lastEmittedSeq = seq;
    this.emitTranscript(text, true, translation, segmentIndex);
  }
}
