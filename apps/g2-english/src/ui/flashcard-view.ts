import { FlashcardController } from "../core/flashcard-controller.js";
import {
  G2_DISPLAY,
  G2_PALETTE,
  G2_TYPOGRAPHY,
  wrapForG2,
} from "../core/g2-display.js";
import type { FlashcardState, SmallTalkExpression } from "../types/smalltalk.js";

/** Wait this long before treating a tap as a single tap so a double tap can cancel it. */
const SINGLE_TAP_DELAY_MS = 280;
/** Pointer movement (px) beyond which a gesture counts as a drag/scroll, not a tap. */
const TAP_MOVE_TOLERANCE_PX = 10;

/**
 * Renders the 576x288 Even G2 flashcard view inside a given container element.
 * Designed for monochrome waveguide clarity: generous padding, crisp hierarchy,
 * 1-2 line expression cap, and debounced single/double tap gesture bindings.
 */
export function mountG2FlashcardView(
  container: HTMLElement,
  controller: FlashcardController
): () => void {
  const screen = document.createElement("section");
  screen.className = "g2-screen";
  screen.setAttribute("aria-label", "Even G2 576x288 flashcard display");
  screen.style.width = `${G2_DISPLAY.WIDTH}px`;
  screen.style.height = `${G2_DISPLAY.HEIGHT}px`;
  screen.style.padding = `${G2_DISPLAY.PADDING_Y}px ${G2_DISPLAY.PADDING_X}px`;
  screen.style.boxSizing = "border-box";
  screen.style.display = "flex";
  screen.style.flexDirection = "column";
  screen.style.justifyContent = "space-between";
  screen.style.background = G2_PALETTE.background;
  screen.style.color = G2_PALETTE.textPrimary;
  screen.style.border = `1px solid ${G2_PALETTE.border}`;
  screen.style.borderRadius = "14px";
  screen.style.fontFamily =
    "ui-sans-serif, system-ui, -apple-system, 'Noto Sans KR', sans-serif";
  screen.style.userSelect = "none";
  screen.style.cursor = "pointer";
  screen.style.overflow = "hidden";
  screen.style.touchAction = "manipulation";

  let pendingSingleTap: ReturnType<typeof setTimeout> | null = null;
  let pointerDown: { x: number; y: number } | null = null;
  let pointerDragged = false;

  const cancelPendingSingleTap = () => {
    if (pendingSingleTap !== null) {
      clearTimeout(pendingSingleTap);
      pendingSingleTap = null;
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    pointerDown = { x: event.clientX, y: event.clientY };
    pointerDragged = false;
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!pointerDown || pointerDragged) return;
    const distance = Math.hypot(
      event.clientX - pointerDown.x,
      event.clientY - pointerDown.y
    );
    if (distance > TAP_MOVE_TOLERANCE_PX) {
      pointerDragged = true;
    }
  };

  const onPointerCancel = () => {
    pointerDown = null;
    pointerDragged = false;
  };

  /**
   * Click/tap handling:
   * - A click after a drag/scroll (>10px pointer movement) is ignored.
   * - First tap schedules a single tap after SINGLE_TAP_DELAY_MS.
   * - A second tap inside that window cancels the pending single tap and runs
   *   ONLY the double-tap (close/resume) action, so cards never advance first.
   */
  const onClick = (event: MouseEvent) => {
    const movedTooFar =
      pointerDown !== null &&
      Math.hypot(
        event.clientX - pointerDown.x,
        event.clientY - pointerDown.y
      ) > TAP_MOVE_TOLERANCE_PX;
    const wasDrag = pointerDragged || movedTooFar;
    pointerDown = null;
    pointerDragged = false;
    if (wasDrag) return;

    if (pendingSingleTap !== null) {
      cancelPendingSingleTap();
      controller.handleDoubleTap();
      return;
    }

    pendingSingleTap = setTimeout(() => {
      pendingSingleTap = null;
      controller.handleSingleTap();
    }, SINGLE_TAP_DELAY_MS);
  };

  // Native dblclick is superseded by the two-click detection above.
  const onDoubleClick = (event: MouseEvent) => {
    event.preventDefault();
  };

  screen.addEventListener("pointerdown", onPointerDown);
  screen.addEventListener("pointermove", onPointerMove);
  screen.addEventListener("pointercancel", onPointerCancel);
  screen.addEventListener("click", onClick);
  screen.addEventListener("dblclick", onDoubleClick);

  container.innerHTML = "";
  container.appendChild(screen);

  const render = (
    state: Readonly<FlashcardState>,
    card: SmallTalkExpression | null,
    total: number
  ) => {
    if (state.isClosed) {
      screen.innerHTML = `
        <div style="display:flex;height:100%;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:${G2_PALETTE.textMuted};">
          <div style="font-size:${G2_TYPOGRAPHY.STANDBY_TITLE}px;letter-spacing:0.06em;">STANDBY · CLOSED</div>
          <div style="font-size:${G2_TYPOGRAPHY.STANDBY_HINT}px;">Tap once or double-tap to resume</div>
        </div>
      `;
      return;
    }

    if (!card) {
      screen.innerHTML = `
        <div style="display:flex;height:100%;align-items:center;justify-content:center;color:${G2_PALETTE.textMuted};font-size:${G2_TYPOGRAPHY.EMPTY_STATE}px;">
          No cards in this category.
        </div>
      `;
      return;
    }

    const lines = wrapForG2(card.naturalExpression);
    const expressionHtml = lines
      .map((line) => `<div>${escapeHtml(line)}</div>`)
      .join("");

    const bodyHtml =
      state.displayMode === "compare"
        ? `
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div style="font-size:${G2_TYPOGRAPHY.STIFF}px;line-height:1.25;color:${G2_PALETTE.textMuted};">
              <span style="font-size:${G2_TYPOGRAPHY.STIFF_TAG}px;text-transform:uppercase;letter-spacing:0.06em;margin-right:6px;">Stiff</span>
              <span style="text-decoration:line-through;">${escapeHtml(card.stiffExpression)}</span>
            </div>
            <div style="font-size:${G2_TYPOGRAPHY.EXPRESSION_COMPARE}px;font-weight:650;line-height:1.25;color:${G2_PALETTE.textPrimary};">
              ${expressionHtml}
            </div>
          </div>
        `
        : `
          <div style="font-size:${G2_TYPOGRAPHY.EXPRESSION_FOCUS}px;font-weight:650;line-height:1.25;color:${G2_PALETTE.textPrimary};letter-spacing:-0.01em;">
            ${expressionHtml}
          </div>
        `;

    const nuanceHtml = state.showNuance
      ? `<div style="margin-top:10px;font-size:${G2_TYPOGRAPHY.NUANCE}px;color:${G2_PALETTE.textSecondary};line-height:1.35;">${escapeHtml(card.koreanNuance)}</div>`
      : "";

    screen.innerHTML = `
      <header style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.HEADER}px;color:${G2_PALETTE.textMuted};letter-spacing:0.03em;">
        <span>${escapeHtml(card.categoryLabelKo)} · ${card.level}</span>
        <span>${state.currentIndex + 1} / ${total}</span>
      </header>
      <main style="flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:center;padding:6px 0;">
        ${bodyHtml}
        ${nuanceHtml}
      </main>
      <footer style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.FOOTER}px;color:${G2_PALETTE.textMuted};border-top:1px solid #1b241b;padding-top:7px;">
        <span>Tap: next · Dbl-tap: close</span>
        <span>${state.displayMode === "compare" ? "COMPARE" : "FOCUS"}</span>
      </footer>
    `;
  };

  const unsubscribe = controller.subscribe(render);

  return () => {
    cancelPendingSingleTap();
    unsubscribe();
    screen.removeEventListener("pointerdown", onPointerDown);
    screen.removeEventListener("pointermove", onPointerMove);
    screen.removeEventListener("pointercancel", onPointerCancel);
    screen.removeEventListener("click", onClick);
    screen.removeEventListener("dblclick", onDoubleClick);
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
