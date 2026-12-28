import type {
  RemoteActionCallback,
  RemoteActionPayload,
  RemoteCommand,
  RemoteController,
  RemoteControllerOptions,
  RemoteCursorSignalPayload,
  RemoteEventSource,
  RemoteKeyEvent,
  RemotePointerMoveEvent,
  RemotePressEvent,
  RemoteWheelEvent,
} from '../types/remote.ts';
import {
  DEFAULT_REMOTE_SENSITIVITY_MS,
  type ConnectionStatus,
  type RemoteSensitivityMs,
} from '../types/app-state.ts';
import { paginateScript, wrapText } from '../core/text-wrap.ts';
import { G2_DISPLAY } from '../core/display-constants.ts';
import type { PresentationDisplayState } from '../types/display.ts';

/**
 * Key mappings for Page Pro Max presenter & standard accessories.
 *
 * Verified against the working Prompt Translate v1.0.3 remote handler:
 * - PageDown / ArrowRight / ArrowDown / '1' => next
 * - PageUp / ArrowLeft / ArrowUp / '2' => prev
 * - Space / Enter => next (some ring/remote accessories send them as a click)
 */
const KEY_COMMAND_MAP: Record<string, RemoteCommand> = {
  // Page down / Next slide
  PageDown: 'next',
  ArrowDown: 'next',
  ArrowRight: 'next',
  ' ': 'next',
  Spacebar: 'next',
  Enter: 'next',
  '1': 'next',

  // Page up / Prev slide
  PageUp: 'prev',
  ArrowUp: 'prev',
  ArrowLeft: 'prev',
  '2': 'prev',

  // Stop / Exit presentation
  Escape: 'stop',
};

/**
 * Best-effort volume key mapping:
 * NOTE: In Even Hub plugin WebViews and mobile browsers, the host OS
 * frequently intercepts hardware volume buttons before reaching web content.
 * This hook is provided on a best-effort basis and is not guaranteed across
 * all devices. It is safe and produces 0 errors on unsupported devices.
 */
const VOLUME_KEY_MAP: Record<string, RemoteCommand> = {
  VolumeUp: 'prev',
  AudioVolumeUp: 'prev',
  VolumeDown: 'next',
  AudioVolumeDown: 'next',
};

/** Keys that act as a click. On a focused button they must be left alone so the
 * browser's own button activation is not doubled into a page change. */
const CLICK_KEYS = new Set([' ', 'Spacebar', 'Enter']);

/** Page Pro Max cursor-wheel tuning (same proven defaults as Prompt Translate v1.0.3). */
export const CURSOR_COOLDOWN_MS = 500;
export const CURSOR_IDLE_RESET_MS = 700;
export const CURSOR_SUPPRESS_AFTER_WHEEL_MS = 600;
export const CURSOR_SIGNAL_LOG_MIN_PX = 30;
export const CURSOR_MOVE_DEDUPE_MS = 1000;

/** Mouse/pointer press dedupe window (one physical press = one action). */
export const PRESS_DEDUPE_MS = 800;

