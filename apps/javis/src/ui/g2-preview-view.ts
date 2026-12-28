import { G2_DISPLAY, G2_PALETTE, G2_TYPOGRAPHY } from '../core/display-constants.ts';
import type { DisplayLine, DisplayViewModel } from '../types/display.ts';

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
    <div style="display:flex;justify-content:space-between;align-items:center;height:24px;border-bottom:1px solid ${G2_PALETTE.divider};font-size:${G2_TYPOGRAPHY.headerPx}px;color:${G2_PALETTE.muted};">
      <span style="letter-spacing:0.04em;">
        ${
          viewModel.type === 'presentation-normal'
            ? `PRESENTATION · P.${viewModel.pageNumber}/${viewModel.totalPages}`
            : viewModel.type === 'presentation-qa'
            ? `Q&amp;A OVERLAY · JAVIS`
            : `CONVERSATION · EN ↔ KO`
        }
      </span>
      <span style="color:${dotColor};font-weight:700;font-size:${G2_TYPOGRAPHY.statusDotPx}px;" title="Connection status">${viewModel.statusDot}</span>
    </div>
  `;

  let contentHtml = '';

  if (viewModel.type === 'presentation-normal') {
    const currentHtml = viewModel.currentLines
      .map(
        (line) =>
          `<div style="font-size:${G2_TYPOGRAPHY.presentationCurrentPx}px;font-weight:600;line-height:1.24;color:${resolveToneColor(line.tone)};min-height:32px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const previewText = viewModel.previewLine?.text ?? '';
    const previewHtml = `<div style="font-size:${G2_TYPOGRAPHY.presentationPreviewPx}px;font-weight:400;line-height:1.2;color:${resolveToneColor('interim')};min-height:26px;border-top:1px dashed ${G2_PALETTE.divider};padding-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(previewText)}</div>`;

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:10px 0;">
        <div style="display:flex;flex-direction:column;gap:6px;">${currentHtml}</div>
        ${previewHtml}
      </div>
    `;
  } else if (viewModel.type === 'presentation-qa') {
    // Full-screen 2+2 Q&A overlay: Korean question (Q.) then English answer (A.),
    // already word-wrapped by renderPresentationQa() so nothing is clipped here.
    const questionHtml = viewModel.questionLines
      .map(
        (line) =>
          `<div style="font-size:${G2_TYPOGRAPHY.qaScriptPx}px;line-height:1.24;color:${resolveToneColor(line.tone)};min-height:25px;white-space:nowrap;overflow:hidden;">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const answerHtml = viewModel.answerLines
      .map(
        (line) =>
          `<div style="font-size:${G2_TYPOGRAPHY.qaAnswerPx}px;font-weight:600;line-height:1.24;color:${resolveToneColor(line.tone)};min-height:27px;white-space:nowrap;overflow:hidden;">${escapeHtml(line.text)}</div>`
      )
      .join('');

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:8px 0;">
        <div style="display:flex;flex-direction:column;gap:2px;">${questionHtml}</div>
        <div style="border-top:1px solid ${G2_PALETTE.divider};padding-top:4px;display:flex;flex-direction:column;gap:2px;">${answerHtml}</div>
      </div>
    `;
  } else {
    // Conversation
    const rollingHtml = viewModel.rollingLines
      .map(
        (line) =>
          `<div style="font-size:${G2_TYPOGRAPHY.conversationRollingPx}px;line-height:1.24;color:${resolveToneColor(line.tone)};min-height:28px;white-space:nowrap;overflow:hidden;">${escapeHtml(line.text)}</div>`
      )
      .join('');

    const answersHtml = viewModel.answerSlots
      .map(
        (line) =>
          `<div style="font-size:${G2_TYPOGRAPHY.conversationAnswerPx}px;font-weight:500;line-height:1.2;color:${resolveToneColor(line.tone)};min-height:26px;white-space:nowrap;overflow:hidden;">${line.isContinuation ? '&nbsp;&nbsp;' : line.tone === 'accent' ? '▶ ' : '▷ '}${escapeHtml(line.text)}</div>`
      )
      .join('');

    const suggestionsHtml =
      viewModel.answerSlots.length > 0
        ? `<div style="border-top:1px solid ${G2_PALETTE.divider};padding-top:6px;display:flex;flex-direction:column;gap:4px;">
          <div style="font-size:11px;color:${G2_PALETTE.muted};">SUGGESTIONS</div>
          ${answersHtml}
        </div>`
        : '';

    contentHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:8px 0;">
        <div style="display:flex;flex-direction:column;gap:4px;">
          <div style="font-size:11px;color:${G2_PALETTE.muted};">TRANSCRIPT</div>
          ${rollingHtml}
        </div>
        ${suggestionsHtml}
      </div>
    `;
  }

  return `
    <div class="g2-screen" style="
      width: ${G2_DISPLAY.WIDTH}px;
      height: ${G2_DISPLAY.HEIGHT}px;
      box-sizing: border-box;
      padding: ${G2_DISPLAY.SAFE_PADDING_Y}px ${G2_DISPLAY.SAFE_PADDING_X}px;
      background: ${G2_PALETTE.background};
      color: ${G2_PALETTE.primary};
      border: 1px solid ${G2_PALETTE.border};
      border-radius: 12px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      user-select: none;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
    ">
      ${headerHtml}
      ${contentHtml}
    </div>
  `;
}
