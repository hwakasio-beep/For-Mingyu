import type { DisplayLine, DisplayViewModel } from '../types/display.ts';

/**
 * Even G2 physical display geometry (per eye): 576 x 288 monochrome green OLED.
 * The SDK reference bounds for a text container are x 0-576, y 0-288,
 * width 0-576, height 0-288, borderWidth 0-5, borderColor 0-15, paddingLength 0-32.
 *
 * v0.1.4 hardware rendering (adopted from the proven `Prompt Translate v1.0.3`
 * container configuration):
 *
 * - PRESENTATION (`layout: 'full'`): ONE full-screen 576×288 text container
 *   (`javis-main`, padding 4, textColor 4). It receives the complete 4-sentence
 *   page INTACT (never sliced to 4 lines, never truncated or ellipsized); the
 *   glasses firmware wraps the text natively inside the container (the same way
 *   v1.0.3 sends long sentences without pre-wrapping).
 * - CONVERSATION / Q&A (`layout: 'split'`): TWO vertically stacked containers
 *   exactly like v1.0.3 `glasses.ts`:
 *     - upper: ID 1, name `upper`,   y=0,  576×120, borderWidth 0, padding 6, textColor 4, isEventCapture 1
 *     - lower: ID 2, name `lower`,   y=120, 576×168, borderWidth 1, borderColor 8,
 *              borderRadius 4, padding 6, textColor 3, isEventCapture 0
 *   The physical separation makes it impossible for the Korean translation
 *   (bottom) to flip above the original (top) on real hardware.
 *
 * Update protocol (v1.0.3 `GlassesDisplay` pattern):
 * - `createStartUpPageContainer` once for the initial layout,
 * - `rebuildPageContainer` when the layout changes (full ↔ split),
 * - otherwise `textContainerUpgrade` per changed container WITH `textColor`
 *   (lower/translation first, then upper/original), serialized so only one
 *   flush runs at a time and every update that arrives mid-flush is written next,
 * - a 15 ms coalescing window merges synchronous bursts.
 */
export const G2_GLASSES_CONTAINER_ID = 1;
export const G2_GLASSES_CONTAINER_NAME = 'javis-main';
export const G2_GLASSES_UPPER_CONTAINER_ID = 1;
export const G2_GLASSES_UPPER_CONTAINER_NAME = 'upper';
export const G2_GLASSES_LOWER_CONTAINER_ID = 2;
export const G2_GLASSES_LOWER_CONTAINER_NAME = 'lower';
export const G2_GLASSES_WIDTH = 576;
export const G2_GLASSES_HEIGHT = 288;
/** Upper / full-screen container text brightness (v1.0.3: 4). */
export const G2_GLASSES_TEXT_BRIGHTNESS = 4;
/** Lower (translation/answer) container text brightness (v1.0.3: 3). */
export const G2_GLASSES_LOWER_TEXT_BRIGHTNESS = 3;
/** v1.0.3 conversation split: upper (original) 576×120, lower (translation) 576×168. */
export const G2_GLASSES_SPLIT_UPPER_HEIGHT = 120;
export const G2_GLASSES_SPLIT_LOWER_HEIGHT = 168;
/** createStartUpPageContainer content limit (SDK docs). */
export const G2_GLASSES_MAX_STARTUP_CHARS = 1000;
/** textContainerUpgrade content limit (SDK docs). */
export const G2_GLASSES_MAX_UPGRADE_CHARS = 2000;
/** v1.0.3 per-container safety caps for the split layout (upper / lower). */
export const G2_GLASSES_SPLIT_UPPER_MAX_CHARS = 850;
export const G2_GLASSES_SPLIT_LOWER_MAX_CHARS = 650;
/** v1.0.3 coalescing window before a serialized flush (ms). */
export const G2_GLASSES_DEFAULT_MIN_INTERVAL_MS = 15;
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
  borderRadius?: number;
  paddingLength: number;
  containerID: number;
  containerName: string;
  isEventCapture: number;
  content: string;
  textColor?: number;
}

/** Plain-object shape matching SDK CreateStartUpPageContainer / RebuildPageContainer. */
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

/** `full` = single 576×288 container; `split` = upper 576×120 + lower 576×168. */
export type G2GlassesLayout = 'full' | 'split';

/**
 * Hardware frame for the Even G2 lens.
 * - `full`: `upper` is the whole full-screen container content (`lower` unused).
 * - `split`: `upper` is the top container (original / question), `lower` is the
 *   bottom container (Korean translation + suggestions / answer).
 */
