import type { RemoteSensitivityMs } from './app-state.ts';

export type RemoteCommand = 'next' | 'prev' | 'stop';

export type RemoteEventSource = 'keyboard' | 'wheel' | 'touch' | 'volume' | 'click';

export interface RemoteActionPayload {
  command: RemoteCommand;
  source: RemoteEventSource;
  timestamp: number;
}

export type RemoteActionCallback = (payload: RemoteActionPayload) => void;

/**
 * Cursor-movement signal from the Page Pro Max wheel. On Android WebViews the
 * Page Pro Max wheel often moves the mouse cursor instead of emitting real
 * `wheel` events; the controller accumulates this movement as a wheel roll.
 */
export interface RemoteCursorSignalPayload {
  direction: 1 | -1;
  /** Accumulated vertical cursor movement in CSS px for this direction. */
  amount: number;
  clientY: number;
}

export interface RemoteControllerOptions {
  sensitivityMs?: RemoteSensitivityMs;
  onAction: RemoteActionCallback;
  isEnabled?: boolean; // active only in presentation mode
  /** Injectable clock (tests). Defaults to Date.now. */
  nowFn?: () => number;
  /** Called when cursor movement has been detected as a Page Pro Max wheel roll. */
  onCursorSignal?: (payload: RemoteCursorSignalPayload) => void;
  /** localStorage-like storage for learned remote bindings (tests). */
  storage?: import('../remote/remote-bindings.ts').RemoteBindingStorageLike | null;
  /** Listening timeout for a remote learning slot (default 5000ms). */
  learningTimeoutMs?: number;
  /** Called whenever learning / bindings / test mode / raw readout state changes. */
  onRemoteUiChange?: () => void;
  /** Called with the formatted raw signal line (`방금 감지된 원본 신호`). */
  onRawSignal?: (line: string) => void;
  /** Test mode: a matched remote press flashes this slot instead of paging. */
  onTestFlash?: (slot: import('../remote/remote-bindings.ts').RemoteSlot) => void;
}

export type RemoteKeyEvent = Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'> & {
  code?: string;
  keyCode?: number;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
};

export type RemoteWheelEvent = Pick<WheelEvent, 'deltaY' | 'preventDefault'> & {
  deltaX?: number;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
};

export type RemotePointerMoveEvent = {
  clientX?: number;
  clientY: number;
  movementY?: number;
  pointerType?: string;
  buttons?: number;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
  preventDefault?: () => void;
};

export type RemotePressKind =
  | 'pointerdown'
  | 'pointerup'
  | 'pointercancel'
  | 'mousedown'
  | 'mouseup'
  | 'click'
  | 'dblclick'
  | 'contextmenu';

export type RemotePressEvent = {
  pointerType?: string;
  /** 0 left, 1 middle, 2 right */
  button?: number;
  clientX?: number;
  clientY?: number;
  /** Chromium exposes sourceCapabilities.firesTouchEvents on touch-synthesized mouse events. */
  sourceCapabilities?: { firesTouchEvents?: boolean } | null;
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
  preventDefault?: () => void;
};

export interface RemoteController {
  setSensitivity(ms: RemoteSensitivityMs): void;
  getSensitivity(): RemoteSensitivityMs;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  destroy(): void;
  // Test helpers / manual injection
  handleKeyDown(event: RemoteKeyEvent): boolean;
  handleWheel(event: RemoteWheelEvent): boolean;
  handlePointerMove(
    event: RemotePointerMoveEvent,
    kind?: 'pointermove' | 'mousemove'
  ): boolean;
  handlePress(event: RemotePressEvent, kind: RemotePressKind): boolean;
  triggerCommand(command: RemoteCommand, source?: RemoteEventSource): boolean;
}
