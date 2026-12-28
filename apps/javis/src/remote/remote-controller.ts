import type {
  RemoteActionCallback,
  RemoteActionPayload,
  RemoteCommand,
  RemoteController,
  RemoteControllerOptions,
  RemoteEventSource,
} from '../types/remote.ts';
import {
  DEFAULT_REMOTE_SENSITIVITY_MS,
  type RemoteSensitivityMs,
} from '../types/app-state.ts';
import { paginateScript, wrapText } from '../core/text-wrap.ts';
import { G2_DISPLAY } from '../core/display-constants.ts';
import type { PresentationDisplayState } from '../types/display.ts';

/**
 * Key mappings for Page Pro Max presenter & standard accessories.
 */
const KEY_COMMAND_MAP: Record<string, RemoteCommand> = {
  // Page down / Next slide
  PageDown: 'next',
  ArrowDown: 'next',
  ArrowRight: 'next',
  ' ': 'next',
  Spacebar: 'next',
  Enter: 'next',

  // Page up / Prev slide
  PageUp: 'prev',
  ArrowUp: 'prev',
  ArrowLeft: 'prev',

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

export class PageProMaxRemoteController implements RemoteController {
  private _sensitivityMs: RemoteSensitivityMs;
  private _isEnabled: boolean;
  private _onAction: RemoteActionCallback;
  private _lastActionTime: number = 0;
  private _attachedWindow: Window | null = null;

  // Bound DOM listener references for clean cleanup
  private _onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private _onWheelBound = (e: WheelEvent) => this.handleWheel(e);

  constructor(options: RemoteControllerOptions) {
    this._sensitivityMs = options.sensitivityMs ?? DEFAULT_REMOTE_SENSITIVITY_MS;
    this._isEnabled = options.isEnabled ?? true;
    this._onAction = options.onAction;
  }

  public setSensitivity(ms: RemoteSensitivityMs): void {
    this._sensitivityMs = ms;
  }

  public getSensitivity(): RemoteSensitivityMs {
    return this._sensitivityMs;
  }

  public setEnabled(enabled: boolean): void {
    this._isEnabled = enabled;
  }

  public isEnabled(): boolean {
    return this._isEnabled;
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

    const now = Date.now();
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
   * Processes keyboard events from Page Pro Max or presenter keys.
   * - Ignores all events when remote is disabled (Conversation mode).
   * - Ignores e.repeat events strictly.
   */
  public handleKeyDown(
    event: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>
  ): boolean {
    if (!this._isEnabled) {
      return false;
    }

    // Strict requirement: Ignore repeat events held down
    if (event.repeat) {
      return false;
    }

    const key = event.key;

    // Check primary key mappings
    const normalCommand = KEY_COMMAND_MAP[key];
    if (normalCommand) {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return this.triggerCommand(normalCommand, 'keyboard');
    }

    // Check best-effort volume key hooks
    const volumeCommand = VOLUME_KEY_MAP[key];
    if (volumeCommand) {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return this.triggerCommand(volumeCommand, 'volume');
    }

    return false;
  }

  /**
   * Processes wheel / rotary scroll events from Page Pro Max.
   * 1 tick = exactly 1 page.
   */
  public handleWheel(
    event: Pick<WheelEvent, 'deltaY' | 'preventDefault'>
  ): boolean {
    if (!this._isEnabled) {
      return false;
    }

    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }

    if (event.deltaY > 0) {
      return this.triggerCommand('next', 'wheel');
    } else if (event.deltaY < 0) {
      return this.triggerCommand('prev', 'wheel');
    }

    return false;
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
    win.addEventListener('wheel', this._onWheelBound, { passive: false });
  }

  public detachDomListeners(): void {
    if (!this._attachedWindow) return;
    this._attachedWindow.removeEventListener('keydown', this._onKeyDownBound);
    this._attachedWindow.removeEventListener('wheel', this._onWheelBound);
    this._attachedWindow = null;
  }

  public destroy(): void {
    this.detachDomListeners();
    this._isEnabled = false;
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
    connectionStatus: 'connected' | 'disconnected' = 'connected'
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
