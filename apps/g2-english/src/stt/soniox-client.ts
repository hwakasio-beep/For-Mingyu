import type {
  SmallTalkSttAdapter,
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

/**
 * Reusable Soniox real-time WebSocket STT adapter implementing Issue #1's interface.
 * Security rule: API key must be passed at runtime via `connect({ apiKey })`.
 */
export class SonioxSttClient implements SmallTalkSttAdapter {
  private socket: WebSocket | null = null;
  private connected = false;
  private readonly listeners = new Set<(event: SttTranscriptEvent) => void>();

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

    const endpoint = config.endpointUrl ?? SONIOX_WS_URL;
    const ws = new WebSocket(endpoint);
    this.socket = ws;

    await new Promise<void>((resolve, reject) => {
      const handleOpen = () => {
        this.connected = true;
        // Send initial Soniox stream configuration (runtime BYOK key only).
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
        resolve();
      };

      const handleError = () => {
        this.connected = false;
        reject(new Error("Failed to connect to Soniox real-time STT WebSocket."));
      };

      ws.addEventListener("open", handleOpen, { once: true });
      ws.addEventListener("error", handleError, { once: true });
      ws.addEventListener("message", (msg) => this.handleMessage(msg.data));
      ws.addEventListener("close", () => {
        this.connected = false;
        this.socket = null;
      });
    });
  }

  /** Sends raw 16kHz / 16-bit LE / mono PCM audio chunk to Soniox. */
  public sendAudioChunk(pcmChunk: ArrayBuffer | Uint8Array): void {
    if (!this.socket || !this.connected) return;
    this.socket.send(pcmChunk);
  }

  public async disconnect(): Promise<void> {
    if (!this.socket) {
      this.connected = false;
      return;
    }
    const ws = this.socket;
    this.socket = null;
    this.connected = false;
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

  private handleMessage(rawData: unknown): void {
    if (typeof rawData !== "string") return;
    let payload: {
      tokens?: Array<{ text?: string; is_final?: boolean }>;
      text?: string;
      is_final?: boolean;
    };
    try {
      payload = JSON.parse(rawData);
    } catch {
      return;
    }

    const tokenText = Array.isArray(payload.tokens)
      ? payload.tokens.map((t) => t.text ?? "").join("").trim()
      : "";
    const text = (payload.text ?? tokenText).trim();
    if (!text) return;

    const isFinal =
      typeof payload.is_final === "boolean"
        ? payload.is_final
        : Array.isArray(payload.tokens) && payload.tokens.every((t) => Boolean(t.is_final));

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
      listener(event);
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
}
