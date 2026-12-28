import type { DisplayViewModel } from '../types/display.ts';

/**
 * Even G2 physical display geometry (per eye): 576 x 288 monochrome green OLED.
 * The SDK reference bounds for a text container are x 0-576, y 0-288,
 * width 0-576, height 0-288, borderWidth 0-5, borderColor 0-15, paddingLength 0-32.
 */
export const G2_GLASSES_CONTAINER_ID = 1;
export const G2_GLASSES_CONTAINER_NAME = 'javis-main';
export const G2_GLASSES_WIDTH = 576;
export const G2_GLASSES_HEIGHT = 288;
export const G2_GLASSES_TEXT_BRIGHTNESS = 4;
export const G2_GLASSES_MAX_LINES = 4;
/** createStartUpPageContainer content limit (SDK docs). */
export const G2_GLASSES_MAX_STARTUP_CHARS = 1000;
/** textContainerUpgrade content limit (SDK docs). */
export const G2_GLASSES_MAX_UPGRADE_CHARS = 2000;
/** Minimum gap between BLE textContainerUpgrade frames. */
export const G2_GLASSES_DEFAULT_MIN_INTERVAL_MS = 120;
/** How long the runtime waits for waitForEvenAppBridge before treating the bridge as absent. */
export const G2_GLASSES_DEFAULT_BRIDGE_WAIT_MS = 1500;

/** Plain-object shape matching SDK TextContainerProperty (SDK 0.0.16 fields). */
export interface G2TextContainerPayload {
  xPosition: number;
  yPosition: number;
  width: number;
  height: number;
  borderWidth: number;
  borderColor: number;
  paddingLength: number;
  containerID: number;
  containerName: string;
  isEventCapture: number;
  content: string;
  textColor?: number;
}

/** Plain-object shape matching SDK CreateStartUpPageContainer. */
export interface G2StartUpPagePayload {
  containerTotalNum: number;
  textObject: G2TextContainerPayload[];
}

/** Plain-object shape matching SDK TextContainerUpgrade (full-content replace). */
export interface G2TextUpgradePayload {
  containerID: number;
  containerName: string;
  content: string;
  textColor?: number;
}

/**
 * Minimal structural subset of @evenrealities/even_hub_sdk EvenAppBridge used
 * for glasses rendering. Keeps unit tests free of the Even App WebView host.
 */
export interface EvenAppGlassesBridgeLike {
  createStartUpPageContainer(container: unknown): Promise<unknown>;
  textContainerUpgrade(container: unknown): Promise<unknown>;
}

export interface G2GlassesDisplayOptions {
  /** Injected bridge for tests or a custom runtime. */
  bridge?: EvenAppGlassesBridgeLike | null;
  /** Custom bridge resolver (takes precedence over the runtime SDK lookup). */
  bridgeResolver?: () => Promise<EvenAppGlassesBridgeLike | null>;
  /** Minimum interval between consecutive textContainerUpgrade calls (default 120ms). */
  minUpdateIntervalMs?: number;
  /** Injectable clock/timers for deterministic throttle tests. */
  nowFn?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** waitForEvenAppBridge timeout used by the runtime SDK resolver. */
  bridgeWaitTimeoutMs?: number;
}

const SDK_STARTUP_SUCCESS = 0;

/**
 * Joins a rendered view model (or plain lines) into the exact 4-line text
 * frame shown on the G2 lens. Every frame is padded to 4 lines so a shorter
 * page always overwrites leftovers from a longer one, and capped to the
 * textContainerUpgrade limit.
 */
export function formatGlassesFrame(frame: DisplayViewModel | string | readonly string[]): string {
  let rawLines: string[];

  if (typeof frame === 'string') {
    rawLines = frame.split(/\r?\n/);
  } else if (Array.isArray(frame)) {
    rawLines = frame.map((line) => (typeof line === 'string' ? line : ''));
  } else if (frame && typeof frame === 'object' && 'totalLines' in frame) {
    const model = frame as DisplayViewModel;
    rawLines = model.totalLines.map((line) => (line && typeof line.text === 'string' ? line.text : ''));
  } else {
    rawLines = [];
  }

  const lines: string[] = rawLines
    .slice(0, G2_GLASSES_MAX_LINES)
    .map((line) => line.replace(/[\r\n]+/g, ' ').replace(/\s+$/g, ''));

  while (lines.length < G2_GLASSES_MAX_LINES) {
    lines.push('');
  }

  const joined = lines.join('\n');
  return joined.length > G2_GLASSES_MAX_UPGRADE_CHARS
    ? joined.slice(0, G2_GLASSES_MAX_UPGRADE_CHARS)
    : joined;
}

