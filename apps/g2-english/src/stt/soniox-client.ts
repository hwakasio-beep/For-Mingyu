import type {
  SmallTalkSttAdapter,
  SttErrorEvent,
  SttLanguageMode,
  SttPluginConfig,
  SttTranscriptEvent,
} from "../types/stt.js";

/** Official Soniox real-time WebSocket endpoint (Issue #4 spec). */
export const SONIOX_WS_URL = "wss://stt-rt.soniox.com/transcribe-websocket";

/** Required audio format for Soniox streaming STT. */
export const SONIOX_AUDIO_FORMAT = {
  sampleRate: 16000,
  bitDepth: 16,
  channels: 1,
  encoding: "pcm_s16le",
} as const;

/** Default time to wait for the WebSocket to open before connect() rejects. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

/** WebSocket.readyState value for OPEN (avoids relying on a global WebSocket in tests). */
const WS_READY_OPEN = 1;

export interface MockScenarioLine {
  id: string;
  labelKo: string;
  text: string;
  language: "en" | "ko" | "mixed";
  delayMs: number;
}

/** Pre-scripted workplace small-talk utterances for key-free simulator testing. */
export const MOCK_SMALLTALK_SCENARIOS: readonly MockScenarioLine[] = [
  {
    id: "mock-01",
    labelKo: "주말 안부",
    text: "How was your weekend?",
    language: "en",
    delayMs: 0,
  },
  {
    id: "mock-02",
    labelKo: "커피 제안",
    text: "Want to grab a quick coffee before the meeting?",
    language: "en",
    delayMs: 4200,
  },
  {
    id: "mock-03",
    labelKo: "점심 메뉴 (한영 혼합)",
    text: "오늘 점심 Any lunch plans today?",
    language: "mixed",
    delayMs: 8400,
  },
  {
    id: "mock-04",
    labelKo: "프로젝트/바쁨",
    text: "Looks like you have a really busy week with the project.",
    language: "en",
    delayMs: 12600,
  },
  {
    id: "mock-05",
    labelKo: "발표 칭찬/감사",
    text: "Thanks for jumping on that presentation so quickly!",
    language: "en",
    delayMs: 16800,
  },
  {
    id: "mock-06",
    labelKo: "날씨 인사",
    text: "Pretty chilly weather this morning, huh?",
    language: "en",
    delayMs: 21000,
  },
  {
    id: "mock-07",
    labelKo: "대화 마무리",
    text: "I have to hop onto my next call soon—talk later!",
    language: "en",
    delayMs: 25200,
  },
];

