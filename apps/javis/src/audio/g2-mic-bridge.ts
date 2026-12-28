import { createSafeError } from '../security/masking.ts';
import { buildG2StartUpPage } from '../display/g2-glasses-bridge.ts';

/**
 * Minimal interface to abstract @evenrealities/even_hub_sdk EvenAppBridge.
 * Allows pure unit testing without requiring the actual Even Hub WebView runtime.
 */
export interface EvenAppAudioBridgeLike {
  audioControl(isOpen: boolean, source?: string): Promise<boolean>;
  onEvenHubEvent(
    callback: (event: {
      audioEvent?: {
        audioPcm?: Uint8Array;
        source?: string;
      };
    }) => void
  ): () => void;
  createStartUpPageContainer?(container?: unknown): Promise<unknown>;
}

export type PcmChunkCallback = (chunk: Uint8Array) => void;
export type AudioErrorCallback = (error: Error, guideMessage: string) => void;

export interface G2MicrophoneBridgeOptions {
  /** Injected bridge for testing or custom runtime */
  bridge?: EvenAppAudioBridgeLike;
  /** Custom bridge resolver */
  bridgeResolver?: () => Promise<EvenAppAudioBridgeLike | null>;
  /** Sensitive keys to scrub from any error messages */
  sensitiveKeys?: readonly string[];
  /**
   * Idempotent startup-page hook owned by the glasses display adapter.
   * When provided, the mic bridge awaits this instead of calling
   * createStartUpPageContainer itself, so the one-shot startup page is
   * created exactly once (with the 576x288 text container layout).
   */
  ensureStartupPage?: () => Promise<unknown>;
}

/**
 * Bridge for G2 glasses microphone capturing 16kHz / 16-bit LE / mono PCM.
 * Interacts with Even Hub SDK bridge.audioControl(true/false) and dispatches PCM frames.
 */
export class G2MicrophoneBridge {
  private _isActive = false;
  private _bridge: EvenAppAudioBridgeLike | null = null;
  private _unsubscribeEvent: (() => void) | null = null;
  private readonly _bridgeResolver?: () => Promise<EvenAppAudioBridgeLike | null>;
  private readonly _pcmListeners = new Set<PcmChunkCallback>();
  private readonly _errorListeners = new Set<AudioErrorCallback>();
  private readonly _sensitiveKeys: readonly string[];
  private readonly _ensureStartupPage?: () => Promise<unknown>;
  private _lastGuideMessage: string | null = null;

  constructor(options: G2MicrophoneBridgeOptions = {}) {
    this._bridge = options.bridge ?? null;
    this._bridgeResolver = options.bridgeResolver;
    this._sensitiveKeys = options.sensitiveKeys ?? [];
    this._ensureStartupPage = options.ensureStartupPage;
  }

  public get isActive(): boolean {
    return this._isActive;
  }

  public get lastGuideMessage(): string | null {
    return this._lastGuideMessage;
  }

  /**
   * Resolves the EvenAppBridge instance.
   */
  private async resolveBridge(): Promise<EvenAppAudioBridgeLike | null> {
    if (this._bridge) {
      return this._bridge;
    }
    if (this._bridgeResolver) {
      return await this._bridgeResolver();
    }
    // Lazy runtime load of @evenrealities/even_hub_sdk if in supported environment
    try {
      const sdk = await import('@evenrealities/even_hub_sdk');
      if (sdk) {
        if (typeof sdk.waitForEvenAppBridge === 'function') {
          try {
            const bridge = await Promise.race([
              sdk.waitForEvenAppBridge(),
              new Promise<null>((_, reject) =>
                setTimeout(() => reject(new Error('waitForEvenAppBridge timeout')), 2500)
              ),
            ]);
            if (bridge) {
              return bridge as unknown as EvenAppAudioBridgeLike;
            }
          } catch {
            // Fall back to getInstance() if wait timed out or failed
          }
        }
        if (typeof sdk.EvenAppBridge?.getInstance === 'function') {
          const instance = sdk.EvenAppBridge.getInstance();
          return instance as unknown as EvenAppAudioBridgeLike;
        }
      }
    } catch {
      // SDK not available in this environment (e.g. plain browser or unit test)
    }
    return null;
  }