/**
 * Builds the 576x288 single text-container startup page for the G2 lens.
 * Follows the official Even Hub starter layout (full-screen text container,
 * borderWidth 0, borderColor 5, paddingLength 4, isEventCapture 1).
 */
export function buildG2StartUpPage(
  initialFrame: DisplayViewModel | string | readonly string[] = ''
): G2StartUpPagePayload {
  const content = formatGlassesFrame(initialFrame).slice(0, G2_GLASSES_MAX_STARTUP_CHARS);
  return {
    containerTotalNum: 1,
    textObject: [
      {
        xPosition: 0,
        yPosition: 0,
        width: G2_GLASSES_WIDTH,
        height: G2_GLASSES_HEIGHT,
        borderWidth: 0,
        borderColor: 5,
        paddingLength: 4,
        containerID: G2_GLASSES_CONTAINER_ID,
        containerName: G2_GLASSES_CONTAINER_NAME,
        isEventCapture: 1,
        content,
        textColor: G2_GLASSES_TEXT_BRIGHTNESS,
      },
    ],
  };
}

/** Full-content in-place text update payload (contentOffset/contentLength omitted = full replace). */
export function buildG2TextUpgrade(content: string): G2TextUpgradePayload {
  const trimmed =
    content.length > G2_GLASSES_MAX_UPGRADE_CHARS
      ? content.slice(0, G2_GLASSES_MAX_UPGRADE_CHARS)
      : content;
  return {
    containerID: G2_GLASSES_CONTAINER_ID,
    containerName: G2_GLASSES_CONTAINER_NAME,
    content: trimmed,
  };
}

function isStartUpSuccess(result: unknown): boolean {
  if (result === SDK_STARTUP_SUCCESS) return true;
  if (result === true) return true;
  if (result && typeof result === 'object' && 'errCode' in result) {
    return (result as { errCode?: unknown }).errCode === SDK_STARTUP_SUCCESS;
  }
  return false;
}

/**
 * Renders the JAVIS display state onto the physical Even G2 glasses lens.
 *
 * - Owns the one-shot `createStartUpPageContainer` (576x288 text container).
 * - Pushes every changed frame through `textContainerUpgrade` (full replace).
 * - Dedupes identical frames and throttles rapid updates so the BLE bridge is
 *   not flooded (e.g. while STT interim transcripts stream in).
 * - Gracefully no-ops in a plain browser / Node where the Even App WebView
 *   bridge is unavailable.
 */
export class G2GlassesDisplay {
  private _bridge: EvenAppGlassesBridgeLike | null;
  private readonly _bridgeResolver?: () => Promise<EvenAppGlassesBridgeLike | null>;
  private _resolvePromise: Promise<EvenAppGlassesBridgeLike | null> | null = null;
  private _sdkModulePromise: Promise<typeof import('@evenrealities/even_hub_sdk') | null> | null =
    null;

  private _startupPromise: Promise<boolean> | null = null;
  private _startupAttempted = false;
  private _startupDone = false;
  private _startupFailed = false;
  private _disposed = false;

  private _lastQueuedContent: string | null = null;
  private _pendingContent: string | null = null;
  private _lastSentContent: string | null = null;

  private _flushTimer: unknown = null;
  private _lastFlushAt = Number.NEGATIVE_INFINITY;
  private _flushing = false;

  private readonly _minIntervalMs: number;
  private readonly _nowFn: () => number;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;
  private readonly _bridgeWaitTimeoutMs: number;