type EditableTargetLike = {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

type ScrollableTargetLike = EditableTargetLike & {
  id?: string;
  style?: { overflowY?: string; overflow?: string };
  scrollHeight?: number;
  clientHeight?: number;
  parentElement?: ScrollableTargetLike | null;
};

const EDITABLE_TAG_NAMES = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const INTERACTIVE_TARGET_SELECTOR =
  'button, a, summary, label, input, textarea, select, [role="button"], [contenteditable="true"], [contenteditable=""]';
const SCROLLABLE_TARGET_SELECTOR = '#conversationLogList, [data-scrollable="true"], [role="log"]';

/**
 * True when the event target (or one of its ancestors) is a form field or
 * contentEditable element where the user is typing. Such events must never be
 * hijacked by the remote controller, and are never recorded by the diagnostic
 * indicator (API keys / pasted script stay private).
 */
export function isEditableTarget(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }

  const el = candidate as EditableTargetLike;
  if (typeof el.tagName === 'string' && EDITABLE_TAG_NAMES.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.closest === 'function') {
    try {
      return el.closest(EDITABLE_TARGET_SELECTOR) !== null;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * True when the element is (or sits inside) a scrollable container such as the
 * conversation log. Wheel input there must be allowed to scroll normally.
 */
export function isScrollableTarget(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }

  const el = candidate as ScrollableTargetLike;
  if (typeof el.closest === 'function') {
    try {
      if (el.closest(SCROLLABLE_TARGET_SELECTOR) !== null) {
        return true;
      }
    } catch {
      // Ignore selector failures on mock objects
    }
  }

  let current: ScrollableTargetLike | null = el;
  let depth = 0;
  while (current && depth < 40) {
    if (current.id === 'conversationLogList') {
      return true;
    }
    const overflowY = current.style?.overflowY ?? current.style?.overflow ?? '';
    const scrollableStyle = overflowY === 'auto' || overflowY === 'scroll';
    const canScroll = (current.scrollHeight ?? 0) > (current.clientHeight ?? 0);
    if (scrollableStyle && canScroll) {
      return true;
    }
    current = current.parentElement ?? null;
    depth += 1;
  }
  return false;
}

/** True when the target is an interactive control (button, link, form control). */
export function isInteractiveControlTarget(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const el = candidate as EditableTargetLike;
  if (typeof el.closest === 'function') {
    try {
      return el.closest(INTERACTIVE_TARGET_SELECTOR) !== null;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Checks the event target and optional activeElement fallback. Tests use plain
 * mock objects without a DOM, so the document fallback is guarded.
 */
export function isEditableEvent(event: {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}): boolean {
  if (isEditableTarget(event.target)) {
    return true;
  }
  if (isEditableTarget(event.activeElement)) {
    return true;
  }
  if (typeof document !== 'undefined' && isEditableTarget(document.activeElement)) {
    return true;
  }
  return false;
}

/** True when the event belongs to a scrollable (non-input) container. */
export function isScrollableEvent(event: {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}): boolean {
  if (isScrollableTarget(event.target)) {
    return true;
  }
  if (isScrollableTarget(event.activeElement)) {
    return true;
  }
  if (typeof document !== 'undefined' && isScrollableTarget(document.activeElement)) {
    return true;
  }
  return false;
}

function isEditableOrScrollableEvent(event: {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}): boolean {
  return isEditableEvent(event) || isScrollableEvent(event);
}

function isInteractiveControlEvent(event: {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}): boolean {
  if (isInteractiveControlTarget(event.target)) {
    return true;
  }
  if (isInteractiveControlTarget(event.activeElement)) {
    return true;
  }
  if (typeof document !== 'undefined' && isInteractiveControlTarget(document.activeElement)) {
    return true;
  }
  return false;
}

/**
 * Presentation-mode wheel scroll lock decision.
 * While Presentation Mode is active, wheel input must not scroll the phone page
 * unless focus is inside an editable field or a scrollable container/log.
 */
export function shouldLockWheelScroll(
  event: {
    target?: EventTarget | null;
    activeElement?: EventTarget | null;
  },
  isPresentationMode: boolean
): boolean {
  if (!isPresentationMode) {
    return false;
  }
  return !isEditableOrScrollableEvent(event);
}

/**
 * Cursor-wheel threshold per sensitivity preset.
 * Mirrors Prompt Translate v1.0.3's 35–135 px band (default 85 px).
 */
export function cursorThresholdForSensitivity(ms: RemoteSensitivityMs): number {
  if (ms <= 180) {
    return 60;
  }
  if (ms <= 280) {
    return 85;
  }
  return 120;
}

export class PageProMaxRemoteController implements RemoteController {
  private _sensitivityMs: RemoteSensitivityMs;
  private _isEnabled: boolean;
  private _onAction: RemoteActionCallback;
  private _lastActionTime: number = 0;
  private _attachedWindow: Window | null = null;
  private readonly _nowFn: () => number;
  private readonly _onCursorSignal?: (payload: RemoteCursorSignalPayload) => void;

  // Page Pro Max often acts like an Android mouse: its wheel moves the cursor.
  private _lastPointerMoveAt: number = 0;
  private _lastCursorY: number | null = null;
  private _lastCursorMoveAt: number = 0;
  private _cursorAccumY: number = 0;
  private _cursorCooldownUntil: number = 0;
  private _suppressCursorUntil: number = 0;
  private _lastCursorLogDirection: number = 0;
  private _lastCursorLogAt: number = 0;

  // Mouse press dedupe / single-click vs double-click.
  private _lastPointerDownAt: number = 0;
  private _lastMouseDownAt: number = 0;
  private _lastTouchPointerAt: number = 0;
  private _lastClickAt: number = 0;
  private _pendingClickTimer: ReturnType<typeof setTimeout> | null = null;

  // Bound DOM listener references for clean cleanup
  private _onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private _onWheelBound = (e: WheelEvent) => this.handleWindowWheel(e);
  private _onPointerMoveBound = (e: PointerEvent) =>
    this.handlePointerMove(e, 'pointermove');
  private _onMouseMoveBound = (e: MouseEvent) =>
    this.handlePointerMove(
      {
        clientY: e.clientY,
        movementY: e.movementY,
        pointerType: 'mouse',
        buttons: e.buttons,
        target: e.target,
        preventDefault: () => e.preventDefault(),
      },
      'mousemove'
    );
  private _onPointerDownBound = (e: PointerEvent) => this.handlePress(e, 'pointerdown');
  private _onMouseDownBound = (e: MouseEvent) => this.handlePress(e, 'mousedown');
  private _onClickBound = (e: MouseEvent) => this.handlePress(e, 'click');
  private _onContextMenuBound = (e: MouseEvent) => this.handlePress(e, 'contextmenu');

  constructor(options: RemoteControllerOptions) {
    this._sensitivityMs = options.sensitivityMs ?? DEFAULT_REMOTE_SENSITIVITY_MS;
    this._isEnabled = options.isEnabled ?? true;
    this._onAction = options.onAction;
    this._nowFn = options.nowFn ?? (() => Date.now());
    this._onCursorSignal = options.onCursorSignal;
  }

  public setSensitivity(ms: RemoteSensitivityMs): void {
    this._sensitivityMs = ms;
  }

  public getSensitivity(): RemoteSensitivityMs {
    return this._sensitivityMs;
  }

  public setEnabled(enabled: boolean): void {
    this._isEnabled = enabled;
    if (!enabled) {
      this._cancelPendingClick();
    }
  }

  public isEnabled(): boolean {
    return this._isEnabled;
  }

  /** Window used to tell a single click from a double click (ms). */
  public getDoubleClickWindowMs(): number {
    return this._sensitivityMs + 130;
  }

  /** Current cursor-movement threshold (px) for one Page Pro Max wheel roll. */
  public getCursorThresholdPx(): number {
    return cursorThresholdForSensitivity(this._sensitivityMs);
  }

  /**
   * Dispatches a remote command if:
   * 1. Remote is enabled (Presentation mode only).
   * 2. Debounce cooldown period has elapsed (1 tick = exactly 1 page).
   */
  public triggerCommand(
    command: RemoteCommand,
    source: RemoteEventSource = 'touch'
  ): boolean {
    if (!this._isEnabled) {
      return false;
    }

    const now = this._nowFn();
    const elapsed = now - this._lastActionTime;

    if (elapsed < this._sensitivityMs) {
      return false; // Debounce cooldown active
    }

    this._lastActionTime = now;
    const payload: RemoteActionPayload = {
      command,
      source,
      timestamp: now,
    };

    this._onAction(payload);
    return true;
  }

  /**
   * Fires a command and only blocks the browser's default action when the
   * command actually went through (not ignored by cooldown/disabled state).
   */
  private fireWithPreventDefault(
    event: { preventDefault?: (() => void) | undefined },
    command: RemoteCommand,
    source: RemoteEventSource
  ): boolean {
    const fired = this.triggerCommand(command, source);
    if (fired && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    return fired;
  }

  /**
   * Processes keyboard events from Page Pro Max or presenter keys.
   * - Ignores all events when remote is disabled (Conversation mode).
   * - Ignores key events inside editable elements so typing is never blocked.
   * - Ignores e.repeat events strictly.
   * - Space/Enter on a focused button is left to the button itself.
   * - Only calls preventDefault when a command actually fires.
   */
  public handleKeyDown(event: RemoteKeyEvent): boolean {
    if (!this._isEnabled) {
      return false;
    }

    // Do not hijack typing in inputs, textareas, selects or contentEditable.
    if (isEditableEvent(event)) {
      return false;
    }

    // Strict requirement: Ignore repeat events held down
    if (event.repeat) {
      return false;
    }

    const key = event.key;

    // Space/Enter on a focused control (e.g. a button) activates that control;
    // never double-fire a page change on top of the button's own click.
    if (CLICK_KEYS.has(key) && isInteractiveControlEvent(event)) {
      return false;
    }

    // Check primary key mappings
    const normalCommand = KEY_COMMAND_MAP[key];
    if (normalCommand) {
      return this.fireWithPreventDefault(event, normalCommand, 'keyboard');
    }

    // Check best-effort volume key hooks
    const volumeCommand = VOLUME_KEY_MAP[key];
    if (volumeCommand) {
      return this.fireWithPreventDefault(event, volumeCommand, 'volume');
    }

    return false;
  }

  /**
   * Window wheel handler: Presentation Mode scroll lock (passive:false) plus
   * wheel-to-page mapping. The lock prevents the Page Pro Max wheel from
   * scrolling the phone page even when the command is inside its cooldown.
   */
  private handleWindowWheel(event: WheelEvent): void {
    const locked = shouldLockWheelScroll(event, this._isEnabled);
    this.handleWheel(event);
    // The scroll lock must hold even when the command itself is inside its
    // debounce cooldown (handleWheel only preventDefaults when a command fires).
    if (locked && !event.defaultPrevented && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
  }

  /**
   * Processes wheel / rotary scroll events from Page Pro Max.
   * 1 tick = exactly 1 page.
   * - Ignores zero-delta events and editable targets without preventDefault.
   * - Only calls preventDefault when a command actually fires.
   * - Suppresses cursor-movement detection briefly so one roll never counts twice.
   */
  public handleWheel(event: RemoteWheelEvent): boolean {
    if (!this._isEnabled) {
      return false;
    }

    if (event.deltaY === 0 || Number.isNaN(event.deltaY)) {
      return false;
    }

    if (isEditableEvent(event)) {
      return false;
    }

    // If this device sends real wheel events, stop cursor-movement accumulation
    // for a moment so the same roll cannot also advance via cursor movement.
    const now = this._nowFn();
    this._suppressCursorUntil = now + CURSOR_SUPPRESS_AFTER_WHEEL_MS;
    this._cursorAccumY = 0;
    this._lastCursorLogDirection = 0;

    const command: RemoteCommand = event.deltaY > 0 ? 'next' : 'prev';
    return this.fireWithPreventDefault(event, command, 'wheel');
  }

  /**
   * Page Pro Max wheel as Android mouse-cursor movement (proven pattern from
   * Prompt Translate v1.0.3): accumulate vertical pointer/mouse movement with
   * no button held. Down = next, up = prev. Touch movement is ignored so normal
   * finger scrolling never advances the script.
   */
  public handlePointerMove(
    event: RemotePointerMoveEvent,
    kind: 'pointermove' | 'mousemove' = 'pointermove'
  ): boolean {
    if (!this._isEnabled) {
      return false;
    }

    if (isEditableOrScrollableEvent(event)) {
      return false;
    }

    const pointerType = event.pointerType;
    if (pointerType === 'touch') {
      return false;
    }
    if (kind === 'mousemove') {
      if (pointerType && pointerType !== 'mouse') {
        return false;
      }
    } else if (pointerType && pointerType !== 'mouse' && pointerType !== 'pen') {
      return false;
    }

    if ((event.buttons ?? 0) !== 0) {
      return false;
    }

    const now = this._nowFn();
    // Chromium normally fires pointermove and mousemove for the same physical
    // movement; count it once, with mousemove as a fallback.
    if (kind === 'pointermove') {
      this._lastPointerMoveAt = now;
    } else if (now - this._lastPointerMoveAt < CURSOR_MOVE_DEDUPE_MS) {
      return false;
    }

    if (now < this._suppressCursorUntil || now < this._cursorCooldownUntil) {
      this._lastCursorY = event.clientY;
      this._cursorAccumY = 0;
      return false;
    }

    if (now - this._lastCursorMoveAt > CURSOR_IDLE_RESET_MS) {
      this._cursorAccumY = 0;
    }
    this._lastCursorMoveAt = now;

    const movementY = event.movementY ?? 0;
    const deltaY =
      movementY !== 0
        ? movementY
        : this._lastCursorY === null
          ? 0
          : event.clientY - this._lastCursorY;
    this._lastCursorY = event.clientY;

    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return false;
    }
    this._cursorAccumY += deltaY;

    const direction: 1 | -1 = this._cursorAccumY > 0 ? 1 : -1;
    if (
      Math.abs(this._cursorAccumY) >= CURSOR_SIGNAL_LOG_MIN_PX &&
      (direction !== this._lastCursorLogDirection ||
        now - this._lastCursorLogAt > 1000)
    ) {
      this._lastCursorLogDirection = direction;
      this._lastCursorLogAt = now;
      try {
        this._onCursorSignal?.({
          direction,
          amount: Math.round(this._cursorAccumY),
          clientY: Math.round(event.clientY),
        });
      } catch {
        // Diagnostic callback errors must never break remote handling
      }
    }

    if (Math.abs(this._cursorAccumY) < this.getCursorThresholdPx()) {
      return false;
    }

    const command: RemoteCommand = this._cursorAccumY > 0 ? 'next' : 'prev';
    this._cursorAccumY = 0;
    this._lastCursorLogDirection = 0;
    this._cursorCooldownUntil = now + CURSOR_COOLDOWN_MS;
    return this.fireWithPreventDefault(event, command, 'wheel');
  }

  /**
   * Page Pro Max mouse-button press handling (proven pattern from Prompt
   * Translate v1.0.3): pointerdown / mousedown / click duplicates from one
   * physical press are deduplicated (earliest event wins). A single click is
   * `next`; a double click within the sensitivity window is `prev`; right-click
   * (contextmenu) is `prev`. Touch taps and clicks on controls are ignored.
   */
  public handlePress(
    event: RemotePressEvent,
    kind: 'pointerdown' | 'mousedown' | 'click' | 'contextmenu'
  ): boolean {
    if (!this._isEnabled) {
      return false;
    }

    if (isEditableOrScrollableEvent(event)) {
      return false;
    }

    if (isInteractiveControlEvent(event)) {
      return false;
    }

    const now = this._nowFn();
    const pointerType = event.pointerType;

    // Chrome marks the mouse/click events it synthesizes from a finger tap.
    if (kind !== 'pointerdown' && event.sourceCapabilities?.firesTouchEvents === true) {
      return false;
    }

    if (kind === 'pointerdown') {
      if (pointerType === 'touch') {
        this._lastTouchPointerAt = now;
        return false;
      }
      if (pointerType && pointerType !== 'mouse' && pointerType !== 'pen') {
        return false;
      }
    } else if (now - this._lastTouchPointerAt < PRESS_DEDUPE_MS) {
      // Ignore the synthesized mouse events a finger tap produces.
      return false;
    }

    if (kind === 'contextmenu') {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      this._cancelPendingClick();
      return this.triggerCommand('prev', 'click');
    }

    if (kind === 'mousedown') {
      if (now - this._lastPointerDownAt < PRESS_DEDUPE_MS) {
        return false;
      }
      this._lastMouseDownAt = now;
    } else if (kind === 'click') {
      if (now - Math.max(this._lastPointerDownAt, this._lastMouseDownAt) < PRESS_DEDUPE_MS) {
        return false;
      }
    } else {
      this._lastPointerDownAt = now;
    }

    return this.queueClickPattern();
  }

  private queueClickPattern(): boolean {
    const now = this._nowFn();
    const windowMs = this.getDoubleClickWindowMs();

    if (this._pendingClickTimer !== null && now - this._lastClickAt < windowMs) {
      this._cancelPendingClick();
      this._lastClickAt = 0;
      return this.triggerCommand('prev', 'click');
    }

    this._cancelPendingClick();
    this._lastClickAt = now;
    this._pendingClickTimer = setTimeout(() => {
      this._pendingClickTimer = null;
      this._lastClickAt = 0;
      this.triggerCommand('next', 'click');
    }, windowMs);
    return true;
  }

  private _cancelPendingClick(): void {
    if (this._pendingClickTimer !== null) {
      clearTimeout(this._pendingClickTimer);
      this._pendingClickTimer = null;
    }
  }

  /**
   * Attaches global listeners to browser window.
   */
  public attachDomListeners(targetWindow?: Window): void {
    if (this._attachedWindow) {
      this.detachDomListeners();
    }

    const win = targetWindow ?? (typeof window !== 'undefined' ? window : null);
    if (!win) return;

    this._attachedWindow = win;
    win.addEventListener('keydown', this._onKeyDownBound, { passive: false });
    // passive:false is required for the Presentation Mode scroll lock.
    win.addEventListener('wheel', this._onWheelBound, { passive: false });
    win.addEventListener('pointermove', this._onPointerMoveBound, { passive: true });
    win.addEventListener('mousemove', this._onMouseMoveBound, { passive: true });
    win.addEventListener('pointerdown', this._onPointerDownBound, { passive: true });
    win.addEventListener('mousedown', this._onMouseDownBound, { passive: true });
    win.addEventListener('click', this._onClickBound, { passive: true });
    win.addEventListener('contextmenu', this._onContextMenuBound, { passive: false });
  }

  public detachDomListeners(): void {
    if (!this._attachedWindow) return;
    this._attachedWindow.removeEventListener('keydown', this._onKeyDownBound);
    this._attachedWindow.removeEventListener('wheel', this._onWheelBound);
    this._attachedWindow.removeEventListener('pointermove', this._onPointerMoveBound);
    this._attachedWindow.removeEventListener('mousemove', this._onMouseMoveBound);
    this._attachedWindow.removeEventListener('pointerdown', this._onPointerDownBound);
    this._attachedWindow.removeEventListener('mousedown', this._onMouseDownBound);
    this._attachedWindow.removeEventListener('click', this._onClickBound);
    this._attachedWindow.removeEventListener('contextmenu', this._onContextMenuBound);
    this._attachedWindow = null;
  }

  public destroy(): void {
    this.detachDomListeners();
    this._cancelPendingClick();
    this._isEnabled = false;
  }
}

// ---------------------------------------------------------------------------
// 1-line Remote Signal Diagnostic Indicator (Presentation Mode)
// ---------------------------------------------------------------------------

export const REMOTE_SIGNAL_IDLE_TEXT = '최근 입력: (없음)';

export interface RemoteSignalKeyInput {
  key?: string;
  code?: string;
  keyCode?: number;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}

export interface RemoteSignalWheelInput {
  deltaY?: number;
  deltaX?: number;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}

export interface RemoteSignalPointerInput {
  clientX?: number;
  clientY?: number;
  pointerType?: string;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function formatRemoteKeySignal(event: RemoteSignalKeyInput): string {
  const key = JSON.stringify(String(event.key ?? ''));
  const code = JSON.stringify(String(event.code ?? ''));
  const keyCode = Math.trunc(finiteNumber(event.keyCode));
  return `최근 입력: key=${key} code=${code} keyCode=${keyCode}`;
}

export function formatRemoteWheelSignal(event: RemoteSignalWheelInput): string {
  const deltaY = Math.round(finiteNumber(event.deltaY));
  const deltaX = Math.round(finiteNumber(event.deltaX));
  return `최근 입력: wheel deltaY=${deltaY}${deltaX !== 0 ? ` deltaX=${deltaX}` : ''}`;
}

export function formatRemotePointerSignal(event: RemoteSignalPointerInput): string {
  const x = Math.round(finiteNumber(event.clientX));
  const y = Math.round(finiteNumber(event.clientY));
  return `최근 입력: pointerup x=${x} y=${y}`;
}

export function formatRemoteCursorSignal(payload: RemoteCursorSignalPayload): string {
  const amount = Math.abs(Math.round(payload.amount));
  const signed = payload.direction > 0 ? `+${amount}` : `-${amount}`;
  return `최근 입력: pointermove y=${Math.round(payload.clientY)} deltaY=${signed}`;
}

export interface RemoteSignalMonitorOptions {
  onSignal: (line: string) => void;
  /** Only record while Presentation Mode is active (default: always). */
  isActive?: () => boolean;
}

/**
 * Listens to raw WebView input events (keydown/keyup/wheel/pointerup) and
 * reports the last one as a compact 1-line diagnostic. Events coming from
 * INPUT / TEXTAREA / SELECT / contentEditable are never recorded so API keys
 * and pasted script text can never leak into the indicator.
 */
export class RemoteSignalMonitor {
  private _onSignal: (line: string) => void;
  private _isActive: () => boolean;
  private _lastSignal: string | null = null;
  private _attachedWindow: Window | null = null;

  private _onKeyDownBound = (e: KeyboardEvent) => this.handleKey(e);
  private _onKeyUpBound = (e: KeyboardEvent) => this.handleKey(e);
  private _onWheelBound = (e: WheelEvent) => this.handleWheel(e);
  private _onPointerUpBound = (e: PointerEvent) => this.handlePointerUp(e);

  constructor(options: RemoteSignalMonitorOptions) {
    this._onSignal = options.onSignal;
    this._isActive = options.isActive ?? (() => true);
  }

  public getLastSignal(): string | null {
    return this._lastSignal;
  }

  private record(line: string): void {
    this._lastSignal = line;
    try {
      this._onSignal(line);
    } catch {
      // Indicator errors must never break the app
    }
  }

  /** Keydown/keyup from anywhere except editable fields. */
  public handleKey(event: RemoteSignalKeyInput): boolean {
    if (!this._isActive()) {
      return false;
    }
    if (isEditableEvent(event)) {
      return false;
    }
    this.record(formatRemoteKeySignal(event));
    return true;
  }

  public handleWheel(event: RemoteSignalWheelInput): boolean {
    if (!this._isActive()) {
      return false;
    }
    if (isEditableEvent(event)) {
      return false;
    }
    this.record(formatRemoteWheelSignal(event));
    return true;
  }

  public handlePointerUp(event: RemoteSignalPointerInput): boolean {
    if (!this._isActive()) {
      return false;
    }
    if (isEditableEvent(event)) {
      return false;
    }
    // Finger taps on the phone UI are not remote signals; mouse/pen pointers are.
    if (event.pointerType === 'touch') {
      return false;
    }
    this.record(formatRemotePointerSignal(event));
    return true;
  }

  public attach(targetWindow?: Window): void {
    if (this._attachedWindow) {
      this.detach();
    }
    const win = targetWindow ?? (typeof window !== 'undefined' ? window : null);
    if (!win || typeof win.addEventListener !== 'function') {
      return;
    }
    this._attachedWindow = win;
    win.addEventListener('keydown', this._onKeyDownBound, { passive: true });
    win.addEventListener('keyup', this._onKeyUpBound, { passive: true });
    win.addEventListener('wheel', this._onWheelBound, { passive: true });
    win.addEventListener('pointerup', this._onPointerUpBound, { passive: true });
  }

  public detach(): void {
    if (!this._attachedWindow) {
      return;
    }
    this._attachedWindow.removeEventListener('keydown', this._onKeyDownBound);
    this._attachedWindow.removeEventListener('keyup', this._onKeyUpBound);
    this._attachedWindow.removeEventListener('wheel', this._onWheelBound);
    this._attachedWindow.removeEventListener('pointerup', this._onPointerUpBound);
    this._attachedWindow = null;
  }

  public destroy(): void {
    this.detach();
  }
}

/**
 * In-memory presentation script session.
 * Manages paginated script position purely in memory (no persistence / no history).
 */
export class PresentationScriptSession {
  private _scriptText: string = '';
  private _pages: string[][] = [[]];
  private _allLines: string[] = [];
  private _currentPageIndex: number = 0;

  constructor(initialScript: string = '') {
    this.setScript(initialScript);
  }

  public setScript(script: string): void {
    this._scriptText = script;
    this._allLines = wrapText(script, {
      maxBudget: G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT,
    });
    this._pages = paginateScript(script, G2_DISPLAY.PRESENTATION_CURRENT_LINES);
    this._currentPageIndex = 0;
  }

  public getScript(): string {
    return this._scriptText;
  }

  public getAllLines(): string[] {
    return this._allLines;
  }

  public getPages(): string[][] {
    return this._pages;
  }

  public getCurrentPageIndex(): number {
    return this._currentPageIndex;
  }

  public getTotalPages(): number {
    return this._pages.length;
  }

  public nextPage(): boolean {
    if (this._currentPageIndex < this._pages.length - 1) {
      this._currentPageIndex += 1;
      return true;
    }
    return false;
  }

  public prevPage(): boolean {
    if (this._currentPageIndex > 0) {
      this._currentPageIndex -= 1;
      return true;
    }
    return false;
  }

  public jumpToPage(index: number): boolean {
    if (index >= 0 && index < this._pages.length) {
      this._currentPageIndex = index;
      return true;
    }
    return false;
  }

  public reset(): void {
    this._currentPageIndex = 0;
  }

  public getDisplayState(
    connectionStatus: ConnectionStatus = 'connected'
  ): PresentationDisplayState {
    const currentLineIndex =
      this._currentPageIndex * G2_DISPLAY.PRESENTATION_CURRENT_LINES;

    return {
      mode: 'presentation',
      scriptLines: this._allLines,
      currentLineIndex,
      connectionStatus,
      qaOverlay: null,
    };
  }
}
