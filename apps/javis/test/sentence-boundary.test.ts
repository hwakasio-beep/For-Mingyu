import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSentenceComplete,
  splitAtClauseBoundaries,
  splitSentences,
} from '../src/core/sentence.ts';
import { paginateScript } from '../src/core/text-wrap.ts';
import {
  renderPresentationNormal,
  renderConversation,
} from '../src/core/display-model.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import { buildGlassesFrame, formatGlassesFrame } from '../src/display/g2-glasses-bridge.ts';
import { PresentationScriptSession } from '../src/remote/remote-controller.ts';

function squash(text: string): string {
  return text.replace(/\s+/g, '');
}

test('splitSentences: respects common abbreviations (Mr., Mrs., Dr., e.g., i.e., U.S.) and decimals (3.14)', () => {
  const text =
    'Mr. Smith met Dr. Lee and Mrs. Park in the U.S. on Jan. 5 at 3.14 p.m. They discussed e.g. apples and i.e. fruit. Was it good? Yes!';
  const sentences = splitSentences(text);

  assert.equal(sentences.includes('Was it good?'), true);
  assert.equal(sentences.includes('Yes!'), true);
  // Every abbreviation / decimal must stay inside its sentence (no false split).
  const first = sentences[0];
  assert.ok(first.startsWith('Mr. Smith met Dr. Lee and Mrs. Park in the U.S.'));
  assert.ok(first.includes('3.14'));
  const joined = sentences.join(' ');
  assert.ok(joined.includes('e.g. apples'));
  assert.ok(joined.includes('i.e. fruit'));
  assert.equal(
    sentences.some((s) => s === 'Mr.' || s === 'Dr.' || s === 'U.S.' || s === '3.14'),
    false
  );
});

test('splitSentences: handles CJK terminators, closing quotes, ?! runs and paragraph breaks', () => {
  assert.deepEqual(splitSentences('정말요? 네! 좋아요。 다음 문장？ 끝！'), [
    '정말요?',
    '네!',
    '좋아요。',
    '다음 문장？',
    '끝！',
  ]);
  assert.deepEqual(splitSentences('He said "Stop." Then he left.'), [
    'He said "Stop."',
    'Then he left.',
  ]);
  assert.deepEqual(splitSentences('Really?! Yes.'), ['Really?!', 'Yes.']);
  assert.deepEqual(splitSentences('First line without period\nSecond line.'), [
    'First line without period',
    'Second line.',
  ]);
});

test('isSentenceComplete / splitAtClauseBoundaries basics', () => {
  assert.equal(isSentenceComplete('Hello.'), true);
  assert.equal(isSentenceComplete('Hello?"'), true);
  assert.equal(isSentenceComplete('Hello'), false);
  assert.equal(isSentenceComplete('끝。'), true);
  assert.deepEqual(splitAtClauseBoundaries('One, two; three — four.'), [
    'One,',
    'two;',
    'three —',
    'four.',
  ]);
});

test('paginateScript (v0.1.4): groups EXACTLY 4 complete sentences per page — never slices a sentence', () => {
  const script = [
    'First sentence is short and clear.',
    'Second sentence has enough words to wrap onto two lines on the glasses screen without any cut.',
    'Third sentence also has enough words to wrap onto two lines and remain whole on its own page.',
    'Fourth sentence closes the first page of the talk.',
    'Fifth sentence opens the second page.',
    'Sixth sentence keeps the page flowing for the audience.',
    'Seventh sentence stays whole on the glasses.',
    'Eighth sentence completes the second page.',
    'Ninth sentence is the final remaining sentence on its own page.',
  ].join('\n');

  const pages = paginateScript(script);

  assert.equal(pages.length, 3, '9 sentences → 4 + 4 + 1 pages');
  assert.equal(pages[0].length, 4);
  assert.equal(pages[1].length, 4);
  assert.equal(pages[2].length, 1);

  const allSentences = splitSentences(script);
  assert.equal(allSentences.length, 9);

  // Every sentence appears COMPLETELY inside exactly one page, in order.
  allSentences.forEach((sentence, index) => {
    const pageIndex = Math.floor(index / 4);
    assert.equal(
      pages[pageIndex].includes(sentence),
      true,
      `sentence ${index + 1} must be whole on page ${pageIndex + 1}: ${sentence}`
    );
  });
  assert.deepEqual(pages.flat(), allSentences);

  for (const page of pages) {
    assert.ok(page.length >= 1 && page.length <= 4, 'each page holds 1–4 complete sentences');
    assert.equal(page.some((sentence) => sentence.includes('…')), false, 'no ellipsis anywhere');
    assert.equal(page.some((sentence) => sentence.includes('...')), false, 'no three-dot truncation');
  }
  assert.equal(squash(pages.flat().join(' ')), squash(script));
});

test('paginateScript (v0.1.4): abbreviations and decimals never create false page breaks', () => {
  const script =
    'Mr. Smith met Dr. Lee at 3.14 p.m. in the U.S. campus. ' +
    'They reviewed the demo. ' +
    'Approx. 40 people attended. ' +
    'The talk ended with applause. ' +
    'Next page begins here.';
  const pages = paginateScript(script);

  assert.deepEqual(pages[0], [
    'Mr. Smith met Dr. Lee at 3.14 p.m. in the U.S. campus.',
    'They reviewed the demo.',
    'Approx. 40 people attended.',
    'The talk ended with applause.',
  ]);
  assert.deepEqual(pages[1], ['Next page begins here.']);
});

