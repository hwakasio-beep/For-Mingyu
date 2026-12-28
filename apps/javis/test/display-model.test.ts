import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LINES,
  renderConversation,
  renderDisplay,
  renderPresentationNormal,
  renderPresentationQa,
  resolveStatusDot,
} from '../src/core/display-model.ts';
import { G2_DISPLAY } from '../src/core/display-constants.ts';
import { getVisualWidth } from '../src/core/text-wrap.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import type {
  ConversationDisplayState,
  PresentationDisplayState,
} from '../src/types/display.ts';

const LINE_BUDGET = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;

/** Removes whitespace so wrapped lines can be compared with the original sentence. */
function squash(text: string): string {
  return text.replace(/\s+/g, '');
}

test('resolveStatusDot: single dot logic (● connected / ! disconnected)', () => {
  assert.equal(resolveStatusDot('connected'), '●');
  assert.equal(resolveStatusDot('disconnected'), '!');
});

test('MAX_LINES: 4-line 576×288 screen budget is unchanged', () => {
  assert.equal(MAX_LINES, 4);
  assert.equal(G2_DISPLAY.WIDTH, 576);
  assert.equal(G2_DISPLAY.HEIGHT, 288);
});

test('renderPresentationNormal: v0.1.4 shows the page\'s 4 complete sentences — no preview line, no slicing', () => {
  const sentences = [
    'Line 1: Good morning everyone.',
    'Line 2: Today we present JAVIS.',
    'Line 3: An AI assistant on Even G2.',
    'Line 4: Every page keeps four complete sentences.',
  ];
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 0,
    pageLines: sentences,
    pageNumber: 1,
    totalPages: 2,
    connectionStatus: 'connected',
    qaOverlay: null,
  };

  const vm = renderPresentationNormal(state);
  assert.equal(vm.type, 'presentation-normal');
  assert.equal(vm.statusDot, '●');

  // Exactly the 4 complete sentences of the page, each final, nothing dropped.
  assert.equal(vm.currentLines.length, 4);
  assert.deepEqual(vm.currentLines.map((l) => l.text), sentences);
  assert.equal(vm.currentLines.every((l) => l.tone === 'final'), true);

  // No dim preview line anymore.
  assert.equal(vm.previewLine, null);

  // Flattened lines = the same 4 complete sentences.
  assert.equal(vm.totalLines.length, 4);
  assert.deepEqual(vm.totalLines, vm.currentLines);
  assert.equal(vm.totalLines.some((l) => l.text.includes('…')), false);
  assert.equal(vm.pageNumber, 1);
  assert.equal(vm.totalPages, 2);
});

test('renderPresentationNormal: short scripts keep every sentence whole without padding or preview', () => {
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Only one short sentence.'],
    currentLineIndex: 0,
    connectionStatus: 'disconnected',
    qaOverlay: null,
  };

  const vm = renderPresentationNormal(state);
  assert.equal(vm.statusDot, '!');
  assert.equal(vm.currentLines.length, 1);
  assert.equal(vm.currentLines[0].text, 'Only one short sentence.');
  assert.equal(vm.previewLine, null);
  assert.equal(vm.totalLines.length, 1);
  assert.equal(vm.pageNumber, 1);
  assert.equal(vm.totalPages, 1);
});

test('renderPresentationNormal: 9 sentences paginate as 4 + 4 + 1 pages (legacy scriptLines state)', () => {
  const sentences = Array.from({ length: 9 }, (_, i) => `Sentence number ${i + 1} is complete.`);
  const page1 = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 0,
    connectionStatus: 'connected',
  });
  assert.deepEqual(page1.currentLines.map((l) => l.text), sentences.slice(0, 4));
  assert.equal(page1.pageNumber, 1);
  assert.equal(page1.totalPages, 3);

  const page2 = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 4,
    connectionStatus: 'connected',
  });
  assert.deepEqual(page2.currentLines.map((l) => l.text), sentences.slice(4, 8));
  assert.equal(page2.pageNumber, 2);

  const page3 = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 8,
    connectionStatus: 'connected',
  });
  assert.deepEqual(page3.currentLines.map((l) => l.text), [sentences[8]]);
  assert.equal(page3.pageNumber, 3);
});

