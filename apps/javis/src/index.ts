// Types
export type {
  AppConfig,
  AppMode,
  ApiKeys,
  ConnectionStatus,
  RemoteSensitivityMs,
  SttEngine,
} from './types/app-state.ts';
export { DEFAULT_REMOTE_SENSITIVITY_MS } from './types/app-state.ts';

export type {
  DisplayLine,
  DisplayState,
  DisplayViewModel,
  PresentationDisplayState,
  PresentationNormalViewModel,
  PresentationQaOverlayState,
  PresentationQaViewModel,
  ConversationDisplayState,
  ConversationViewModel,
  StatusDot,
  TextTone,
} from './types/display.ts';

export type {
  RemoteActionCallback,
  RemoteActionPayload,
  RemoteCommand,
  RemoteController,
  RemoteControllerOptions,
  RemoteEventSource,
} from './types/remote.ts';

// Core
export {
  G2_DISPLAY,
  G2_PALETTE,
  G2_TYPOGRAPHY,
} from './core/display-constants.ts';

export {
  getVisualWidth,
  isFullWidthChar,
  paginateScript,
  wrapText,
  type TextWrapOptions,
} from './core/text-wrap.ts';

export {
  renderConversation,
  renderDisplay,
  renderPresentationNormal,
  renderPresentationQa,
  resolveStatusDot,
} from './core/display-model.ts';

export {
  MAX_SCRIPT_FILE_BYTES,
  SCRIPT_FILE_ACCEPT,
  checkScriptFileMeta,
  formatLoadedScriptStatus,
  isSupportedScriptFile,
  normalizeScriptText,
  processScriptFile,
  type LoadedScriptFile,
  type ScriptFileError,
  type ScriptFileErrorCode,
  type ScriptFileLoadResult,
  type ScriptFileMeta,
} from './core/script-loader.ts';

// Remote
export {
  PageProMaxRemoteController,
  PresentationScriptSession,
} from './remote/remote-controller.ts';

// Storage
export {
  loadApiKeys,
  saveApiKeys,
} from './storage/local-keys.ts';

// UI
export {
  renderG2DisplayHtml,
  resolveToneColor,
} from './ui/g2-preview-view.ts';

import { mountCompanionView, type CompanionViewHandle } from './ui/companion-view.ts';
export { mountCompanionView, type CompanionViewHandle };

// Auto-mount in browser if #app is present
if (typeof document !== 'undefined') {
  const mountPoint = document.getElementById('app');
  if (mountPoint) {
    mountCompanionView(mountPoint);
  }
}
