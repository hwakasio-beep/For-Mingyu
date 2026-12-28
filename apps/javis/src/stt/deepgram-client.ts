import type {
  SttClientConfig,
  SttErrorEvent,
  SttStreamingClient,
  SttTranscriptEvent,
  TranslationHook,
} from './types.ts';
import type { SttEngine } from '../types/app-state.ts';
import { sanitizeMessage } from '../security/masking.ts';

export const DEEPGRAM_WS_BASE_URL = 'wss://api.deepgram.com/v1/listen';
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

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
  private _lastEmittedSeq = 0;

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

    if (config.mode === 'presentation') {
      url.searchParams.set('language', 'en');
    } else {
      // Deepgram streaming does not support detect_language=true; nova-3 uses language=multi
      // for multilingual / code-switching conversation mode.
      url.searchParams.set('language', 'multi');
    }

    // Browser WebSocket authentication: pass ['token', apiKey] as subprotocol
    const endpointUrl = url.toString();
    const ws = new this._wsClass(endpointUrl, ['token', rawKey]);
    this._socket = ws;
    this._connected = false;
    this._errorSurfaced = false;
    this._messageSeq = 0;
    this._lastEmittedSeq = 0;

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
      if (chunk instanceof Uint8Array) {
        ws.send(chunk);
      } else if (chunk instanceof ArrayBuffer) {
        ws.send(chunk);
      } else if (ArrayBuffer.isView(chunk)) {
        ws.send(chunk.buffer);
      }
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
    this._errorSurfaced = true;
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

  private emitTranscript(text: string, isFinal: boolean, translation?: string): void {
    const event: SttTranscriptEvent = {
      text,
      isFinal,
      translation,
      timestampMs: Date.now(),
      source: 'deepgram',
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

    // Never run the (costly) translation hook on interim partial utterances, and only
    // translate finalized sentences when a hook is present (e.g. Gemini for Deepgram).
    if (isFinal && this._translationHook) {
      this._translationHook(text)
        .then((translation) => {
          this.emitIfFresh(seq, text, isFinal, translation);
        })
        .catch(() => {
          this.emitIfFresh(seq, text, isFinal);
        });
      return;
    }

    this.emitIfFresh(seq, text, isFinal);
  }

  /**
   * Emits a transcript only if no newer message has already been emitted, so a late
   * translation response can never overwrite a fresher transcript.
   */
  private emitIfFresh(
    seq: number,
    text: string,
    isFinal: boolean,
    translation?: string
  ): void {
    if (this._socket === null) return;
    if (seq <= this._lastEmittedSeq) return;
    this._lastEmittedSeq = seq;
    this.emitTranscript(text, isFinal, translation);
  }
}