test('renderPresentationQa: full-screen 2+2 — long Korean question on lines 0–1, English answer on lines 2–3', () => {
  const koreanQuestion = '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?';
  const englishAnswer = 'Yes, end-to-end latency is under 800ms.';
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: [
      'Current script line being presented.',
      'Context line for the presentation.',
    ],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Can you clarify the latency numbers?',
      koreanMeaning: koreanQuestion,
      recommendedAnswer: englishAnswer,
    },
  };

  const vm = renderPresentationQa(state);
  assert.equal(vm.type, 'presentation-qa');
  assert.equal(vm.statusDot, '●');

  // Q. Korean question wraps onto 2 full lines (0–1) — no single-line cut-off.
  assert.equal(vm.questionLines.length, 2);
  assert.ok(vm.questionLines[0].text.startsWith('Q. '));
  assert.equal(vm.questionLines[0].tone, 'final');
  assert.equal(vm.questionLines[1].tone, 'final');
  assert.equal(vm.questionLines[1].isContinuation, true);
  assert.equal(
    squash(vm.questionLines.map((l) => l.text).join(' ')),
    squash(`Q. ${koreanQuestion}`),
    'the whole Korean question must be visible across lines 0–1'
  );
  for (const line of vm.questionLines) {
    assert.ok(
      getVisualWidth(line.text) <= LINE_BUDGET,
      `question line exceeds the line budget: "${line.text}"`
    );
    assert.equal(line.text.includes('…'), false, 'no premature ellipsis on the question');
  }

  // A. English answer wraps onto 2 full lines (2–3) — no single-line cut-off.
  assert.equal(vm.answerLines.length, 2);
  assert.ok(vm.answerLines[0].text.startsWith('A. '));
  assert.equal(vm.answerLines[0].tone, 'accent');
  assert.equal(vm.answerLines[1].tone, 'accent');
  assert.equal(vm.answerLines[1].isContinuation, true);
  assert.equal(
    vm.answerLines.map((l) => l.text).join(' '),
    `A. ${englishAnswer}`,
    'the whole English answer must be visible across lines 2–3'
  );
  for (const line of vm.answerLines) {
    assert.ok(
      getVisualWidth(line.text) <= LINE_BUDGET,
      `answer line exceeds the line budget: "${line.text}"`
    );
    assert.equal(line.text.includes('…'), false, 'no premature ellipsis on the answer');
  }

  // Exactly 4 lines, full-screen (the script is not shown while the overlay is open).
  assert.equal(vm.totalLines.length, 4);
  assert.deepEqual(vm.totalLines, [...vm.questionLines, ...vm.answerLines]);
  assert.equal(
    vm.totalLines.some((l) => l.text.includes('Current script line being presented.')),
    false
  );
});

test('renderPresentationQa: a rare 3-line Korean question takes lines 0–2 and the answer stays on line 3 (3+1)', () => {
  const longKoreanQuestion =
    '이 발표에서 소개한 글래스 디스플레이 해상도와 지연 시간 최적화 방식을 조금 더 구체적으로 설명해 주실 수 있을까요?';
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Script line one.', 'Script line two.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText:
        'Could you explain in more detail the display resolution and latency optimization you introduced?',
      koreanMeaning: longKoreanQuestion,
      recommendedAnswer: 'Yes, end-to-end latency is under 800ms.',
    },
  };

  const vm = renderPresentationQa(state);

  assert.equal(vm.questionLines.length, 3);
  assert.equal(vm.answerLines.length, 1);
  assert.equal(vm.totalLines.length, 4);
  assert.deepEqual(vm.totalLines, [...vm.questionLines, ...vm.answerLines]);

  // The whole 3-line question is preserved without dropping anything.
  assert.equal(
    squash(vm.questionLines.map((l) => l.text).join(' ')),
    squash(`Q. ${longKoreanQuestion}`)
  );
  assert.equal(vm.questionLines.some((l) => l.text.includes('…')), false);
  for (const line of vm.questionLines) {
    assert.ok(getVisualWidth(line.text) <= LINE_BUDGET);
  }

  // Line 3 still carries the English answer (prefix intact, accent tone).
  assert.ok(vm.totalLines[3].text.startsWith('A. '));
  assert.equal(vm.totalLines[3].tone, 'accent');
  assert.ok(vm.totalLines[3].text.includes('Yes, end-to-end latency'));
});

