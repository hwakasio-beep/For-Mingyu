/**
 * Remote button learning (2-slot remote binding) — pure helpers and storage.
 *
 * The user taps `< 이전 페이지` or `다음 페이지 >` on the phone, then presses ANY
 * button/wheel on the Page Pro Max remote. The raw event signature is captured
 * and persisted in localStorage (`javis.remoteBindings.v1`) so it survives app
 * restarts.
 */

export const REMOTE_BINDINGS_STORAGE_KEY = 'javis.remoteBindings.v1';

export type RemoteSlot = 'prev' | 'next';

export type RemoteRawSignal =
  | { kind: 'key'; key: string; code?: string; keyCode?: number }
  | { kind: 'wheel'; deltaY: number }
  | { kind: 'cursor'; deltaY: number }
  | { kind: 'click' }
  | { kind: 'double-click' }
  | { kind: 'contextmenu' }
  | { kind: 'mouse-button'; button: number };

export type RemoteBinding =
  | { type: 'key'; key: string; code?: string }
  | { type: 'wheel'; direction: 'down' | 'up' }
  | { type: 'click' }
  | { type: 'double-click' }
  | { type: 'contextmenu' }
  | { type: 'mouse-button'; button: number };

export type RemoteBindings = Record<RemoteSlot, RemoteBinding | null>;

export interface RemoteBindingStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function createDefaultRemoteBindings(): RemoteBindings {
  return { prev: null, next: null };
}

/** Default (unlearned) behavior description shown on an unbound slot. */
export const DEFAULT_SLOT_DESCRIPTION: Record<RemoteSlot, string> = {
  prev: '기본: 2번 클릭 · 우클릭 · 휠 위',
  next: '기본: 1번 클릭 · 휠 아래',
};

/** Human-readable label for a learned binding. */
export function describeRemoteBinding(binding: RemoteBinding): string {
  switch (binding.type) {
    case 'key':
      return `키: ${binding.key || binding.code || '?'}`;
    case 'wheel':
      return binding.direction === 'down' ? '휠 아래' : '휠 위';
    case 'click':
      return '버튼: click';
    case 'double-click':
      return '2번 클릭';
    case 'contextmenu':
      return '우클릭';
    case 'mouse-button':
      return binding.button === 1 ? '가운데 버튼' : `버튼 ${binding.button}`;
    default:
      return '알 수 없는 신호';
  }
}

/** Raw 1-line signal readout for the learning card (`방금 감지된 원본 신호`). */
export function formatRawRemoteSignal(signal: RemoteRawSignal): string {
  switch (signal.kind) {
    case 'key': {
      const parts = [`key=${signal.key || '(빈 값)'}`];
      if (signal.code) parts.push(`code=${signal.code}`);
      if (typeof signal.keyCode === 'number') parts.push(`keyCode=${signal.keyCode}`);
      return parts.join(' | ');
    }
    case 'wheel': {
      const rounded = Math.round(signal.deltaY);
      const signed = rounded > 0 ? `+${rounded}` : String(rounded);
      return `wheel deltaY=${signed}`;
    }
    case 'cursor': {
      const rounded = Math.round(signal.deltaY);
      const signed = rounded > 0 ? `+${rounded}` : String(rounded);
      return `move=${signed}px`;
    }
    case 'click':
      return 'btn=click';
    case 'double-click':
      return 'btn=2번 클릭';
    case 'contextmenu':
      return 'btn=right-click';
    case 'mouse-button':
      return `btn=mouse${signal.button}`;
    default:
      return '';
  }
}

/** Converts a captured raw signal into a bindable signature. */
export function bindingFromSignal(signal: RemoteRawSignal): RemoteBinding | null {
  switch (signal.kind) {
    case 'key': {
      const key = signal.key ?? '';
      const code = signal.code ?? '';
      if (!key && !code) return null;
      const binding: RemoteBinding = { type: 'key', key };
      if (code) binding.code = code;
      return binding;
    }
    case 'wheel':
    case 'cursor':
      return { type: 'wheel', direction: signal.deltaY > 0 ? 'down' : 'up' };
    case 'click':
      return { type: 'click' };
    case 'double-click':
      return { type: 'double-click' };
    case 'contextmenu':
      return { type: 'contextmenu' };
    case 'mouse-button':
      return { type: 'mouse-button', button: signal.button };
    default:
      return null;
  }
}