export interface G2GlassesFrame {
  layout: G2GlassesLayout;
  upper: string;
  lower: string;
}

/** Anything the companion view can hand to the glasses display. */
export type G2GlassesFrameInput = DisplayViewModel | string | readonly string[] | G2GlassesFrame;

/**
 * Minimal structural subset of @evenrealities/even_hub_sdk EvenAppBridge used
 * for glasses rendering. Keeps unit tests free of the Even App WebView host.
 */
export interface EvenAppGlassesBridgeLike {
  createStartUpPageContainer(container: unknown): Promise<unknown>;
  textContainerUpgrade(container: unknown): Promise<unknown>;
  /** v1.0.3 pattern: rebuild the page when the container layout changes. */
  rebuildPageContainer?(container: unknown): Promise<unknown>;
}

export interface G2GlassesDisplayOptions {
  /** Injected bridge for tests or a custom runtime. */
  bridge?: EvenAppGlassesBridgeLike | null;
  /** Custom bridge resolver (takes precedence over the runtime SDK lookup). */
  bridgeResolver?: () => Promise<EvenAppGlassesBridgeLike | null>;
  /** Coalescing window before a serialized flush (default 15ms, v1.0.3). */
  minUpdateIntervalMs?: number;
  /** Injectable timers for deterministic tests. */
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (timer: unknown) => void;
  /** waitForEvenAppBridge timeout used by the runtime SDK resolver. */
  bridgeWaitTimeoutMs?: number;
}

const SDK_STARTUP_SUCCESS = 0;
const EMPTY_FRAME: G2GlassesFrame = { layout: 'full', upper: '', lower: '' };

function isGlassesFrame(value: unknown): value is G2GlassesFrame {
  return (
    !!value &&
    typeof value === 'object' &&
    'layout' in value &&
    'upper' in value &&
    'lower' in value
  );
}

/**
 * Normalizes whitespace inside one container's content: CRLF -> LF, trims
 * trailing spaces per line, removes leading/trailing empty lines. Newlines are
 * preserved because they are deliberate line breaks (e.g. suggestion rows).
 */