test('renderPresentationQa: a very long question drops whole trailing sentences at a sentence boundary (no mid-sentence ellipsis) and keeps line 3 for the answer', () => {
  const veryLongQuestion =
    '이 발표에서 소개한 글래스 디스플레이 해상도와 지연 시간 최적화 방식을 조금 더 구체적으로 설명해 주실 수 있을까요? 그리고 배터리 소모와 발열 관리 방식과 향후 로드맵에 대해서도 자세히 말씀해 주시면 감사하겠습니다.';
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Script line one.'],
    currentLineIndex: 0,
    connectionStatus: 'disconnected',
    qaOverlay: {
      questionText: 'Long question',
      koreanMeaning: veryLongQuestion,
      recommendedAnswer: 'Good question — let me follow up after the talk.',
    },
  };

  const vm = renderPresentationQa(state);

  assert.equal(vm.statusDot, '!');
  assert.equal(vm.questionLines.length, 3);
  assert.equal(vm.answerLines.length, 1);
  assert.equal(vm.totalLines.length, 4);
  assert.equal(
    vm.questionLines.some((l) => l.text.includes('…')),
    false,
    'v0.1.3: a multi-sentence question drops whole trailing sentences instead of cutting mid-sentence with …'
  );
  // Lines 0–2 hold the COMPLETE first question sentence, word-wrapped intact.
  assert.equal(
    squash(vm.questionLines.map((l) => l.text).join(' ')),
    squash(`Q. ${veryLongQuestion.split('?')[0]}?`)
  );
  assert.equal(vm.questionLines[2].text.endsWith('까요?'), true);
  // The trailing second sentence is dropped cleanly (never half-shown).
  assert.equal(vm.totalLines.some((l) => l.text.includes('그리고 배터리')), false);
  assert.ok(vm.totalLines[3].text.startsWith('A. '));
  assert.equal(vm.totalLines[3].tone, 'accent');
  for (const line of vm.totalLines) {
    assert.ok(getVisualWidth(line.text) <= LINE_BUDGET);
  }
});

test('renderPresentationQa: dismissing the overlay returns the exact same script page', () => {
  const baseState: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: [
      'Line 1: Good morning everyone.',
      'Line 2: Today we present JAVIS.',
      'Line 3: An AI assistant on Even G2.',
      'Line 4: This is the preview line.',
      'Line 5: Later in the presentation.',
    ],
    currentLineIndex: 1,
    connectionStatus: 'connected',
    qaOverlay: null,
  };

  const before = renderDisplay(baseState);
  assert.equal(before.type, 'presentation-normal');

  const whileOverlayOpen = renderDisplay({
    ...baseState,
    qaOverlay: {
      questionText: 'Can you clarify the latency numbers?',
      koreanMeaning: '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?',
      recommendedAnswer: 'Yes, end-to-end latency is under 800ms.',
    },
  });
  assert.equal(whileOverlayOpen.type, 'presentation-qa');

  // `next` or the 12s auto-hide clears qaOverlay -> the identical script page is back.
  const after = renderDisplay({ ...baseState, qaOverlay: null });
  assert.equal(after.type, 'presentation-normal');
  assert.deepEqual(after, before);
});

