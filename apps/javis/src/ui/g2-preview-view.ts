import { G2_DISPLAY, G2_PALETTE, G2_TYPOGRAPHY } from '../core/display-constants.ts';
import type { DisplayLine, DisplayViewModel } from '../types/display.ts';

const PREVIEW_WIDTH = G2_DISPLAY.WIDTH;

/**
 * The phone preview must show the exact 576×288 G2 layout without ever
 * clipping characters on a narrow (~360px) phone screen. Every geometry value
 * is therefore tied to the preview container width (CSS container query unit
 * `cqw`) with the original px value as a fallback, and text lines wrap instead
 * of using `white-space:nowrap` + `overflow:hidden`.
 */
function scaledSize(px: number): string {
  return `calc(100cqw * ${px} / ${PREVIEW_WIDTH})`;
}

/** CSS declaration with px fallback followed by the container-relative size. */
function scaledDecl(property: string, px: number): string {
  return `${property}:${px}px;${property}:${scaledSize(px)};`;
}

/**
 * Monospace fallback fonts on Android advance ~0.6em per glyph, so a 36-char
 * line at 26px would slightly exceed the 528px usable width and wrap. A small
 * fit factor keeps every pre-wrapped line on one visual row everywhere.
 */
const TEXT_FIT_FACTOR = 0.92;

function fontDecl(px: number): string {
  return scaledDecl('font-size', px * TEXT_FIT_FACTOR);
}

/** Line text must wrap rather than clip when a line is wider than the phone preview. */
const LINE_TEXT_STYLE =
  'overflow-wrap:anywhere;word-break:break-word;white-space:normal;';

