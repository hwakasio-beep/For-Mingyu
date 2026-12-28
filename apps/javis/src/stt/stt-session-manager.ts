import type { ApiKeys, AppMode, ConnectionStatus, SttEngine } from '../types/app-state.ts';
import type {
  EarlyKeyValidationResult,
  SttClientConfig,
  SttStreamingClient,
  SttTranscriptEvent,
  TranslationHook,
} from './types.ts';
import { G2MicrophoneBridge } from '../audio/g2-mic-bridge.ts';
import { SonioxSttClient } from './soniox-client.ts';
import { DeepgramSttClient, DEEPGRAM_TRANSLATION_ERROR_CODE } from './deepgram-client.ts';

export interface BackoffScheduleOptions {
  initialDelayMs?: number; // default: 500ms
  maxDelayMs?: number; // default: 10000ms (10s)
  multiplier?: number; // default: 2.0
  jitter?: number; // 0.0 to 1.0 (default: 0 for tests, can be enabled)
}

export interface SttSessionManagerOptions {
  backoff?: BackoffScheduleOptions;
  /** Injectable timer functions for testing */
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** Factory or instances for STT clients */
  createClient?: (engine: SttEngine) => SttStreamingClient;
  /** Audio mic bridge */
  micBridge?: G2MicrophoneBridge;
}

export interface SttSessionCallbacks {
  onStatusChange?: (status: ConnectionStatus) => void;
  onTranscript?: (event: SttTranscriptEvent) => void;
  onGuidance?: (guideMessage: string) => void;
  /** Non-fatal status notice (e.g. "번역 오류: …"); the session stays connected. */
  onNotice?: (noticeMessage: string) => void;
  onError?: (error: Error) => void;
}

/**
 * Validates whether the required API keys are present before starting live session.
 * Early Interception Rules:
 * - Deepgram selected: requires Gemini key (for Part 3 translation). If empty -> "Gemini 키 필요"
 * - Deepgram selected: requires Deepgram key. If empty -> "Deepgram 키 필요"
 * - Soniox selected: requires Soniox key. If empty -> "Soniox 키 필요"
 */
export function validateApiKeysForStart(
  engine: SttEngine,
  keys: ApiKeys
): EarlyKeyValidationResult {
  if (engine === 'deepgram') {
    // Priority: Gemini key check is mandatory per Issue #10 spec
    if (!keys.gemini || !keys.gemini.trim()) {
      return { valid: false, guideMessage: 'Gemini 키 필요' };
    }
    if (!keys.deepgram || !keys.deepgram.trim()) {
      return { valid: false, guideMessage: 'Deepgram 키 필요' };
    }
  } else if (engine === 'soniox') {
    if (!keys.soniox || !keys.soniox.trim()) {
      return { valid: false, guideMessage: 'Soniox 키 필요' };
    }
  }

  return { valid: true };
}

export class SttSessionManager {
  private _status: ConnectionStatus = 'disconnected';
  private _engine: SttEngine = 'soniox';
  private _mode: AppMode = 'presentation';
  private _keys: ApiKeys = { soniox: '', deepgram: '', gemini: '' };
  private _targetLanguage: string = 'ko';
  private _language: string | undefined;
  private _isRunning = false;

  private _currentClient: SttStreamingClient | null = null;
  private _micBridge: G2MicrophoneBridge;

  private readonly _createClient: (engine: SttEngine) => SttStreamingClient;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;

  // Backoff parameters
  private readonly _initialDelayMs: number;
  private readonly _maxDelayMs: number;
  private readonly _multiplier: number;
  private readonly _jitter: number;

  private _currentDelayMs: number;
  private _reconnectTimer: unknown = null;
  private _lastFinalTranscript = '';

  private _callbacks: SttSessionCallbacks = {};
  private _translationHook?: TranslationHook;

