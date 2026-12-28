import {
  G2_DISPLAY,
  G2_PALETTE,
  G2_TYPOGRAPHY,
  summarizeHeardUtterance,
  wrapForG2,
} from "../core/g2-display.js";
import type { WingmanHintSet } from "../core/wingman-engine.js";
import { attachManualTapGesture } from "./tap-gesture.js";

export interface WingmanViewState {
  heardText: string;
  hintSets: readonly WingmanHintSet[];
  setIndex: number;
  modeTag: "LIVE" | "MOCK";
  isClosed: boolean;
}

export interface WingmanViewController {
  update(partial: Partial<WingmanViewState>): void;
  nextSet(): void;
  toggleClosed(): void;
  destroy(): void;
}

/**
 * Renders the 576x288 Even G2 real-time Small-Talk Wingman hint display.
 * - Header (14px): SMALL-TALK HINT · {category} + {idx}/{total} [LIVE|MOCK]
 * - Heard line (14px, muted, max 34 chars)
 * - Suggestion #1 (28px, bright accent, leading '>' marker; wraps up to 2 lines) + 1-line nuance (16px)
 * - Suggestion #2 (25px, secondary tone) + 1-line nuance (16px)
 * - Footer (13px): 탭: 다음 힌트 · 더블탭: 닫기
 * - Gestures: manual 280ms double-tap detector (tap-gesture.ts), >10px pointer drag ignored.
 */
export function mountG2WingmanView(
  container: HTMLElement,
  initialState: WingmanViewState
): WingmanViewController {
  const state: WingmanViewState = { ...initialState };

  const screen = document.createElement("section");
  screen.className = "g2-screen g2-wingman-screen";
  screen.setAttribute("aria-label", "Even G2 576x288 live small-talk hint display");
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

  const nextSet = () => {
    if (state.isClosed) {
      state.isClosed = false;
      render();
      return;
    }
    if (state.hintSets.length === 0) return;
    state.setIndex = (state.setIndex + 1) % state.hintSets.length;
    render();
  };

  const toggleClosed = () => {
    state.isClosed = !state.isClosed;
    render();
  };

  const tapGesture = attachManualTapGesture(screen, {
    onSingleTap: nextSet,
    onDoubleTap: toggleClosed,
  });

  container.innerHTML = "";
  container.appendChild(screen);

  const render = () => {
    if (state.isClosed) {
      screen.innerHTML = `
        <div style="display:flex;height:100%;align-items:center;justify-content:center;flex-direction:column;gap:8px;color:${G2_PALETTE.textMuted};">
          <div style="font-size:15px;letter-spacing:0.06em;">STANDBY · CLOSED</div>
          <div style="font-size:${G2_TYPOGRAPHY.footerPx}px;">탭 또는 더블탭으로 다시 열기</div>
        </div>
      `;
      return;
    }

    const total = state.hintSets.length;
    const safeIdx = total > 0 ? Math.max(0, Math.min(state.setIndex, total - 1)) : 0;
    const currentSet = total > 0 ? state.hintSets[safeIdx] : null;
    const heardLine = summarizeHeardUtterance(state.heardText);

    if (!currentSet) {
      screen.innerHTML = `
        <header style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.headerPx}px;color:${G2_PALETTE.textMuted};border-bottom:1px solid ${G2_PALETTE.divider};padding-bottom:6px;">
          <span>SMALL-TALK HINT</span>
          <span>0 / 0 [${state.modeTag}]</span>
        </header>
        <main style="flex:1;display:flex;align-items:center;justify-content:center;color:${G2_PALETTE.textMuted};font-size:15px;">
          상대 발화를 기다리는 중입니다...
        </main>
        <footer style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.footerPx}px;color:${G2_PALETTE.textMuted};border-top:1px solid ${G2_PALETTE.divider};padding-top:6px;">
          <span>탭: 다음 힌트 · 더블탭: 닫기</span>
          <span>${state.modeTag}</span>
        </footer>
      `;
      return;
    }

    const [primary, secondary] = currentSet.items;
    const primaryLines = wrapForG2(primary.expression, 30, 2);
    const primaryHtml = (primaryLines.length > 0 ? primaryLines : [primary.expression])
      .map((line, index) =>
        index === 0
          ? `<div>&gt; ${escapeHtml(line)}</div>`
          : `<div style="padding-left:18px;">${escapeHtml(line)}</div>`
      )
      .join("");
    const secondaryText = wrapForG2(secondary.expression, 38, 1)[0] ?? secondary.expression;
    const primaryNuance = summarizeHeardUtterance(primary.koreanNuance, 28);
    const secondaryNuance = summarizeHeardUtterance(secondary.koreanNuance, 28);

    screen.innerHTML = `
      <header style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.headerPx}px;color:${G2_PALETTE.textMuted};border-bottom:1px solid ${G2_PALETTE.divider};padding-bottom:6px;">
        <span>SMALL-TALK HINT · ${escapeHtml(currentSet.categoryLabelKo)}</span>
        <span>${safeIdx + 1} / ${total} [${state.modeTag}]</span>
      </header>
      <main style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:10px;padding:6px 0;">
        <div style="font-size:${G2_TYPOGRAPHY.heardPx}px;color:${G2_PALETTE.textMuted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          "${escapeHtml(heardLine)}"
        </div>
        <div style="display:flex;flex-direction:column;gap:2px;">
          <div style="font-size:${G2_TYPOGRAPHY.primaryHintPx}px;font-weight:700;line-height:1.15;color:${G2_PALETTE.accent};overflow-wrap:anywhere;max-width:100%;">
            ${primaryHtml}
          </div>
          <div style="font-size:${G2_TYPOGRAPHY.nuancePx}px;color:${G2_PALETTE.textPrimary};padding-left:18px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(primaryNuance)}
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:2px;">
          <div style="font-size:${G2_TYPOGRAPHY.secondaryHintPx}px;font-weight:500;line-height:1.15;color:${G2_PALETTE.textSecondary};padding-left:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(secondaryText)}
          </div>
          <div style="font-size:${G2_TYPOGRAPHY.nuancePx}px;color:${G2_PALETTE.textMuted};padding-left:18px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(secondaryNuance)}
          </div>
        </div>
      </main>
      <footer style="display:flex;justify-content:space-between;align-items:center;font-size:${G2_TYPOGRAPHY.footerPx}px;color:${G2_PALETTE.textMuted};border-top:1px solid ${G2_PALETTE.divider};padding-top:6px;">
        <span>탭: 다음 힌트 · 더블탭: 닫기</span>
        <span>${currentSet.source === "byok" ? "BYOK" : "LOCAL"}</span>
      </footer>
    `;
  };

  render();

  return {
    update(partial) {
      Object.assign(state, partial);
      render();
    },
    nextSet,
    toggleClosed,
    destroy() {
      tapGesture.dispose();
    },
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