export function resolveToneColor(tone: DisplayLine['tone']): string {
  switch (tone) {
    case 'final':
      return G2_PALETTE.final;
    case 'primary':
      return G2_PALETTE.primary;
    case 'interim':
      return G2_PALETTE.interim;
    case 'muted':
      return G2_PALETTE.muted;
    case 'accent':
      return G2_PALETTE.accent;
    default:
      return G2_PALETTE.primary;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderG2DisplayHtml(viewModel: DisplayViewModel): string {
  const dotColor =
    viewModel.statusDot === '●'
      ? G2_PALETTE.dotConnected
      : G2_PALETTE.dotDisconnected;

  const headerHtml = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;${scaledDecl('height', 24)}border-bottom:1px solid ${G2_PALETTE.divider};${fontDecl(G2_TYPOGRAPHY.headerPx)}color:${G2_PALETTE.muted};">
      <span style="letter-spacing:0.04em;min-width:0;overflow-wrap:anywhere;">
        ${
          viewModel.type === 'presentation-normal'
            ? `PRESENTATION · P.${viewModel.pageNumber}/${viewModel.totalPages}`
            : viewModel.type === 'presentation-qa'
            ? `Q&amp;A OVERLAY · JAVIS`
            : `CONVERSATION · EN ↔ KO`
        }
      </span>
      <span style="flex-shrink:0;color:${dotColor};font-weight:700;${fontDecl(G2_TYPOGRAPHY.statusDotPx)}" title="Connection status">${viewModel.statusDot}</span>
    </div>
  `;

  let contentHtml = '';

  if (viewModel.type === 'presentation-normal') {
    const currentHtml = viewModel.currentLines
      .map(
        (line) =>
          `<div style="${fontDecl(G2_TYPOGRAPHY.presentationCurrentPx)}font-weight:600;line-height:1.24;color:${resolveToneColor(line.tone)};${scaledDecl('min-height', 32)}${LINE_TEXT_STYLE}">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const previewText = viewModel.previewLine?.text ?? '';
    // A full-screen 4-line sentence page has no preview row; omitting it keeps
    // the 576×288 layout to exactly 4 lines instead of overflowing to 5.
    const previewHtml = viewModel.previewLine
      ? `<div style="${fontDecl(G2_TYPOGRAPHY.presentationPreviewPx)}font-weight:400;line-height:1.2;color:${resolveToneColor('interim')};${scaledDecl('min-height', 26)}border-top:1px dashed ${G2_PALETTE.divider};${scaledDecl('padding-top', 4)}${LINE_TEXT_STYLE}">${escapeHtml(previewText)}</div>`
      : '';

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;${scaledDecl('padding', 10)}padding-left:0;padding-right:0;">
        <div style="display:flex;flex-direction:column;${scaledDecl('gap', 6)}">${currentHtml}</div>
        ${previewHtml}
      </div>
    `;
  } else if (viewModel.type === 'presentation-qa') {
    // Full-screen 2+2 Q&A overlay: Korean question (Q.) then English answer (A.),
    // already word-wrapped by renderPresentationQa() so nothing is clipped here.
    const questionHtml = viewModel.questionLines
      .map(
        (line) =>
          `<div style="${fontDecl(G2_TYPOGRAPHY.qaScriptPx)}line-height:1.24;color:${resolveToneColor(line.tone)};${scaledDecl('min-height', 25)}${LINE_TEXT_STYLE}">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const answerHtml = viewModel.answerLines
      .map(
        (line) =>
          `<div style="${fontDecl(G2_TYPOGRAPHY.qaAnswerPx)}font-weight:600;line-height:1.24;color:${resolveToneColor(line.tone)};${scaledDecl('min-height', 27)}${LINE_TEXT_STYLE}">${escapeHtml(line.text)}</div>`
      )
      .join('');

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;${scaledDecl('padding', 8)}padding-left:0;padding-right:0;">
        <div style="display:flex;flex-direction:column;${scaledDecl('gap', 2)}">${questionHtml}</div>
        <div style="border-top:1px solid ${G2_PALETTE.divider};${scaledDecl('padding-top', 4)}display:flex;flex-direction:column;${scaledDecl('gap', 2)}">${answerHtml}</div>
      </div>
    `;
  } else {
    // Conversation
    const rollingHtml = viewModel.rollingLines
      .map(
        (line) =>
          `<div style="${fontDecl(G2_TYPOGRAPHY.conversationRollingPx)}line-height:1.24;color:${resolveToneColor(line.tone)};${scaledDecl('min-height', 28)}${LINE_TEXT_STYLE}">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const answersHtml = viewModel.answerSlots
      .map(
        (line) =>
          `<div style="${fontDecl(G2_TYPOGRAPHY.conversationAnswerPx)}font-weight:500;line-height:1.2;color:${resolveToneColor(line.tone)};${scaledDecl('min-height', 26)}${LINE_TEXT_STYLE}">${line.isContinuation ? '&nbsp;&nbsp;' : line.tone === 'accent' ? '▶ ' : '▷ '}${escapeHtml(line.text)}</div>`
      )
      .join('');

    const suggestionsHtml =
      viewModel.answerSlots.length > 0
        ? `<div style="border-top:1px solid ${G2_PALETTE.divider};${scaledDecl('padding-top', 6)}display:flex;flex-direction:column;${scaledDecl('gap', 4)}">
          <div style="${fontDecl(11)}color:${G2_PALETTE.muted};">SUGGESTIONS</div>
          ${answersHtml}
        </div>`
        : '';

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;${scaledDecl('padding', 8)}padding-left:0;padding-right:0;">
        <div style="display:flex;flex-direction:column;${scaledDecl('gap', 4)}">
          <div style="${fontDecl(11)}color:${G2_PALETTE.muted};">TRANSCRIPT</div>
          ${rollingHtml}
        </div>
        ${suggestionsHtml}
      </div>
    `;
  }

  return `
    <div class="g2-preview-frame" style="container-type:inline-size;width:100%;max-width:${G2_DISPLAY.WIDTH}px;margin:0 auto;">
      <div class="g2-screen" style="
        width: 100%;
        aspect-ratio: ${G2_DISPLAY.WIDTH} / ${G2_DISPLAY.HEIGHT};
        box-sizing: border-box;
        padding: ${G2_DISPLAY.SAFE_PADDING_Y}px ${G2_DISPLAY.SAFE_PADDING_X}px;
        padding: ${scaledSize(G2_DISPLAY.SAFE_PADDING_Y)} ${scaledSize(G2_DISPLAY.SAFE_PADDING_X)};
        background: ${G2_PALETTE.background};
        color: ${G2_PALETTE.primary};
        border: 1px solid ${G2_PALETTE.border};
        border-radius: 12px;
        border-radius: ${scaledSize(12)};
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        user-select: none;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
      ">
        ${headerHtml}
        ${contentHtml}
      </div>
    </div>
  `;
}
