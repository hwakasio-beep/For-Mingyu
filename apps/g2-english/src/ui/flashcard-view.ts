import { FlashcardController } from "../core/flashcard-controller.js";
import {
  G2_DISPLAY,
  G2_GESTURE,
  G2_PALETTE,
  G2_TYPOGRAPHY,
  wrapForG2,
} from "../core/g2-display.js";
import type { FlashcardState, SmallTalkExpression } from "../types/smalltalk.js";

/**
 * Renders the 576x288 Even G2 flashcard view inside a given container element.
 * Shares G2_TYPOGRAPHY (header 14px / footer 13px) and 280ms double-tap debounce
 * with the live Wingman hint view.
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

  let downX = 0;
  let downY = 0;
  let ignoreTap = false;
  let tapTimer: ReturnType<typeof setTimeout> | null = null;

  const onPointerDown = (event: PointerEvent) => {
    downX = event.clientX;
    downY = event.clientY;
    ignoreTap = false;
  };

  const onPointerUp = (event: PointerEvent) => {
    const distance = Math.hypot(event.clientX - downX, event.clientY - downY);
    if (distance > G2_GESTURE.DRAG_IGNORE_PX) {
      ignoreTap = true;
    }
  };

  const onClick = () => {
    if (ignoreTap) {
      ignoreTap = false;
      return;
    }
    if (tapTimer) return;
    tapTimer = setTimeout(() => {
      tapTimer = null;
      controller.handleSingleTap();
    }, G2_GESTURE.DOUBLE_TAP_DEBOUNCE_MS);
  };

  const onDoubleClick = (event: MouseEvent) => {
    event.preventDefault();
    if (ignoreTap) {
      ignoreTap = false;
      return;
    }
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
    }
    controller.handleDoubleTap();
  };

  screen.addEventListener("pointerdown", onPointerDown);
  screen.addEventListener("pointerup", onPointerUp);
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
          <div style="font-size:15px;letter-spacing:0.06em;">STANDBY · CLOSED</div>
          <div style="font-size:${G2_TYPOGRAPHY.footerPx}px;">탭 또는 더블탭으로 다시 열기</div>
        </div>
      `;
      return;
    }

    if (!card) {
      screen.innerHTML = `
        <div style="display:flex;height:100%;align-items:center;justify-content:center;color:${G2_PALETTE.textMuted};font-size:14px;">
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
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div style="font-size:${G2_TYPOGRAPHY.heardPx}px;color:${G2_PALETTE.textMuted};">
              <span style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;margin-right:6px;">Stiff</span>
              <span style="text-decoration:line-through;">${escapeHtml(card.stiffExpression)}</span>
            </div>
            <div style="font-size:${G2_TYPOGRAPHY.flashcardComparePx}px;font-weight:650;line-height:1.25;color:${G2_PALETTE.textPrimary};">
              ${expressionHtml}
            </div>
          </div>
        `
        : `
          <div style="font-size:${G2_TYPOGRAPHY.flashcardPrimaryPx}px;font-weight:650;line-height:1.25;color:${G2_PALETTE.textPrimary};letter-spacing:-0.01em;">
            ${expressionHtml}
          </div>
        `;

    const nuanceHtml = state.showNuance
      ? `<div style="margin-top:10px;font-size:${G2_TYPOGRAPHY.nuancePx}px;color:${G2_PALETTE.textSecondary};line-height:1.35;">${escapeHtml(card.koreanNuance)}</div>`
      : "";

    screen.innerHTML = `
      <header style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.headerPx}px;color:${G2_PALETTE.textMuted};letter-spacing:0.03em;border-bottom:1px solid ${G2_PALETTE.divider};padding-bottom:6px;">
        <span>${escapeHtml(card.categoryLabelKo)} · ${card.level}</span>
        <span>${state.currentIndex + 1} / ${total}</span>
      </header>
      <main style="flex:1;display:flex;flex-direction:column;justify-content:center;padding:8px 0;">
        ${bodyHtml}
        ${nuanceHtml}
      </main>
      <footer style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.footerPx}px;color:${G2_PALETTE.textMuted};border-top:1px solid ${G2_PALETTE.divider};padding-top:6px;">
        <span>탭: 다음 · 더블탭: 닫기</span>
        <span>${state.displayMode === "compare" ? "COMPARE" : "FOCUS"}</span>
      </footer>
    `;
  };

  const unsubscribe = controller.subscribe(render);

  return () => {
    unsubscribe();
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
    }
    screen.removeEventListener("pointerdown", onPointerDown);
    screen.removeEventListener("pointerup", onPointerUp);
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