  constructor(options: G2GlassesDisplayOptions = {}) {
    this._bridge = options.bridge ?? null;
    this._bridgeResolver = options.bridgeResolver;
    this._minIntervalMs = Math.max(0, options.minUpdateIntervalMs ?? G2_GLASSES_DEFAULT_MIN_INTERVAL_MS);
    this._nowFn = options.nowFn ?? (() => Date.now());
    this._setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this._clearTimeoutFn =
      options.clearTimeoutFn ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this._bridgeWaitTimeoutMs = options.bridgeWaitTimeoutMs ?? G2_GLASSES_DEFAULT_BRIDGE_WAIT_MS;
  }

  public get isReady(): boolean {
    return this._bridge !== null && this._startupDone;
  }

  public get startupCreated(): boolean {
    return this._startupDone;
  }

  public get lastSentContent(): string | null {
    return this._lastSentContent;
  }

  public get pendingContent(): string | null {
    return this._pendingContent;
  }

  /**
   * Creates the startup page container once (idempotent; concurrent callers
   * share the same in-flight promise). Safe to call from both the render loop
   * and the mic bridge before audioControl(true).
   */
  public async ensureStartupPage(
    frame?: DisplayViewModel | string | readonly string[]
  ): Promise<boolean> {
    if (this._disposed) return false;
    if (this._startupDone) return true;
    if (this._startupPromise) return this._startupPromise;
    if (this._startupFailed) return false;

    if (frame !== undefined) {
      const content = formatGlassesFrame(frame);
      this._pendingContent = content;
      this._lastQueuedContent = content;
    }

    this._startupAttempted = true;
    this._startupPromise = this._createStartUpPage()
      .catch(() => false)
      .finally(() => {
        this._startupPromise = null;
      });
    return this._startupPromise;
  }

  /**
   * Queues a rendered display update for the glasses lens. No-ops when the
   * bridge is unavailable or the formatted frame matches the pending/sent one.
   */
  public update(frame: DisplayViewModel | string | readonly string[]): void {
    if (this._disposed) return;

    const content = formatGlassesFrame(frame);
    if (content === this._lastQueuedContent) {
      return;
    }

    this._lastQueuedContent = content;
    this._pendingContent = content;

    if (this._startupDone) {
      this._scheduleFlush();
      return;
    }

    // Only attempt bridge resolution once from the render loop; the mic bridge
    // calls ensureStartupPage() again when a live session actually starts.
    if (this._startupAttempted || this._startupFailed) {
      return;
    }

    void this.ensureStartupPage();
  }

  public dispose(): void {
    this._disposed = true;
    if (this._flushTimer !== null) {
      try {
        this._clearTimeoutFn(this._flushTimer);
      } catch {
        // Ignore timer clear failures
      }
      this._flushTimer = null;
    }
    this._pendingContent = null;
    this._startupPromise = null;
  }

  private async _createStartUpPage(): Promise<boolean> {
    const bridge = await this._resolveBridge();
    if (!bridge || this._disposed) return false;

    const content = this._pendingContent ?? this._lastQueuedContent ?? '';
    const payload = await this._buildStartUpPayload(content);

    let result: unknown;
    try {
      result = await bridge.createStartUpPageContainer(payload);
    } catch {
      // Transient failure (e.g. host bridge not ready yet); allow a later retry.
      return false;
    }

    if (this._disposed) return false;

    if (!isStartUpSuccess(result)) {
      // createStartUpPageContainer is one-shot; never hammer it after a hard rejection.
      this._startupFailed = true;
      return false;
    }

    this._startupDone = true;
    this._lastSentContent = content;
    this._lastFlushAt = this._nowFn();

    if (this._pendingContent !== null && this._pendingContent !== content) {
      this._lastQueuedContent = this._pendingContent;
      this._scheduleFlush();
    } else {
      this._pendingContent = null;
      this._lastQueuedContent = content;
    }

    return true;
  }

  private _scheduleFlush(): void {
    if (this._disposed || !this._startupDone || this._flushing) return;
    if (this._pendingContent === null || this._pendingContent === this._lastSentContent) return;
    if (this._flushTimer !== null) return;

    const elapsed = this._nowFn() - this._lastFlushAt;
    const waitMs = this._minIntervalMs - elapsed;

    if (waitMs <= 0) {
      void this._flushPending();
      return;
    }

    this._flushTimer = this._setTimeoutFn(() => {
      this._flushTimer = null;
      void this._flushPending();
    }, waitMs);
  }