test('renderConversation: 1-line original + 1-line translation + 2 suggestions = 4 lines (no truncation)', () => {
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: 'Did you finish the review yesterday?', tone: 'interim' },
      { text: '어제 리뷰 끝냈어요?', tone: 'final' },
    ],
    answerSlots: ['Yes, I submitted it.', 'Still wrapping up.'],
    connectionStatus: 'connected',
  };

  const vm = renderConversation(state);
  assert.equal(vm.type, 'conversation');
  assert.equal(vm.statusDot, '●');

  // Normal-length transcript stays intact on lines 0–1.
  assert.equal(vm.rollingLines.length, 2);
  assert.equal(vm.rollingLines[0].text, 'Did you finish the review yesterday?');
  assert.equal(vm.rollingLines[0].tone, 'interim');
  assert.equal(vm.rollingLines[1].text, '어제 리뷰 끝냈어요?');
  assert.equal(vm.rollingLines[1].tone, 'final');
  assert.equal(vm.rollingLines.some((l) => l.text.includes('…')), false);

  // Suggestions keep lines 2–3.
  assert.equal(vm.answerSlots.length, 2);
  assert.equal(vm.answerSlots[0].text, 'Yes, I submitted it.');
  assert.equal(vm.answerSlots[0].tone, 'accent');
  assert.equal(vm.answerSlots[1].text, 'Still wrapping up.');
  assert.equal(vm.answerSlots[1].tone, 'primary');

  assert.equal(vm.totalLines.length, 4);
  assert.deepEqual(vm.totalLines, [...vm.rollingLines, ...vm.answerSlots]);
});

test('renderConversation: without suggestions, original wraps lines 0–1 and translation wraps lines 2–3 (whole sentence visible)', () => {
  const original = 'Today we are presenting our new JAVIS assistant for Even G2.';
  const translation = '오늘 우리는 이븐 G2를 위한 새로운 자비스 어시스턴트를 소개합니다.';
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: original, tone: 'interim' },
      { text: translation, tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  };

  const vm = renderConversation(state);

  assert.equal(vm.answerSlots.length, 0);
  assert.equal(vm.rollingLines.length, 4);
  assert.equal(vm.totalLines.length, 4);
  assert.deepEqual(vm.totalLines, vm.rollingLines);

  // Lines 0–1: original, wrapped over 2 lines, nothing dropped.
  assert.equal(squash(vm.rollingLines.slice(0, 2).map((l) => l.text).join(' ')), squash(original));
  assert.equal(vm.rollingLines[0].tone, 'interim');
  assert.equal(vm.rollingLines[1].tone, 'interim');
  assert.equal(vm.rollingLines[1].isContinuation, true);
  assert.equal(vm.rollingLines[0].isContinuation, undefined);

  // Lines 2–3: translation, wrapped over 2 lines, nothing dropped.
  assert.equal(squash(vm.rollingLines.slice(2, 4).map((l) => l.text).join(' ')), squash(translation));
  assert.equal(vm.rollingLines[2].tone, 'final');
  assert.equal(vm.rollingLines[3].tone, 'final');
  assert.equal(vm.rollingLines[3].isContinuation, true);
  assert.equal(vm.rollingLines[2].isContinuation, undefined);

  assert.equal(vm.rollingLines.some((l) => l.text.includes('…')), false);
  for (const line of vm.rollingLines) {
    assert.ok(getVisualWidth(line.text) <= LINE_BUDGET);
  }
});

test('renderConversation: a single long original utterance uses the full 4-line TOP budget instead of a premature single-line cut', () => {
  const utterance =
    'Today we are presenting our new JAVIS assistant for Even G2 smart glasses with complete wrapping.';
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: utterance, tone: 'final' },
      { text: '', tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  };

  const vm = renderConversation(state);

  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.rollingLines.length, 4);
  assert.ok(vm.rollingLines[0].text.length > 0, 'text starts on line 0 (no empty top half)');
  assert.equal(squash(vm.rollingLines.map((l) => l.text).join(' ')), squash(utterance));
  assert.equal(vm.rollingLines.some((l) => l.text.includes('…')), false);
});

