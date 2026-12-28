/**
 * Even G2 monochrome green OLED display specifications (576 x 288 px).
 * Strict physical constraints:
 * - 576x288 px total resolution.
 * - Monochromatic green OLED optics (near-black background for waveguide clarity and battery efficiency).
 * - Safe margins to prevent optical edge clipping.
 * - Presentation mode (v0.1.4): exactly 4 complete sentences per page, shown whole
 *   (never sliced / truncated / ellipsized).
 * - Conversation / Q&A preview: 4 visual lines on the 576×288 phone preview.
 */

export const G2_DISPLAY = {
  WIDTH: 576,
  HEIGHT: 288,
  SAFE_PADDING_X: 24,
  SAFE_PADDING_Y: 16,
  USABLE_WIDTH: 528,
  USABLE_HEIGHT: 256,

  // Text wrap constraints (Issue #9 specification)
  CHARS_PER_LINE_EN_MIN: 34,
  CHARS_PER_LINE_EN_MAX: 38,
  CHARS_PER_LINE_EN_DEFAULT: 36,

  CHARS_PER_LINE_KO_MIN: 18,
  CHARS_PER_LINE_KO_MAX: 22,
  CHARS_PER_LINE_KO_DEFAULT: 20,

  // Presentation layout (v0.1.4): 4 complete sentences per page — never sliced.
  // A page holds sentences 1–4, then 5–8, etc. (the last page holds 1–4).
  PRESENTATION_SENTENCES_PER_PAGE: 4,

  // Legacy preview constants kept for the conversation/Q&A 4-line phone preview.
  PRESENTATION_CURRENT_LINES: 3,
  PRESENTATION_PREVIEW_LINES: 1,
  PRESENTATION_TOTAL_LINES: 4,

  // Presentation Q&A full-screen overlay layout: 2 Korean question lines (Q.) + 2 English answer lines (A.) = 4 lines
  // A rare 3-line question expands to 3 question lines + 1 answer line so the answer is never dropped.
  PRESENTATION_QA_SCRIPT_LINES: 2,
  PRESENTATION_QA_PANEL_LINES: 2,
  PRESENTATION_QA_QUESTION_LINES: 2,
  PRESENTATION_QA_ANSWER_LINES: 2,
  PRESENTATION_QA_OVERFLOW_QUESTION_LINES: 3,
  PRESENTATION_QA_OVERFLOW_ANSWER_LINES: 1,

  // Conversation layout: 2 rolling lines + 2 recommendation slots = 4 lines
  CONVERSATION_ROLLING_LINES: 2,
  CONVERSATION_ANSWER_SLOTS: 2,
  CONVERSATION_TOTAL_LINES: 4,
} as const;

export const G2_PALETTE = {
  background: '#050705',
  surface: '#0d120d',
  border: '#344234',
  divider: '#1b241b',

  // Green OLED luminance tiers (all hues stay in the monochrome green family)
  final: '#b9f5b0', // High-brightness vibrant green for confirmed/final text
  primary: '#7dff99', // Crisp monochrome green for body text
  interim: '#9eb59c', // Medium-brightness subdued green for interim speech or preview
  muted: '#89a887', // Lower luminance green for secondary labels and hints
  accent: '#b9f5b0',

  // Status dot colors
  dotConnected: '#b9f5b0', // '●'
  dotDisconnected: '#4af66c', // '!' — saturated high-contrast green
} as const;

export const G2_TYPOGRAPHY = {
  headerPx: 14,
  presentationSentencePx: 18,
  presentationCurrentPx: 26,
  presentationPreviewPx: 20,
  qaScriptPx: 20,
  qaAnswerPx: 22,
  qaMeaningPx: 16,
  conversationRollingPx: 22,
  conversationAnswerPx: 20,
  statusDotPx: 14,
} as const;