  /**
   * Starts G2 microphone audio capture.
   * Ensures startup page container is created before enabling audio control
   * so physical G2 glasses hardware microphone does not reject with false.
   * Calls bridge.audioControl(true) and registers audioEvent listener.
   * If permission is denied or bridge fails, emits a 1-line guidance message (no blank screen).
   */
  public async start(): Promise<boolean> {
    if (this._isActive) {
      return true;
    }

    this._lastGuideMessage = null;

    let bridge: EvenAppAudioBridgeLike | null = null;
    try {
      bridge = await this.resolveBridge();
    } catch (err) {
      const safeErr = createSafeError(err, this._sensitiveKeys);
      this.surfaceError(safeErr, '마이크 초기화 실패');
      return false;
    }

    if (!bridge) {
      const err = new Error('EvenAppBridge is not available in the current environment.');
      this.surfaceError(err, 'G2 마이크 브리지 없음');
      return false;
    }

    this._bridge = bridge;

    // Ensure startup page container is created before enabling audioControl
    // on physical G2 hardware (prevents audioControl returning false).
    // The startup page is one-shot: when the glasses display adapter owns it,
    // await its idempotent helper instead of creating a second, empty page.
    if (this._ensureStartupPage) {
      try {
        await this._ensureStartupPage();
      } catch {
        // Best effort; audioControl below surfaces the hardware error if startup failed.
      }
    } else if (typeof bridge.createStartUpPageContainer === 'function') {
      try {
        await bridge.createStartUpPageContainer(buildG2StartUpPage(''));
      } catch {
        // Startup container creation is best-effort (e.g. may already be active)
      }
    }

    // Register audioEvent listener before enabling control to avoid missing first frame
    try {
      this._unsubscribeEvent = bridge.onEvenHubEvent((event) => {
        if (!this._isActive) return;
        const pcm = event?.audioEvent?.audioPcm;
        if (pcm && pcm.byteLength > 0) {
          this.dispatchPcm(pcm);
        }
      });
    } catch (err) {
      const safeErr = createSafeError(err, this._sensitiveKeys);
      this.surfaceError(safeErr, '오디오 스트림 등록 실패');
      this.cleanup();
      return false;
    }

    // Call bridge.audioControl(true)
    try {
      const success = await bridge.audioControl(true);
      if (!success) {
        const err = new Error('bridge.audioControl(true) returned false (permission denied).');
        this.surfaceError(err, '마이크 권한 필요');
        this.cleanup();
        return false;
      }
    } catch (err) {
      const safeErr = createSafeError(err, this._sensitiveKeys);
      this.surfaceError(safeErr, '마이크 권한 필요');
      this.cleanup();
      return false;
    }

    this._isActive = true;
    return true;
  }

  /**
   * Dispatches PCM frame to registered subscribers.
   */
  private dispatchPcm(pcm: Uint8Array): void {
    for (const listener of this._pcmListeners) {
      try {
        listener(pcm);
      } catch {
        // Listener errors must not crash the audio pump
      }
    }
  }

  /**
   * Stops G2 microphone audio capture and cleans up all bridge listeners.
   */
  public async stop(): Promise<void> {
    this._isActive = false;
    const bridge = this._bridge;
    this.cleanup();

    if (bridge) {
      try {
        await bridge.audioControl(false);
      } catch {
        // Best effort shutdown
      }
    }
  }

  private cleanup(): void {
    if (this._unsubscribeEvent) {
      try {
        this._unsubscribeEvent();
      } catch {
        // Ignore unsubscribe errors
      }
      this._unsubscribeEvent = null;
    }
  }

  private surfaceError(error: Error, guideMessage: string): void {
    this._lastGuideMessage = guideMessage;
    for (const listener of this._errorListeners) {
      try {
        listener(error, guideMessage);
      } catch {
        // Listener error ignored
      }
    }
  }

  public onPcmChunk(callback: PcmChunkCallback): () => void {
    this._pcmListeners.add(callback);
    return () => {
      this._pcmListeners.delete(callback);
    };
  }

  public onError(callback: AudioErrorCallback): () => void {
    this._errorListeners.add(callback);
    return () => {
      this._errorListeners.delete(callback);
    };
  }

  public destroy(): void {
    void this.stop();
    this._pcmListeners.clear();
    this._errorListeners.clear();
    this._bridge = null;
  }
}