test('paginateScript (v0.1.4): a single very long sentence stays INTACT (never sliced, truncated or ellipsized)', () => {
  // One sentence that would wrap onto many 36-char lines — the old code
  // clause/word-sliced it across pages; v0.1.4 must keep it whole.
  const sentence =
    'The first clause explains the system design in detail, the second clause describes how every page is debounced with zero jitter, and the final clause promises that no sentence is ever sliced in the middle.';
  const script = `Short opener sentence goes here.\n${sentence}\nShort closer.`;

  const pages = paginateScript(script);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].length, 3);
  assert.equal(pages[0][1], sentence, 'the long sentence is kept whole, character for character');
  assert.equal(pages[0].some((s) => s.includes('…')), false);

  // Rendering the page keeps the long sentence on one line entry (the phone
  // preview wraps it visually and the G2 container wraps it natively).
  const session = new PresentationScriptSession(script);
  const state = session.getDisplayState('connected');
  const vm = renderPresentationNormal(state);
  assert.equal(vm.previewLine, null);
  assert.equal(vm.currentLines.length, 3);
  assert.equal(vm.totalLines[1].text, sentence);
  assert.equal(vm.totalLines.some((l) => l.text.includes('…')), false);

  const html = renderG2DisplayHtml(vm);
  assert.equal(html.includes('border-top:1px dashed'), false);
  for (const sentenceText of pages[0]) {
    assert.ok(html.includes(sentenceText));
  }
  // The phone preview scrolls instead of clipping tall 4-sentence pages.
  assert.ok(html.includes('overflow-y:auto'));
  assert.equal(html.includes('overflow:hidden'), false);
  assert.equal(html.includes('text-overflow:ellipsis'), false);

  // Hardware frame: full-screen container content keeps the whole sentence.
  const frame = buildGlassesFrame(vm);
  assert.equal(frame.layout, 'full');
  assert.equal(squash(frame.upper), squash(pages[0].join(' ')));
  assert.equal(formatGlassesFrame(vm).includes(sentence), true);
});

test('PresentationScriptSession: 4-sentence pages, page numbers and navigation (no preview line)', () => {
  const sentences = Array.from({ length: 9 }, (_, i) => `Sentence number ${i + 1} for the session test.`);
  const session = new PresentationScriptSession(sentences.join(' '));
  assert.equal(session.getTotalPages(), 3);

  const first = session.getDisplayState('connected');
  assert.equal(first.pageNumber, 1);
  assert.equal(first.totalPages, 3);
  assert.deepEqual(first.pageLines, sentences.slice(0, 4));
  assert.equal(first.previewLine, null);
  assert.equal(first.currentLineIndex, 0);

  assert.equal(session.nextPage(), true);
  const second = session.getDisplayState('connected');
  assert.equal(second.pageNumber, 2);
  assert.deepEqual(second.pageLines, sentences.slice(4, 8));
  assert.equal(second.previewLine, null);

  assert.equal(session.nextPage(), true);
  const third = session.getDisplayState('connected');
  assert.deepEqual(third.pageLines, sentences.slice(8));
  assert.equal(session.nextPage(), false);

  assert.equal(session.prevPage(), true);
  assert.equal(session.getCurrentPageIndex(), 1);
  assert.equal(session.prevPage(), true);
  assert.equal(session.getCurrentPageIndex(), 0);
  assert.equal(session.prevPage(), false);
});

test('renderPresentationNormal: legacy state (no pageLines) paginates 4 sentences per page', () => {
  const sentences = Array.from({ length: 5 }, (_, i) => `Sentence ${i + 1}.`);
  const vm = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 0,
    connectionStatus: 'connected',
  });
  assert.equal(vm.currentLines.length, 4);
  assert.deepEqual(vm.currentLines.map((l) => l.text), sentences.slice(0, 4));
  assert.equal(vm.previewLine, null);
  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.totalPages, 2);

  const secondPage = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: 4,
    connectionStatus: 'connected',
  });
  assert.deepEqual(secondPage.currentLines.map((l) => l.text), [sentences[4]]);
  assert.equal(secondPage.pageNumber, 2);
});

test('Sentence-boundary discipline in Conversation: overflowing multi-sentence text drops whole trailing sentences (no mid-sentence ellipsis)', () => {
  const vm = renderConversation({
    mode: 'conversation',
    originalLine: 'First complete sentence here. Second complete sentence continues with many more words that will not fit on the two lines.',
    translationLine: '첫 문장입니다. 두 번째 문장은 너무 길어서 잘립니다.',
    translationStatus: 'ready',
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });

  const topLines = vm.originalLines.map((l) => l.text).join(' ');
  // The first complete sentence is kept intact and the second sentence is not half-shown.
  assert.ok(topLines.includes('First complete sentence here.'));
  assert.equal(topLines.includes('…'), false);
  assert.equal(topLines.includes('Second complete sentence continues with many'), false);
  // Translation stays on the bottom 2 lines.
  assert.equal(vm.totalLines.length, 4);
  assert.ok(vm.translationLines[0].text.length > 0);
});