/** True when a captured raw signal matches a learned binding exactly. */
export function signalMatchesBinding(
  signal: RemoteRawSignal,
  binding: RemoteBinding
): boolean {
  switch (binding.type) {
    case 'key':
      return (
        signal.kind === 'key' &&
        Boolean(
          (binding.key && signal.key === binding.key) ||
            (binding.code && signal.code === binding.code)
        )
      );
    case 'wheel':
      if (signal.kind === 'wheel' || signal.kind === 'cursor') {
        const direction = signal.deltaY > 0 ? 'down' : 'up';
        return direction === binding.direction;
      }
      return false;
    case 'click':
      return signal.kind === 'click';
    case 'double-click':
      return signal.kind === 'double-click';
    case 'contextmenu':
      return signal.kind === 'contextmenu';
    case 'mouse-button':
      return signal.kind === 'mouse-button' && signal.button === binding.button;
    default:
      return false;
  }
}

/** Returns the learned slot whose binding matches the raw signal, if any. */
export function matchLearnedBinding(
  bindings: RemoteBindings,
  signal: RemoteRawSignal
): RemoteSlot | null {
  if (bindings.prev && signalMatchesBinding(signal, bindings.prev)) return 'prev';
  if (bindings.next && signalMatchesBinding(signal, bindings.next)) return 'next';
  return null;
}

function isValidBinding(value: unknown): value is RemoteBinding {
  if (!value || typeof value !== 'object') return false;
  const b = value as Record<string, unknown>;
  switch (b.type) {
    case 'key':
      return (
        typeof b.key === 'string' &&
        (b.code === undefined || typeof b.code === 'string') &&
        (b.key.length > 0 || (typeof b.code === 'string' && b.code.length > 0))
      );
    case 'wheel':
      return b.direction === 'down' || b.direction === 'up';
    case 'click':
    case 'double-click':
    case 'contextmenu':
      return true;
    case 'mouse-button':
      return typeof b.button === 'number' && Number.isFinite(b.button);
    default:
      return false;
  }
}

function resolveStorage(storage?: RemoteBindingStorageLike | null): RemoteBindingStorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage as unknown as RemoteBindingStorageLike;
    }
  } catch {
    // Ignore localStorage access failures
  }
  return null;
}

/** Loads learned bindings from localStorage (safe on malformed/absent data). */
export function loadRemoteBindings(
  storage?: RemoteBindingStorageLike | null
): RemoteBindings {
  const defaults = createDefaultRemoteBindings();
  const store = resolveStorage(storage);
  if (!store) return defaults;
  try {
    const raw = store.getItem(REMOTE_BINDINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      prev: isValidBinding(parsed.prev) ? (parsed.prev as RemoteBinding) : null,
      next: isValidBinding(parsed.next) ? (parsed.next as RemoteBinding) : null,
    };
  } catch {
    return defaults;
  }
}

/** Persists learned bindings to localStorage (`javis.remoteBindings.v1`). */
export function saveRemoteBindings(
  bindings: RemoteBindings,
  storage?: RemoteBindingStorageLike | null
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(REMOTE_BINDINGS_STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Ignore localStorage write failures (private browsing / quota)
  }
}

/** Clears learned bindings (restores defaults). */
export function clearRemoteBindings(
  storage?: RemoteBindingStorageLike | null
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    if (typeof store.removeItem === 'function') {
      store.removeItem(REMOTE_BINDINGS_STORAGE_KEY);
    } else {
      store.setItem(REMOTE_BINDINGS_STORAGE_KEY, JSON.stringify(createDefaultRemoteBindings()));
    }
  } catch {
    // Ignore
  }
}
