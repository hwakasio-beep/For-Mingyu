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

export interface RemoteController {
  setSensitivity(ms: RemoteSensitivityMs): void;
  getSensitivity(): RemoteSensitivityMs;
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  destroy(): void;
  // Test helpers / manual injection
  handleKeyDown(event: Pick<KeyboardEvent, 'key' | 'repeat' | 'preventDefault'>): boolean;
  handleWheel(event: Pick<WheelEvent, 'deltaY' | 'preventDefault'>): boolean;
  triggerCommand(command: RemoteCommand, source?: RemoteEventSource): boolean;
}