function sanitizeText(text: string): string {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

function clampText(text: string, maxChars: number): string {
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/** Joins pre-wrapped display lines back into running text (native G2 wrapping). */
function joinWrappedLines(lines: readonly DisplayLine[] | undefined): string {
  if (!lines || lines.length === 0) return '';
  return lines
    .map((line) => (line && typeof line.text === 'string' ? line.text.trim() : ''))
    .filter(Boolean)
    .join(' ');
}

function clampFrame(frame: G2GlassesFrame): G2GlassesFrame {
  if (frame.layout === 'split') {
    return {
      layout: 'split',
      upper: clampText(sanitizeText(frame.upper), G2_GLASSES_SPLIT_UPPER_MAX_CHARS),
      lower: clampText(sanitizeText(frame.lower), G2_GLASSES_SPLIT_LOWER_MAX_CHARS),
    };
  }
  return {
    layout: 'full',
    upper: clampText(sanitizeText(frame.upper), G2_GLASSES_MAX_UPGRADE_CHARS),
    lower: '',
  };
}

/**
 * Builds the hardware frame for a rendered view model (v0.1.4).
 *
 * - Presentation normal: `full` — the page's 1–4 COMPLETE sentences, joined
 *   with a space so the G2 firmware wraps them natively; nothing is sliced,
 *   line-clamped or ellipsized.
 * - Presentation Q&A: `split` — `Q. …` in the top container, `A. …` in the
 *   bottom container (physically fixed top/bottom, v1.0.3 layout).
 * - Conversation: `split` — spoken original in the top container, Korean
 *   translation (+ suggested replies) in the bottom container.
 */
export function buildGlassesFrame(viewModel: DisplayViewModel): G2GlassesFrame {
  if (viewModel.type === 'presentation-normal') {
    const sentences = viewModel.currentLines
      .map((line) => (line && typeof line.text === 'string' ? line.text.trim() : ''))
      .filter(Boolean);
    return clampFrame({ layout: 'full', upper: sentences.join(' '), lower: '' });
  }

  if (viewModel.type === 'presentation-qa') {
    const rawQuestion = viewModel.questionFullText;
    const rawAnswer = viewModel.answerFullText;
    const upperQuestion =
      typeof rawQuestion === 'string'
        ? rawQuestion.trim()
          ? `Q. ${rawQuestion.trim()}`
          : ''
        : joinWrappedLines(viewModel.questionLines);
    const lowerAnswer =
      typeof rawAnswer === 'string'
        ? rawAnswer.trim()
          ? `A. ${rawAnswer.trim()}`
          : ''
        : joinWrappedLines(viewModel.answerLines);
    return clampFrame({ layout: 'split', upper: upperQuestion, lower: lowerAnswer });
  }

  // Conversation
  const originalRaw = viewModel.originalFullText;
  const translationRaw = viewModel.translationFullText;
  const upper =
    typeof originalRaw === 'string'
      ? originalRaw.trim()
      : joinWrappedLines(viewModel.originalLines);
  const translation =
    typeof translationRaw === 'string'
      ? translationRaw.trim()
      : joinWrappedLines(viewModel.translationLines);

  const answers = (viewModel.answerSlots ?? [])
    .map((slot) => (slot && typeof slot.text === 'string' ? slot.text.trim() : ''))
    .filter(Boolean);

  const lowerParts: string[] = [];
  if (translation) lowerParts.push(translation);
  answers.forEach((answer, idx) => {
    lowerParts.push(`${idx === 0 ? '▶' : '▷'} ${answer}`);
  });

  return clampFrame({ layout: 'split', upper, lower: lowerParts.join('\n') });
}

/** Converts any supported input into a clamped glasses frame. */
export function normalizeGlassesFrame(input: G2GlassesFrameInput): G2GlassesFrame {
  if (isGlassesFrame(input)) return clampFrame(input);
  if (typeof input === 'string') return clampFrame({ layout: 'full', upper: input, lower: '' });
  if (Array.isArray(input)) {
    return clampFrame({ layout: 'full', upper: input.map((line) => String(line ?? '')).join('\n'), lower: '' });
  }
  return buildGlassesFrame(input as DisplayViewModel);
}

function frameKey(frame: G2GlassesFrame): string {
  return frame.layout === 'full'
    ? `full\u0000${frame.upper}`
    : `split\u0000${frame.upper}\u0000${frame.lower}`;
}

/**
 * Flattens a rendered view model (or plain lines) into its logical display
 * text. v0.1.4: NEVER slices to 4 lines — every rendered line (for example all
 * 4 complete sentences of a presentation page) is kept. Only the SDK's 2000-char
 * textContainerUpgrade ceiling is applied.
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

  const cleaned = rawLines.map((line) => line.replace(/\r?\n+/g, ' ').replace(/\s+$/g, ''));
  const joined = cleaned.join('\n');
  return joined.length > G2_GLASSES_MAX_UPGRADE_CHARS
    ? joined.slice(0, G2_GLASSES_MAX_UPGRADE_CHARS)
    : joined;
}

function fullContainer(content: string): G2TextContainerPayload {
  return {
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
  };
}

function upperContainer(content: string): G2TextContainerPayload {
  return {
    xPosition: 0,
    yPosition: 0,
    width: G2_GLASSES_WIDTH,
    height: G2_GLASSES_SPLIT_UPPER_HEIGHT,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 6,
    containerID: G2_GLASSES_UPPER_CONTAINER_ID,
    containerName: G2_GLASSES_UPPER_CONTAINER_NAME,
    isEventCapture: 1,
    content,
    textColor: G2_GLASSES_TEXT_BRIGHTNESS,
  };
}

function lowerContainer(content: string): G2TextContainerPayload {
  return {
    xPosition: 0,
    yPosition: G2_GLASSES_SPLIT_UPPER_HEIGHT,
    width: G2_GLASSES_WIDTH,
    height: G2_GLASSES_SPLIT_LOWER_HEIGHT,
    borderWidth: 1,
    borderColor: 8,
    borderRadius: 4,
    paddingLength: 6,
    containerID: G2_GLASSES_LOWER_CONTAINER_ID,
    containerName: G2_GLASSES_LOWER_CONTAINER_NAME,
    isEventCapture: 0,
    content,
    textColor: G2_GLASSES_LOWER_TEXT_BRIGHTNESS,
  };
}

function buildContainers(frame: G2GlassesFrame, startupCapped: boolean): G2TextContainerPayload[] {
  const cap = (text: string): string =>
    startupCapped ? clampText(text, G2_GLASSES_MAX_STARTUP_CHARS) : text;
  if (frame.layout === 'split') {
    return [upperContainer(cap(frame.upper)), lowerContainer(cap(frame.lower))];
  }
  return [fullContainer(cap(frame.upper))];
}

/**
 * Builds the startup page for the G2 lens.
 * - `full` layout: single 576×288 text container (presentation page, 4 sentences intact).
 * - `split` layout: v1.0.3 two-container stack (upper 576×120 + lower 576×168).
 * Startup content is capped to the SDK's 1000-char create limit per container;
 * anything beyond that is delivered immediately afterwards by textContainerUpgrade.
 */
export function buildG2StartUpPage(frame: G2GlassesFrameInput = ''): G2StartUpPagePayload {
  const normalized = normalizeGlassesFrame(frame);
  const textObject = buildContainers(normalized, true);
  return { containerTotalNum: textObject.length, textObject };
}

/** Builds the RebuildPageContainer payload used when the layout changes (full ↔ split). */
export function buildG2RebuildPage(frame: G2GlassesFrameInput): G2StartUpPagePayload {
  const normalized = normalizeGlassesFrame(frame);
  const textObject = buildContainers(normalized, false);
  return { containerTotalNum: textObject.length, textObject };
}

/** Full-content in-place text update payload (contentOffset/contentLength omitted = full replace). */
export function buildG2TextUpgrade(
  content: string,
  container: { id: number; name: string; textColor: number } = {
    id: G2_GLASSES_CONTAINER_ID,
    name: G2_GLASSES_CONTAINER_NAME,
    textColor: G2_GLASSES_TEXT_BRIGHTNESS,
  }
): G2TextUpgradePayload {
  const clamped =
    content.length > G2_GLASSES_MAX_UPGRADE_CHARS
      ? content.slice(0, G2_GLASSES_MAX_UPGRADE_CHARS)
      : content;
  return {
    containerID: container.id,
    containerName: container.name,
    content: clamped,
    textColor: container.textColor,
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

function isRebuildSuccess(result: unknown): boolean {
  if (result === true || result === SDK_STARTUP_SUCCESS) return true;
  if (result && typeof result === 'object' && 'errCode' in result) {
    return (result as { errCode?: unknown }).errCode === SDK_STARTUP_SUCCESS;
  }
  return false;
}

function isUpgradeSuccess(result: unknown): boolean {
  if (result === true) return true;
  if (result && typeof result === 'object' && 'errCode' in result) {
    return (result as { errCode?: unknown }).errCode === SDK_STARTUP_SUCCESS;
  }
  return false;
}

/**
 * Renders the JAVIS display state onto the physical Even G2 glasses lens using
 * the proven v1.0.3 container layout & flush protocol.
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

  /** What is currently on the glasses (layout + both container contents). */
  private _screen: G2GlassesFrame | null = null;
  /** Latest desired frame. */
  private _pending: G2GlassesFrame | null = null;
  /** Last frame key queued by update()/ensureStartupPage() (dedupe). */
  private _lastQueuedKey: string | null = null;

  private _timer: unknown = null;
  private _flushing = false;

  private readonly _coalesceMs: number;
  private readonly _setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly _clearTimeoutFn: (timer: unknown) => void;
  private readonly _bridgeWaitTimeoutMs: number;

  constructor(options: G2GlassesDisplayOptions = {}) {
    this._bridge = options.bridge ?? null;
    this._bridgeResolver = options.bridgeResolver;
    this._coalesceMs = Math.max(0, options.minUpdateIntervalMs ?? G2_GLASSES_DEFAULT_MIN_INTERVAL_MS);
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

  /** Last content confirmed on the primary (full-screen or upper) container. */
  public get lastSentContent(): string | null {
    return this._screen ? this._screen.upper : null;
  }

  /** Pending primary content waiting for a flush (null when nothing is queued). */
  public get pendingContent(): string | null {
    return this._pending ? this._pending.upper : null;
  }

  /** Last content confirmed on the lower container (split layout only). */
  public get lastSentLowerContent(): string | null {
    return this._screen && this._screen.layout === 'split' ? this._screen.lower : null;
  }

  /** Pending lower container content waiting for a flush. */
  public get pendingLowerContent(): string | null {
    return this._pending && this._pending.layout === 'split' ? this._pending.lower : null;
  }

  /** Layout currently on the glasses ('full' | 'split' | null before startup). */
  public get screenLayout(): G2GlassesLayout | null {
    return this._screen ? this._screen.layout : null;
  }

  /**
   * Creates the startup page container once (idempotent; concurrent callers
   * share the same in-flight promise). Safe to call from both the render loop
   * and the mic bridge before audioControl(true).
   */
  public async ensureStartupPage(frame?: G2GlassesFrameInput): Promise<boolean> {
    if (this._disposed) return false;
    if (this._startupDone) return true;
    if (this._startupPromise) return this._startupPromise;
    if (this._startupFailed) return false;

    if (frame !== undefined) {
      const next = normalizeGlassesFrame(frame);
      this._pending = next;
      this._lastQueuedKey = frameKey(next);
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
   * bridge is unavailable or when the frame matches the queued/pending one.
   */
  public update(frame: G2GlassesFrameInput): void {
    if (this._disposed) return;

    const next = normalizeGlassesFrame(frame);
    const key = frameKey(next);
    if (key === this._lastQueuedKey && (this._pending !== null || this._screen !== null)) {
      return;
    }

    this._lastQueuedKey = key;
    this._pending = next;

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
    if (this._timer !== null) {
      try {
        this._clearTimeoutFn(this._timer);
      } catch {
        // Ignore timer clear failures
      }
      this._timer = null;
    }
    this._pending = null;
    this._startupPromise = null;
  }

  private startupCapped(frame: G2GlassesFrame): G2GlassesFrame {
    if (frame.layout === 'split') {
      return {
        layout: 'split',
        upper: clampText(frame.upper, G2_GLASSES_MAX_STARTUP_CHARS),
        lower: clampText(frame.lower, G2_GLASSES_MAX_STARTUP_CHARS),
      };
    }
    return {
      layout: 'full',
      upper: clampText(frame.upper, G2_GLASSES_MAX_STARTUP_CHARS),
      lower: '',
    };
  }

  private async _createStartUpPage(): Promise<boolean> {
    const bridge = await this._resolveBridge();
    if (!bridge || this._disposed) return false;

    const wanted = this._pending ?? EMPTY_FRAME;
    const onScreen = this.startupCapped(wanted);
    const payload = await this._buildStartUpPayload(onScreen);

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
    this._screen = onScreen;

    if (this._pending && frameKey(this._pending) !== frameKey(onScreen)) {
      // Startup content is capped at the SDK's 1000-char create limit; push the
      // complete content (up to 2000 chars) right away with textContainerUpgrade.
      this._scheduleFlush();
    } else {
      this._pending = null;
      if (this._lastQueuedKey === null) {
        this._lastQueuedKey = frameKey(onScreen);
      }
    }

    return true;
  }

  private _scheduleFlush(): void {
    if (this._disposed || !this._startupDone || this._flushing || this._timer !== null) return;
    if (!this._pending) return;
    if (this._screen && frameKey(this._pending) === frameKey(this._screen)) return;

    this._timer = this._setTimeoutFn(() => {
      this._timer = null;
      void this._flush();
    }, this._coalesceMs);
  }

  private async _flush(): Promise<void> {
    if (this._disposed || this._flushing || !this._startupDone) return;
    const bridge = this._bridge;
    if (!bridge) return;

    this._flushing = true;
    try {
      // Loop until the pending text is what is on screen, so updates that
      // arrived mid-flush are written next instead of being dropped or
      // racing a second flush (v1.0.3 pattern).
      while (this._pending) {
        const target = this._pending;
        if (this._screen && frameKey(this._screen) === frameKey(target)) {
          this._pending = null;
          break;
        }

        let ok = false;
        try {
          ok = await this._applyFrame(bridge, target);
        } catch {
          ok = false;
        }

        if (!ok) {
          // Failed send: clear the pending copy and allow the next render of the
          // same frame to retry.
          if (this._pending && frameKey(this._pending) === frameKey(target)) {
            this._pending = null;
          }
          this._lastQueuedKey = this._screen ? frameKey(this._screen) : null;
          break;
        }

        if (this._pending && frameKey(this._pending) === frameKey(target)) {
          this._pending = null;
        }
      }
    } finally {
      this._flushing = false;
    }

    if (this._pending && (!this._screen || frameKey(this._pending) !== frameKey(this._screen))) {
      this._scheduleFlush();
    }
  }

  private async _applyFrame(bridge: EvenAppGlassesBridgeLike, target: G2GlassesFrame): Promise<boolean> {
    const screen = this._screen;

    if (!screen || screen.layout !== target.layout) {
      // Layout changed (full ↔ split): rebuild the page containers.
      if (typeof bridge.rebuildPageContainer === 'function') {
        const payload = await this._buildRebuildPayload(target);
        const result = await bridge.rebuildPageContainer(payload);
        if (!isRebuildSuccess(result)) return false;
        this._screen = { ...target };
        return true;
      }

      // Bridge without rebuild support (older mocks): fall back to writing the
      // primary full-screen container with the combined text.
      const combined =
        target.layout === 'split'
          ? [target.upper, target.lower].filter(Boolean).join('\n')
          : target.upper;
      const ok = await this._upgrade(
        bridge,
        G2_GLASSES_CONTAINER_ID,
        G2_GLASSES_CONTAINER_NAME,
        combined,
        G2_GLASSES_TEXT_BRIGHTNESS
      );
      if (!ok) return false;
      this._screen = { layout: 'full', upper: combined, lower: '' };
      return true;
    }

    // Same layout: per-container textContainerUpgrade.
    // v1.0.3 flush order: lower (translation / answer) first, then upper.
    const working: G2GlassesFrame = { ...screen };

    if (target.layout === 'split') {
      if (target.lower !== working.lower) {
        const ok = await this._upgrade(
          bridge,
          G2_GLASSES_LOWER_CONTAINER_ID,
          G2_GLASSES_LOWER_CONTAINER_NAME,
          target.lower,
          G2_GLASSES_LOWER_TEXT_BRIGHTNESS
        );
        if (!ok) return false;
        working.lower = target.lower;
        this._screen = { ...working };
      }
      if (target.upper !== working.upper) {
        const ok = await this._upgrade(
          bridge,
          G2_GLASSES_UPPER_CONTAINER_ID,
          G2_GLASSES_UPPER_CONTAINER_NAME,
          target.upper,
          G2_GLASSES_TEXT_BRIGHTNESS
        );
        if (!ok) return false;
        working.upper = target.upper;
        this._screen = { ...working };
      }
    } else if (target.upper !== working.upper) {
      const ok = await this._upgrade(
        bridge,
        G2_GLASSES_CONTAINER_ID,
        G2_GLASSES_CONTAINER_NAME,
        target.upper,
        G2_GLASSES_TEXT_BRIGHTNESS
      );
      if (!ok) return false;
      working.upper = target.upper;
      this._screen = { ...working };
    }

    return true;
  }

  private async _upgrade(
    bridge: EvenAppGlassesBridgeLike,
    containerID: number,
    containerName: string,
    content: string,
    textColor: number
  ): Promise<boolean> {
    const payload = await this._buildUpgradePayload(content, containerID, containerName, textColor);
    const result = await bridge.textContainerUpgrade(payload);
    return isUpgradeSuccess(result);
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

  private async _buildStartUpPayload(frame: G2GlassesFrame): Promise<unknown> {
    const page = buildContainers(frame, true);
    const containerTotalNum = page.length;
    const sdk = await this._loadSdk();
    if (
      sdk &&
      typeof sdk.CreateStartUpPageContainer === 'function' &&
      typeof sdk.TextContainerProperty === 'function'
    ) {
      return new sdk.CreateStartUpPageContainer({
        containerTotalNum,
        textObject: page.map((container) => new sdk.TextContainerProperty(container)),
      });
    }
    return { containerTotalNum, textObject: page };
  }

  private async _buildRebuildPayload(frame: G2GlassesFrame): Promise<unknown> {
    const page = buildContainers(frame, false);
    const containerTotalNum = page.length;
    const sdk = await this._loadSdk();
    if (
      sdk &&
      typeof sdk.RebuildPageContainer === 'function' &&
      typeof sdk.TextContainerProperty === 'function'
    ) {
      return new sdk.RebuildPageContainer({
        containerTotalNum,
        textObject: page.map((container) => new sdk.TextContainerProperty(container)),
      });
    }
    return { containerTotalNum, textObject: page };
  }

  private async _buildUpgradePayload(
    content: string,
    containerID: number,
    containerName: string,
    textColor: number
  ): Promise<unknown> {
    const upgrade = buildG2TextUpgrade(content, { id: containerID, name: containerName, textColor });
    const sdk = await this._loadSdk();
    if (sdk && typeof sdk.TextContainerUpgrade === 'function') {
      return new sdk.TextContainerUpgrade(upgrade);
    }
    return upgrade;
  }
}