  private async _flushPending(): Promise<void> {
    if (this._disposed || this._flushing || !this._startupDone) return;
    if (this._pendingContent === null) return;

    const content = this._pendingContent;
    this._pendingContent = null;

    if (content === this._lastSentContent) return;

    const bridge = this._bridge;
    if (!bridge) return;

    this._flushing = true;
    this._lastFlushAt = this._nowFn();

    try {
      const payload = await this._buildUpgradePayload(content);
      const ok = await bridge.textContainerUpgrade(payload);
      if (ok === true) {
        this._lastSentContent = content;
      } else if (this._lastQueuedContent === content) {
        // Failed send: allow the next render of the same frame to retry.
        this._lastQueuedContent = this._lastSentContent;
      }
    } catch {
      if (this._lastQueuedContent === content) {
        this._lastQueuedContent = this._lastSentContent;
      }
    } finally {
      this._flushing = false;
      if (this._pendingContent !== null && this._pendingContent !== this._lastSentContent) {
        this._scheduleFlush();
      }
    }
  }

  private _resolveBridge(): Promise<EvenAppGlassesBridgeLike | null> {
    if (this._bridge) return Promise.resolve(this._bridge);
    if (this._resolvePromise) return this._resolvePromise;

    this._resolvePromise = this._resolveBridgeInternal().then((bridge) => {
      if (this._disposed) return null;
      if (bridge) {
        this._bridge = bridge;
      } else {
        // Allow a later explicit ensureStartupPage() (e.g. when the session starts).
        this._resolvePromise = null;
      }
      return bridge;
    });
    return this._resolvePromise;
  }

  private async _resolveBridgeInternal(): Promise<EvenAppGlassesBridgeLike | null> {
    if (this._bridgeResolver) {
      try {
        return (await this._bridgeResolver()) ?? null;
      } catch {
        return null;
      }
    }

    // Node/unit-test and non-DOM runtimes have no Even App WebView host.
    if (typeof window === 'undefined') {
      return null;
    }

    try {
      const sdk = await import('@evenrealities/even_hub_sdk');
      if (!sdk) return null;

      if (typeof sdk.waitForEvenAppBridge === 'function') {
        const bridge = await Promise.race<EvenAppGlassesBridgeLike | null>([
          sdk
            .waitForEvenAppBridge()
            .then((b) => (b as unknown as EvenAppGlassesBridgeLike) ?? null),
          new Promise<null>((resolve) => {
            setTimeout(() => resolve(null), this._bridgeWaitTimeoutMs);
          }),
        ]);
        if (bridge) return bridge;
      }

      if (typeof sdk.EvenAppBridge?.getInstance === 'function') {
        const instance = sdk.EvenAppBridge.getInstance() as unknown as
          | (EvenAppGlassesBridgeLike & { ready?: boolean })
          | null;
        if (instance && instance.ready === true) {
          return instance;
        }
      }
    } catch {
      // SDK not available in this environment (e.g. plain browser)
    }

    return null;
  }

  private _loadSdk(): Promise<typeof import('@evenrealities/even_hub_sdk') | null> {
    if (!this._sdkModulePromise) {
      this._sdkModulePromise = import('@evenrealities/even_hub_sdk').catch(() => null);
    }
    return this._sdkModulePromise;
  }

  private async _buildStartUpPayload(content: string): Promise<unknown> {
    const page = buildG2StartUpPage(content);
    const sdk = await this._loadSdk();
    if (
      sdk &&
      typeof sdk.CreateStartUpPageContainer === 'function' &&
      typeof sdk.TextContainerProperty === 'function'
    ) {
      const [container] = page.textObject;
      return new sdk.CreateStartUpPageContainer({
        containerTotalNum: page.containerTotalNum,
        textObject: [new sdk.TextContainerProperty(container)],
      });
    }
    return page;
  }

  private async _buildUpgradePayload(content: string): Promise<unknown> {
    const upgrade = buildG2TextUpgrade(content);
    const sdk = await this._loadSdk();
    if (sdk && typeof sdk.TextContainerUpgrade === 'function') {
      return new sdk.TextContainerUpgrade(upgrade);
    }
    return upgrade;
  }
}