  constructor(options: SttSessionManagerOptions = {}) {
    this._createClient =
      options.createClient ??
      ((engine: SttEngine) => {
        return engine === 'soniox' ? new SonioxSttClient() : new DeepgramSttClient();
      });

    this._micBridge = options.micBridge ?? new G2MicrophoneBridge();

    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn = options.clearTimeoutFn ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));

    const bo = options.backoff ?? {};
    this._initialDelayMs = bo.initialDelayMs ?? 500;
    this._maxDelayMs = bo.maxDelayMs ?? 10_000;
    this._multiplier = bo.multiplier ?? 2.0;
    this._jitter = bo.jitter ?? 0;
    this._currentDelayMs = this._initialDelayMs;

    // Route mic audio to current active STT client
    this._micBridge.onPcmChunk((chunk) => {
      if (this._isRunning && this._status === 'connected' && this._currentClient) {
        this._currentClient.sendAudioChunk(chunk);
      }
    });

    this._micBridge.onError((_err, guide) => {
      this.setStatus('disconnected');
      this._callbacks.onGuidance?.(guide);
      // Mic error stops session to avoid spinning
      void this.stop();
    });
  }

  public get isRunning(): boolean {
    return this._isRunning;
  }

  public get status(): ConnectionStatus {
    return this._status;
  }

  public get currentEngine(): SttEngine {
    return this._engine;
  }

  public get lastFinalTranscript(): string {
    return this._lastFinalTranscript;
  }

  public getCurrentDelayMs(): number {
    return this._currentDelayMs;
  }

  public setTranslationHook(hook?: TranslationHook): void {
    this._translationHook = hook;
  }

  public setCallbacks(callbacks: SttSessionCallbacks): void {
    this._callbacks = callbacks;
  }

  private setStatus(status: ConnectionStatus): void {
    this._status = status;
    this._callbacks.onStatusChange?.(status);
  }

  /**
   * Starts live real-time STT session with early key check and auto-reconnect.
   */
  public async start(params: {
    engine: SttEngine;
    mode: AppMode;
    keys: ApiKeys;
    targetLanguage?: string;
    /** Explicit source-language hint (ISO code or 'multi'); defaults by mode. */
    language?: string;
  }): Promise<{ success: boolean; guideMessage?: string }> {
    this._engine = params.engine;
    this._mode = params.mode;
    this._keys = params.keys;
    this._targetLanguage = params.targetLanguage ?? 'ko';
    this._language = params.language;

    // 1. Mandatory Early Key Check (Zero socket connections if keys missing)
    const keyCheck = validateApiKeysForStart(this._engine, this._keys);
    if (!keyCheck.valid) {
      const guide = keyCheck.guideMessage || '키 필요';
      this._callbacks.onGuidance?.(guide);
      return { success: false, guideMessage: guide };
    }

    // Stop existing session completely if any was running
    await this.stop();

    this._isRunning = true;
    this._currentDelayMs = this._initialDelayMs;
    this.setStatus('connecting');

    // 2. Start G2 Microphone Bridge
    const micStarted = await this._micBridge.start();
    if (!micStarted) {
      this._isRunning = false;
      this.setStatus('disconnected');
      const guide = this._micBridge.lastGuideMessage || '마이크 권한 필요';
      this._callbacks.onGuidance?.(guide);
      return { success: false, guideMessage: guide };
    }

    // 3. Connect STT Client
    await this.performConnect();

    return { success: true };
  }

  /**
   * Performs STT client connection attempt.
   */
  private async performConnect(): Promise<void> {
    if (!this._isRunning) return;

    // Cleanup previous client socket if any
    if (this._currentClient) {
      try {
        await this._currentClient.disconnect();
      } catch {
        // Ignore
      }
      this._currentClient = null;
    }

    const client = this._createClient(this._engine);
    this._currentClient = client;

    // Tracks the lifecycle of THIS connection attempt so that the same failure
    // (client onError + connect() rejection) only schedules one reconnect.
    let phase: 'connecting' | 'connected' | 'dropped' = 'connecting';
    const handleDropOnce = (): void => {
      if (phase === 'dropped') return;
      phase = 'dropped';
      this.handleConnectionDrop();
    };

    // Attach listeners
    client.onTranscript((event) => {
      if (!this._isRunning) return;
      if (event.isFinal && event.text.trim().length > 0) {
        this._lastFinalTranscript = event.text;
      }
      this._callbacks.onTranscript?.(event);
    });

    client.onError((err) => {
      if (!this._isRunning) return;
      if (this._currentClient !== client) return;
      // A failed translation is a non-fatal notice: keep the socket and session alive.
      if (err?.code === DEEPGRAM_TRANSLATION_ERROR_CODE) {
        this._callbacks.onNotice?.(err.message);
        return;
      }
      handleDropOnce();
    });

    const apiKey = this._engine === 'soniox' ? this._keys.soniox : this._keys.deepgram;
    const clientConfig: SttClientConfig = {
      apiKey,
      mode: this._mode,
      targetLanguage: this._targetLanguage || 'ko',
      // Always pass an explicit language hint matching the selected mode/language.
      language: this._language ?? (this._mode === 'presentation' ? 'en' : 'multi'),
      translationHook: this._translationHook,
    };

    try {
      await client.connect(clientConfig);
      if (!this._isRunning) {
        await client.disconnect();
        return;
      }
      if (phase === 'connecting') {
        // Reconnection or initial connection succeeded!
        phase = 'connected';
        this._currentDelayMs = this._initialDelayMs;
        this.clearReconnectTimer();
        this.setStatus('connected');
      }
    } catch {
      if (!this._isRunning) return;
      if (this._currentClient !== client) return;
      handleDropOnce();
    }
  }

  /**
   * Handles socket drop: updates status to reconnecting ('!'), preserves last final text,
   * schedules next reconnect with exponential backoff.
   */
  private handleConnectionDrop(): void {
    if (!this._isRunning) return;

    this.setStatus('reconnecting');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    if (!this._isRunning) return;

    const delay = this._currentDelayMs;

    // Compute next delay with exponential backoff: delay * multiplier, capped at maxDelayMs
    let nextDelay = Math.min(this._maxDelayMs, Math.round(this._currentDelayMs * this._multiplier));
    if (this._jitter > 0) {
      const delta = (Math.random() * 2 - 1) * this._jitter * nextDelay;
      nextDelay = Math.max(this._initialDelayMs, Math.round(nextDelay + delta));
    }
    this._currentDelayMs = nextDelay;

    this._reconnectTimer = this._setTimeoutFn(() => {
      this._reconnectTimer = null;
      if (!this._isRunning) return;
      void this.performConnect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this._reconnectTimer !== null) {
      this._clearTimeoutFn(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  /**
   * Stops live session cleanly.
   * Cancels reconnect timers, closes socket, and stops mic bridge (0 leaks).
   */
  public async stop(): Promise<void> {
    this._isRunning = false;
    this.clearReconnectTimer();

    // Disconnect STT client
    if (this._currentClient) {
      const client = this._currentClient;
      this._currentClient = null;
      try {
        await client.disconnect();
      } catch {
        // Ignore
      }
    }

    // Stop mic bridge
    try {
      await this._micBridge.stop();
    } catch {
      // Ignore
    }

    this.setStatus('disconnected');
  }

  public destroy(): void {
    void this.stop();
    this._callbacks = {};
    this._micBridge.destroy();
  }
}
