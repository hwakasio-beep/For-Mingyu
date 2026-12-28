import { G2_GESTURE } from "../core/g2-display.js";

/**
 * Manual timestamp/timer double-tap detection shared by the 576x288 G2 views
 * (flashcard & wingman) and mirrored inline in `index.html`.
 *
 * Why manual detection instead of the native `dblclick` event:
 * - Even G2 / mobile webviews do not reliably emit `dblclick`.
 * - `click` + `dblclick` handlers overlap and fire the single-tap action
 *   before the double-tap action (cards/hints advance before closing).
 *
 * Rules:
 * - A single tap waits `doubleTapMs` (default 280ms) before firing `onSingleTap`.
 * - A second tap within `doubleTapMs` cancels the pending timer and fires
 *   `onDoubleTap` ONLY (the single-tap action never runs first).
 * - Pointer movement > `dragIgnorePx` (default 10px) is treated as a drag/scroll
 *   and ignored.
 * - Native `dblclick` is only `preventDefault()`-ed; it is never a second source
 *   of truth.
 * - `dispose()` clears the pending timer and removes every listener.
 */
export interface ManualTapGestureOptions {
  onSingleTap: () => void;
  onDoubleTap: () => void;
  /** Maximum gap (ms) between two taps that counts as a double tap. Default 280ms. */
  doubleTapMs?: number;
  /** Pointer movement (px) above which the gesture is ignored as a drag. Default 10px. */
  dragIgnorePx?: number;
}

export interface ManualTapGestureHandle {
  /** Clears any pending timer and removes all attached listeners. */
  dispose(): void;
}

export interface TapGestureTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export function attachManualTapGesture(
  target: TapGestureTarget,
  options: ManualTapGestureOptions
): ManualTapGestureHandle {
  const doubleTapMs = options.doubleTapMs ?? G2_GESTURE.DOUBLE_TAP_DEBOUNCE_MS;
  const dragIgnorePx = options.dragIgnorePx ?? G2_GESTURE.DRAG_IGNORE_PX;

  let downPoint: { x: number; y: number } | null = null;
  let pointerActive = false;
  let pointerDragged = false;
  let pendingSingleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastTapMs = 0;
  let disposed = false;

  const readPoint = (event: Event): { x: number; y: number } | null => {
    const pointerEvent = event as Partial<PointerEvent>;
    if (
      typeof pointerEvent.clientX !== "number" ||
      typeof pointerEvent.clientY !== "number"
    ) {
      return null;
    }
    return { x: pointerEvent.clientX, y: pointerEvent.clientY };
  };

  const clearPendingSingle = (): void => {
    if (pendingSingleTimer !== null) {
      clearTimeout(pendingSingleTimer);
      pendingSingleTimer = null;
    }
  };

  const onPointerDown = (event: Event): void => {
    const point = readPoint(event);
    downPoint = point;
    pointerActive = point !== null;
    pointerDragged = false;
  };

  const onPointerMove = (event: Event): void => {
    if (!pointerActive || !downPoint) return;
    const point = readPoint(event);
    if (!point) return;
    const distance = Math.hypot(point.x - downPoint.x, point.y - downPoint.y);
    if (distance > dragIgnorePx) {
      pointerDragged = true;
    }
  };

  const onPointerUp = (event: Event): void => {
    if (!pointerActive) return;
    const point = readPoint(event);
    if (
      downPoint &&
      point &&
      Math.hypot(point.x - downPoint.x, point.y - downPoint.y) > dragIgnorePx
    ) {
      pointerDragged = true;
    }
    pointerActive = false;
  };

  const onPointerCancel = (): void => {
    pointerActive = false;
    pointerDragged = true;
    downPoint = null;
  };

  const onClick = (event: Event): void => {
    if (disposed) return;
    const point = readPoint(event);
    const movedTooFar =
      downPoint !== null &&
      point !== null &&
      Math.hypot(point.x - downPoint.x, point.y - downPoint.y) > dragIgnorePx;
    const wasDrag = pointerDragged || movedTooFar;
    downPoint = null;
    pointerDragged = false;
    pointerActive = false;
    if (wasDrag) return;

    const now = Date.now();
    if (pendingSingleTimer !== null && now - lastTapMs <= doubleTapMs) {
      clearPendingSingle();
      lastTapMs = 0;
      options.onDoubleTap();
      return;
    }

    clearPendingSingle();
    lastTapMs = now;
    pendingSingleTimer = setTimeout(() => {
      pendingSingleTimer = null;
      lastTapMs = 0;
      if (!disposed) options.onSingleTap();
    }, doubleTapMs);
  };

  const onNativeDoubleClick = (event: Event): void => {
    // Ignored on purpose: the manual two-click detector above is the single
    // source of truth for double taps.
    event.preventDefault();
  };

  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onPointerMove);
  target.addEventListener("pointerup", onPointerUp);
  target.addEventListener("pointercancel", onPointerCancel);
  target.addEventListener("click", onClick);
  target.addEventListener("dblclick", onNativeDoubleClick);

  return {
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearPendingSingle();
      lastTapMs = 0;
      downPoint = null;
      pointerActive = false;
      pointerDragged = false;
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onPointerMove);
      target.removeEventListener("pointerup", onPointerUp);
      target.removeEventListener("pointercancel", onPointerCancel);
      target.removeEventListener("click", onClick);
      target.removeEventListener("dblclick", onNativeDoubleClick);
    },
  };
}