test('renderConversation: with one suggestion active the fixed grid stays (line0 original, line1 translation, line2 suggestion, line3 blank)', () => {
  const original = 'Did you finish the review yesterday?';
  const translation = '어제 리뷰 끝냈어요?';
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: original, tone: 'interim' },
      { text: translation, tone: 'final' },
    ],
    answerSlots: ['Sure.', ''],
    connectionStatus: 'connected',
  };

  const vm = renderConversation(state);

  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.rollingLines.length, 2);
  assert.equal(vm.rollingLines[0].text, original);
  assert.equal(vm.rollingLines[1].text, translation);
  assert.equal(vm.answerSlots.length, 1);
  assert.equal(vm.answerSlots[0].text, 'Sure.');
  assert.equal(vm.totalLines[2].text, 'Sure.');
  assert.equal(vm.totalLines[3].text, '');
  assert.equal(vm.originalLines[0].text, original);
  assert.equal(vm.translationLines[0].text, translation);
});

test('renderConversation: an extreme utterance is capped with an ellipsis instead of overflowing the 4-line budget', () => {
  const extreme = 'This sentence '.repeat(30).trim();
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: extreme, tone: 'final' },
      { text: '아주 긴 문장이 계속 이어지는 경우를 위한 테스트입니다. '.repeat(4).trim(), tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'disconnected',
  };

  const vm = renderConversation(state);

  assert.equal(vm.statusDot, '!');
  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.totalLines.some((l) => l.text.endsWith('…')), true);
  for (const line of vm.totalLines) {
    assert.ok(getVisualWidth(line.text) <= LINE_BUDGET);
  }
});

test('renderG2DisplayHtml: Q&A preview renders all 4 wrapped lines without CSS ellipsis clipping', () => {
  const koreanQuestion = '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?';
  const englishAnswer = 'Yes, end-to-end latency is under 800ms.';
  const vm = renderPresentationQa({
    mode: 'presentation',
    scriptLines: ['Script line one.', 'Script line two.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Can you clarify the latency numbers?',
      koreanMeaning: koreanQuestion,
      recommendedAnswer: englishAnswer,
    },
  });

  const html = renderG2DisplayHtml(vm);
  for (const line of vm.totalLines) {
    assert.ok(html.includes(line.text), `preview must show line: "${line.text}"`);
  }
  assert.equal(html.includes('text-overflow:ellipsis'), false);
  assert.equal(html.includes('Q&amp;A'), true);
});

test('renderDisplay: dispatches correctly by mode and overlay presence', () => {
  const normalState: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Test line'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
  };
  assert.equal(renderDisplay(normalState).type, 'presentation-normal');

  const qaState: PresentationDisplayState = {
    ...normalState,
    qaOverlay: {
      questionText: 'Q',
      koreanMeaning: '뜻',
      recommendedAnswer: 'A',
    },
  };
  const qaVm = renderDisplay(qaState);
  assert.equal(qaVm.type, 'presentation-qa');
  if (qaVm.type === 'presentation-qa') {
    assert.equal(qaVm.totalLines.length, 4);
    assert.ok(qaVm.totalLines[0].text.startsWith('Q. '));
  }

  const convState: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [],
    answerSlots: [],
    connectionStatus: 'disconnected',
  };
  const convVm = renderDisplay(convState);
  assert.equal(convVm.type, 'conversation');
  assert.equal(convVm.totalLines.length, 4);
});

