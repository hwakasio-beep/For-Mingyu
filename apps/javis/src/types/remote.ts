import type { RemoteSensitivityMs } from './app-state.ts';

export type RemoteCommand = 'next' | 'prev' | 'stop';

export type RemoteEventSource = 'keyboard' | 'wheel' | 'touch' | 'volume';

export interface RemoteActionPayload {
  command: RemoteCommand;
  source: RemoteEventSource;
  timestamp: number;
}

export type RemoteActionCallback = (payload: RemoteActionPayload) => void;

export interface RemoteControllerOptions {
  sensitivityMs?: RemoteSensitivityMs;
  onAction: RemoteActionCallback;
  isEnabled?: boolean; // active only in presentation mode
}

export type RemoteKeyEvent = Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'> & {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
};

export type RemoteWheelEvent = Pick<WheelEvent, 'deltaY' | 'preventDefault'> & {
  target?: EventTarget | null;
  activeElement?: EventTarget | null;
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
  triggerCommand(command: RemoteCommand, source?: RemoteEventSource): boolean;
}