/** Detects language mix and extracts English core segments for matching. */
export function extractEnglishCore(text: string): {
  language: "en" | "ko" | "mixed";
  englishCore: string;
} {
  const hasKo = /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(text);
  const hasEn = /[A-Za-z]/.test(text);

  if (hasEn && hasKo) {
    const englishParts = text
      .replace(/[ㄱ-ㅎㅏ-ㅣ가-힣]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return { language: "mixed", englishCore: englishParts || text.trim() };
  }
  if (hasKo) return { language: "ko", englishCore: text.trim() };
  return { language: "en", englishCore: text.trim() };
}

function resolveLanguageHints(mode: SttLanguageMode): string[] {
  if (mode === "en") return ["en"];
  if (mode === "ko") return ["ko"];
  return ["en", "ko"];
}

interface SonioxToken {
  text?: string;
  is_final?: boolean;
}

/**
 * Shape of a Soniox real-time WebSocket response frame:
 * - Normal frames: `tokens[]` (final tokens are sent once; non-final tokens are
 *   the provisional tail and may repeat/change in later frames).
 * - Error frame: `error_code` (HTTP status), `error_type`, `error_message`, `request_id`.
 * - Finished frame: `tokens: []`, `finished: true`.
 */
interface SonioxMessagePayload {
  tokens?: SonioxToken[];
  text?: string;
  is_final?: boolean;
  finished?: boolean;
  error_code?: number | string;
  error_type?: string;
  error_message?: string;
  request_id?: string;
}

/**
 * Reusable Soniox real-time WebSocket STT adapter implementing Issue #1's interface.
 * Security rule: API key must be passed at runtime via `connect({ apiKey })`.
 *
 * Hardening:
 * - Server error frames (`error_code`/`error_type`/`error_message`) and premature
 *   `finished: true` frames surface through `onError`.
 * - `connect()` rejects on early socket/server errors or after `connectTimeoutMs`
 *   (default 10s).
 * - Every socket listener checks `this.socket === ws` so late events from a stale
 *   socket can never clobber a newer connection.
 * - Final tokens accumulate; the trailing non-final (provisional) segment is
 *   replaced on each incremental frame. When the provisional tail becomes empty,
 *   the full utterance is emitted with `isFinal: true` and the buffer resets.
 * - `disconnect()` sends the Soniox end-of-stream marker (an empty text frame `""`)
 *   best-effort before closing, and clears timers.
 * - API keys and transcripts are never logged.
 */
export class SonioxSttClient implements SmallTalkSttAdapter {
  private socket: WebSocket | null = null;
  private connected = false;
  private pendingConnect: { ws: WebSocket; reject: (error: Error) => void } | null = null;
  private connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private errorSurfaced = false;
  private finalTokensText = "";
  private nonFinalTokensText = "";
  private readonly listeners = new Set<(event: SttTranscriptEvent) => void>();
  private readonly errorListeners = new Set<(event: SttErrorEvent) => void>();

  public get isConnected(): boolean {
    return this.connected;
  }

  public async connect(config: SttPluginConfig): Promise<void> {
    const trimmedKey = config.apiKey.trim();
    if (!trimmedKey) {
      throw new Error(
        "Soniox API key is required for LIVE mode. Use MockSttClient for key-free testing."
      );
    }

    await this.disconnect();

    const endpoint = config.endpointUrl?.trim() || SONIOX_WS_URL;
    const connectTimeoutMs =
      typeof config.connectTimeoutMs === "number" &&
      Number.isFinite(config.connectTimeoutMs) &&
      config.connectTimeoutMs > 0
        ? config.connectTimeoutMs
        : DEFAULT_CONNECT_TIMEOUT_MS;

    const ws = new WebSocket(endpoint);
    this.socket = ws;
    this.connected = false;
    this.errorSurfaced = false;
    this.resetTranscriptBuffer();

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const clearConnectTimer = (): void => {
        if (this.connectTimeoutTimer !== null) {
          clearTimeout(this.connectTimeoutTimer);
          this.connectTimeoutTimer = null;
        }
      };

      const finishResolve = (): void => {
        if (settled) return;
        settled = true;
        clearConnectTimer();
        if (this.pendingConnect?.ws === ws) {
          this.pendingConnect = null;
        }
        resolve();
      };

      const finishReject = (error: Error): void => {
        if (settled) return;
        settled = true;
        clearConnectTimer();
        if (this.pendingConnect?.ws === ws) {
          this.pendingConnect = null;
        }
        reject(error);
      };

      this.pendingConnect = { ws, reject: finishReject };

      this.connectTimeoutTimer = setTimeout(() => {
        if (this.socket !== ws) {
          finishReject(new Error("Soniox connection attempt ended."));
          return;
        }
        const error = new Error(
          `Soniox connection timed out after ${connectTimeoutMs}ms.`
        );
        finishReject(error);
        this.surfaceError(ws, {
          code: "connect_timeout",
          message: error.message,
          fatal: true,
          source: "live",
        });
        this.abandonSocket(ws);
      }, connectTimeoutMs);

      ws.addEventListener("open", () => {
        if (this.socket !== ws) return;
        try {
          // Send initial Soniox stream configuration (runtime BYOK key only;
          // the key is never placed in the URL or logged).
          ws.send(
            JSON.stringify({
              api_key: trimmedKey,
              model: "stt-rt-preview",
              audio_format: SONIOX_AUDIO_FORMAT.encoding,
              sample_rate: SONIOX_AUDIO_FORMAT.sampleRate,
              num_channels: SONIOX_AUDIO_FORMAT.channels,
              language_hints: resolveLanguageHints(config.languageMode),
            })
          );
        } catch {
          const error = new Error("Failed to send Soniox stream configuration.");
          finishReject(error);
          this.surfaceError(ws, {
            code: "config_send_failed",
            message: error.message,
            fatal: true,
            source: "live",
          });
          this.abandonSocket(ws);
          return;
        }
        this.connected = true;
        finishResolve();
      });

      ws.addEventListener("error", () => {
        if (this.socket !== ws) return;
        this.connected = false;
        const error = new Error("Failed to connect to Soniox real-time STT WebSocket.");
        finishReject(error);
        this.surfaceError(ws, {
          code: "socket_error",
          message: error.message,
          fatal: true,
          source: "live",
        });
        this.abandonSocket(ws);
      });

      ws.addEventListener("message", (event: MessageEvent) => {
        if (this.socket !== ws) return;
        this.handleMessage(ws, event.data, finishReject);
      });

      ws.addEventListener("close", (event: CloseEvent) => {
        if (this.socket !== ws) return;
        const wasConnected = this.connected;
        if (!settled) {
          finishReject(
            new Error(
              `Soniox WebSocket closed before opening (code ${event?.code ?? 1006}).`
            )
          );
        } else if (wasConnected && !this.errorSurfaced) {
          this.surfaceError(ws, {
            code: "connection_closed",
            message: `Soniox connection closed unexpectedly (code ${event?.code ?? 1006}).`,
            fatal: true,
            source: "live",
          });
        }
        this.connected = false;
        this.socket = null;
        clearConnectTimer();
        this.resetTranscriptBuffer();
      });
    });
  }

  /** Sends raw 16kHz / 16-bit LE / mono PCM audio chunk to Soniox. */
  public sendAudioChunk(pcmChunk: ArrayBuffer | Uint8Array): void {
    const ws = this.socket;
    if (!ws || !this.connected || ws.readyState !== WS_READY_OPEN) return;
    try {
      ws.send(pcmChunk);
    } catch {
      // Drop the chunk on a transient socket error; the error/close events
      // surface the failure through onError.
    }
  }

  public async disconnect(): Promise<void> {
    if (this.connectTimeoutTimer !== null) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    const pending = this.pendingConnect;
    this.pendingConnect = null;
    if (pending) {
      pending.reject(new Error("Soniox connection cancelled by disconnect()."));
    }

    const ws = this.socket;
    this.socket = null;
    this.connected = false;
    this.resetTranscriptBuffer();
    if (!ws) return;

    if (ws.readyState === WS_READY_OPEN) {
      try {
        // Soniox protocol: an empty text frame signals end-of-audio.
        ws.send("");
      } catch {
        // Best-effort only.
      }
    }
    try {
      ws.close();
    } catch {
      // Ignore close errors during teardown.
    }
  }

  public onTranscript(listener: (event: SttTranscriptEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onError(listener: (event: SttErrorEvent) => void): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  private surfaceError(ws: WebSocket, error: SttErrorEvent): void {
    if (this.socket !== ws || this.errorSurfaced) return;
    this.errorSurfaced = true;
    for (const listener of this.errorListeners) {
      try {
        listener(error);
      } catch {
        // Listener failures must not break the STT event loop.
      }
    }
  }

  private abandonSocket(ws: WebSocket): void {
    if (this.socket === ws) {
      this.socket = null;
      this.connected = false;
      this.resetTranscriptBuffer();
    }
    try {
      ws.close();
    } catch {
      // Ignore close errors during teardown.
    }
  }

  private resetTranscriptBuffer(): void {
    this.finalTokensText = "";
    this.nonFinalTokensText = "";
  }

  private emitTranscriptText(text: string, isFinal: boolean): void {
    const { language, englishCore } = extractEnglishCore(text);
    const event: SttTranscriptEvent = {
      text,
      englishCore,
      isFinal,
      language,
      timestampMs: Date.now(),
      source: "live",
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Listener failures must not break the STT event loop.
      }
    }
  }

  /**
   * Accumulates confirmed tokens and replaces only the trailing provisional
   * segment. Soniox sends each final token exactly once, while non-final tokens
   * are re-sent as they change, so appending the provisional tail would
   * duplicate/stale text.
   */
  private processTokens(tokens: readonly SonioxToken[]): void {
    let newFinal = "";
    let provisional = "";
    for (const token of tokens) {
      if (!token || typeof token.text !== "string" || token.text.length === 0) continue;
      if (token.is_final === true) {
        newFinal += token.text;
      } else {
        provisional += token.text;
      }
    }
    if (newFinal.length > 0) {
      this.finalTokensText += newFinal;
    }
    this.nonFinalTokensText = provisional;

    const combined = `${this.finalTokensText}${this.nonFinalTokensText}`
      .replace(/\s+/g, " ")
      .trim();
    if (!combined) return;

    const utteranceComplete = provisional.trim().length === 0;
    if (utteranceComplete) {
      this.resetTranscriptBuffer();
    }
    this.emitTranscriptText(combined, utteranceComplete);
  }

  private handleMessage(
    ws: WebSocket,
    rawData: unknown,
    rejectPending: (error: Error) => void
  ): void {
    if (this.socket !== ws) return;
    if (typeof rawData !== "string") return;

    let payload: SonioxMessagePayload;
    try {
      payload = JSON.parse(rawData) as SonioxMessagePayload;
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object") return;

    if (
      payload.error_code !== undefined ||
      payload.error_type !== undefined ||
      payload.error_message !== undefined
    ) {
      const code =
        typeof payload.error_type === "string" && payload.error_type.trim().length > 0
          ? payload.error_type.trim()
          : String(payload.error_code ?? "soniox_error");
      const message =
        typeof payload.error_message === "string" &&
        payload.error_message.trim().length > 0
          ? payload.error_message.trim()
          : `Soniox reported an error (code ${payload.error_code ?? "unknown"}).`;
      this.connected = false;
      this.surfaceError(ws, { code, message, fatal: true, source: "live" });
      rejectPending(new Error(`Soniox error (${code}): ${message}`));
      // The server closes the connection immediately after an error frame;
      // close on our side too so a newer connect() cannot race with it.
      this.abandonSocket(ws);
      return;
    }

    if (payload.finished === true) {
      if (Array.isArray(payload.tokens) && payload.tokens.length > 0) {
        this.processTokens(payload.tokens);
      }
      if (this.socket === ws) {
        this.connected = false;
        this.surfaceError(ws, {
          code: "stream_finished",
          message:
            "Soniox stream finished (finished=true) before disconnect() was requested.",
          fatal: true,
          source: "live",
        });
      }
      this.abandonSocket(ws);
      return;
    }

    if (Array.isArray(payload.tokens)) {
      if (payload.tokens.length === 0) return;
      this.processTokens(payload.tokens);
      return;
    }

    // Legacy simple payload shape: { text, is_final }.
    if (typeof payload.text === "string") {
      const text = payload.text.replace(/\s+/g, " ").trim();
      if (!text) return;
      const isFinal = typeof payload.is_final === "boolean" ? payload.is_final : true;
      this.emitTranscriptText(text, isFinal);
    }
  }
}

/**
 * Key-free Mock STT client that replays workplace small-talk scenarios
 * on a schedule so the 576x288 Wingman UI can be tested without a mic or key.
 */
export class MockSttClient implements SmallTalkSttAdapter {
  private connected = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private readonly listeners = new Set<(event: SttTranscriptEvent) => void>();
  private readonly errorListeners = new Set<(event: SttErrorEvent) => void>();
  private readonly scenarios: readonly MockScenarioLine[];

  constructor(scenarios: readonly MockScenarioLine[] = MOCK_SMALLTALK_SCENARIOS) {
    this.scenarios = scenarios;
  }

  public get isConnected(): boolean {
    return this.connected;
  }

  public async connect(_config?: Partial<SttPluginConfig>): Promise<void> {
    await this.disconnect();
    this.connected = true;

    for (const line of this.scenarios) {
      const timer = setTimeout(() => {
        if (!this.connected) return;
        this.emitText(line.text, line.language);
      }, line.delayMs);
      this.timers.push(timer);
    }
  }

  /** Immediately emits a single custom or scripted mock utterance. */
  public emitText(text: string, forcedLanguage?: "en" | "ko" | "mixed"): void {
    const cleaned = text.trim();
    if (!cleaned) return;
    const detected = extractEnglishCore(cleaned);
    const event: SttTranscriptEvent = {
      text: cleaned,
      englishCore: detected.englishCore,
      isFinal: true,
      language: forcedLanguage ?? detected.language,
      timestampMs: Date.now(),
      source: "mock",
    };
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
  }

  public onTranscript(listener: (event: SttTranscriptEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onError(listener: (event: SttErrorEvent) => void): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }
}