test('renderConversation: when no translation exists yet, the original is shown once and line 2 never copies line 0', () => {
  const original = 'Director and since then we shipped new glasses.';

  // No suggestions: blank translation slot must be dropped, not rendered as a copy.
  const noSuggestions = renderConversation({
    mode: 'conversation',
    rollingLines: [
      { text: original, tone: 'final' },
      { text: '', tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  assert.equal(noSuggestions.totalLines.length, 4);
  assert.equal(squash(noSuggestions.totalLines.map((l) => l.text).join(' ')), squash(original));
  assert.notEqual(noSuggestions.totalLines[2].text, noSuggestions.totalLines[0].text);
  assert.equal(noSuggestions.totalLines.filter((l) => l.text === original).length, 0, 'no duplicated full line');

  // With suggestions: lines 2–3 are the suggestions, never a duplicated transcript line.
  const shortOriginal = 'Did you ship it?';
  const withSuggestions = renderConversation({
    mode: 'conversation',
    rollingLines: [
      { text: shortOriginal, tone: 'final' },
      { text: '', tone: 'final' },
    ],
    answerSlots: ['Yes, we did.', 'Still working on it.'],
    connectionStatus: 'connected',
  });
  assert.equal(withSuggestions.totalLines.length, 4);
  assert.equal(squash(withSuggestions.rollingLines.map((l) => l.text).join(' ')), squash(shortOriginal));
  assert.equal(withSuggestions.answerSlots[0].text, 'Yes, we did.');
  assert.equal(withSuggestions.answerSlots[1].text, 'Still working on it.');
  assert.equal(withSuggestions.totalLines[2].text.includes('Did you ship'), false);
  assert.equal(withSuggestions.rollingLines[0].text, shortOriginal);

  // Even if a failed translation echoes the original back as the second line,
  // the sentence is rendered once (defensive dedupe).
  const echoed = renderConversation({
    mode: 'conversation',
    rollingLines: [
      { text: 'Hello there.', tone: 'interim' },
      { text: 'Hello there.', tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  assert.equal(squash(echoed.totalLines.map((l) => l.text).join(' ')), squash('Hello there.'));
});

test('renderG2DisplayHtml: preview scales to the phone width with container units and wraps text (no nowrap clipping of right-edge characters)', () => {
  const original = 'Director and since then we have shipped the new glasses to customers.';
  const translation = '디렉터가 그때 이후로 고객에게 새 안경을 전달했습니다.';

  const conversationVm = renderConversation({
    mode: 'conversation',
    rollingLines: [
      { text: original, tone: 'interim' },
      { text: translation, tone: 'final' },
    ],
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  const html = renderG2DisplayHtml(conversationVm);

  // No clipping rules anywhere in the preview.
  assert.equal(html.includes('white-space:nowrap'), false);
  assert.equal(html.includes('white-space: nowrap'), false);
  assert.equal(html.includes('text-overflow:ellipsis'), false);
  assert.equal(html.includes('overflow:hidden'), false);

  // Container-relative scaling keeps the exact 576×288 layout on narrow phones.
  assert.ok(html.includes('container-type:inline-size'));
  assert.ok(html.includes('aspect-ratio: 576 / 288'));
  assert.ok(html.includes('max-width:576px'));
  assert.ok(html.includes('100cqw'));
  assert.ok(html.includes('overflow-wrap:anywhere'));
  assert.ok(html.includes('white-space:normal'));

  // Every wrapped line is present as text (nothing truncated at the right edge).
  for (const line of conversationVm.totalLines) {
    if (line.text) {
      assert.ok(html.includes(line.text), `preview must include "${line.text}"`);
    }
  }

  // The same non-clipping preview rules apply to presentation and Q&A overlays.
  const presentationVm = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: ['Good morning team and welcome to the JAVIS presentation.', 'Second line.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
  });
  const presentationHtml = renderG2DisplayHtml(presentationVm);
  assert.equal(presentationHtml.includes('white-space:nowrap'), false);
  assert.equal(presentationHtml.includes('text-overflow:ellipsis'), false);
  assert.equal(presentationHtml.includes('overflow:hidden'), false);

  const qaVm = renderPresentationQa({
    mode: 'presentation',
    scriptLines: ['Script line one.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Can you clarify?',
      koreanMeaning: '더 명확히 설명해 주실 수 있나요?',
      recommendedAnswer: 'Yes, latency is under 800ms.',
    },
  });
  const qaHtml = renderG2DisplayHtml(qaVm);
  assert.equal(qaHtml.includes('white-space:nowrap'), false);
  assert.equal(qaHtml.includes('text-overflow:ellipsis'), false);
  assert.equal(qaHtml.includes('overflow:hidden'), false);
  assert.ok(qaHtml.includes('100cqw'));
});
