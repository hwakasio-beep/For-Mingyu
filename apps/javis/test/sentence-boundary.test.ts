import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSentenceComplete,
  splitAtClauseBoundaries,
  splitSentences,
} from '../src/core/sentence.ts';
import {
  paginateScript,
  wrapText,
} from '../src/core/text-wrap.ts';
import { G2_DISPLAY } from '../src/core/display-constants.ts';
import {
  renderPresentationNormal,
  renderConversation,
} from '../src/core/display-model.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import { formatGlassesFrame } from '../src/display/g2-glasses-bridge.ts';
import { PresentationScriptSession } from '../src/remote/remote-controller.ts';

const BUDGET = G2_DISPLAY.CHARS_PER_LINE_EN_DEFAULT;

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

test('paginateScript: splits ONLY at complete sentence boundaries — never slices a sentence across pages', () => {
  const script = [
    'First sentence is short and clear.',
    'Second sentence has enough words to wrap onto two lines on the glasses screen without any cut.',
    'Third sentence also has enough words to wrap onto two lines and remain whole on its own page.',
    'Fourth sentence closes the talk.',
  ].join('\n');

  const pages = paginateScript(script, 3);
  const allLines = pages.flat();
  const wrappedText = allLines.join(' ');

  // Every sentence appears COMPLETELY inside exactly one page.
  for (const sentence of splitSentences(script)) {
    const owningPages = pages.filter((page) => page.join(' ').includes(sentence.slice(0, 18)));
    assert.equal(owningPages.length, 1, `sentence must live in exactly one page: ${sentence}`);
    assert.ok(
      owningPages[0].join(' ').includes(sentence.replace(/\s+/g, ' ').slice(0, -1)),
      `page must contain the whole sentence: ${sentence}`
    );
  }
  assert.equal(pages.length >= 2, true);
  for (const page of pages) {
    assert.ok(page.length <= 3, 'normal pages keep 3 current lines + 1 preview line');
    assert.equal(page.some((line) => line.includes('…')), false);
  }
  assert.equal(
    pages.flat().every((line) => wrapText(line, { maxBudget: BUDGET }).length === 1),
    true
  );
  assert.equal(squash(wrappedText), squash(script.replace(/\n/g, ' ')));
});

test('paginateScript: a sentence that wraps to 4 lines stays INTACT on a single full-screen page (no ellipsis, no preview)', () => {
  // Craft one sentence that wraps to exactly 4 lines at 36 chars/line.
  const sentence =
    'We are shipping a complete sentence display that keeps every single word together on one full screen without any truncation at all.';
  const wrapped = wrapText(sentence, { maxBudget: BUDGET });
  // Sanity: this fixture needs a 4-line sentence; adjust if wording changes.
  assert.equal(wrapped.length >= 4, true);

  const script = `Short opener sentence goes here.\n${sentence}\nShort closer.`;
  const pages = paginateScript(script, 3);
  const longPage = pages.find((p) => p.join(' ').includes('We are shipping'));

  assert.ok(longPage, 'the long sentence must be on its own page');
  assert.equal(longPage!.join(' ').includes('…'), false, 'no ellipsis truncation');
  assert.equal(
    squash(longPage!.join(' ')),
    squash(sentence),
    'the entire sentence must be intact on that one page'
  );
  assert.equal(longPage!.length, 4, 'a 4-line sentence uses the full 4-line screen');

  // Page rendering: 4 bright lines, no preview line, exactly 4 total lines.
  const session = new PresentationScriptSession(script);
  while (!session.getDisplayState().pageLines!.join(' ').includes('We are shipping')) {
    assert.equal(session.nextPage(), true);
  }
  const state = session.getDisplayState('connected');
  const vm = renderPresentationNormal(state);
  assert.equal(vm.previewLine, null);
  assert.equal(vm.currentLines.length, 4);
  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.totalLines.every((l) => l.tone === 'final'), true);
  assert.equal(
    squash(vm.totalLines.map((l) => l.text).join(' ')),
    squash(sentence)
  );

  // Phone preview: no preview divider row, all 4 lines shown.
  const html = renderG2DisplayHtml(vm);
  assert.equal(html.includes('border-top:1px dashed'), false);
  for (const line of vm.totalLines) {
    assert.ok(html.includes(line.text));
  }

  // Glasses payload gets exactly the 4 intact lines.
  const frame = formatGlassesFrame(vm);
  assert.equal(frame.split('\n').length, 4);
  assert.equal(squash(frame), squash(sentence));
});

test('paginateScript: a sentence longer than 4 lines splits at clause boundaries / whole words without ellipsis or mid-word cuts', () => {
  const clauseSentence =
    'The first clause explains the system design in detail, the second clause describes how every page is debounced with zero jitter, and the final clause promises that no sentence is ever sliced in the middle.';
  const clausePages = paginateScript(clauseSentence, 3);
  assert.ok(clausePages.length >= 2);
  for (const page of clausePages) {
    assert.ok(page.length <= 4);
    assert.equal(page.some((l) => l.includes('…')), false);
  }
  // Page 1 must end on a clause boundary (comma/semicolon/dash), not mid-phrase.
  assert.equal(clausePages[0][clausePages[0].length - 1].endsWith(','), true);
  assert.equal(squash(clausePages.flat().join(' ')), squash(clauseSentence));

  const noClause =
    'This single sentence has no punctuation at all and keeps going and going across many lines on the small glasses screen so the paginator has to move whole words onto the next page without ever cutting a word in half or adding an ellipsis anywhere';
  const pages = paginateScript(noClause, 3);
  assert.ok(pages.length >= 2);
  assert.equal(pages.some((p) => p.some((l) => l.includes('…'))), false);
  assert.equal(squash(pages.flat().join(' ')), squash(noClause));
  // No word was split across pages: every original word survives intact.
  const pageWords = new Set(pages.flat().flatMap((l) => l.split(/\s+/)));
  for (const word of noClause.split(/\s+/)) {
    assert.equal(pageWords.has(word), true, `word must remain whole: ${word}`);
  }
  for (const page of pages) {
    for (const line of page) {
      assert.ok(wrapText(line, { maxBudget: BUDGET }).length <= 1);
      assert.ok(line.length <= BUDGET, `line exceeds 36-char budget: "${line}"`);
    }
  }
});

test('PresentationScriptSession: sentence pages, preview line, page numbers and navigation', () => {
  const script = [
    'Good morning team and welcome to the JAVIS presentation.',
    'Today we introduce our minimal display teleprompter for Even G2 smart glasses.',
    'Thank you for joining our demonstration today.',
  ].join('\n');
  const session = new PresentationScriptSession(script);
  const first = session.getDisplayState('connected');

  assert.equal(first.pageNumber, 1);
  assert.equal(first.totalPages, session.getTotalPages());
  assert.ok(first.pageLines && first.pageLines.length >= 1 && first.pageLines.length <= 3);
  assert.ok(first.pageLines![0].startsWith('Good morning team'));
  // Preview line is the first line of the next page (dim preview of the next sentence).
  assert.equal(first.previewLine, session.getPages()[1][0]);
  assert.equal(session.nextPage(), true);
  const second = session.getDisplayState('connected');
  assert.equal(second.pageNumber, 2);
  assert.equal(session.prevPage(), true);
  assert.equal(session.getCurrentPageIndex(), 0);
});

test('renderPresentationNormal: legacy state (no pageLines) keeps 3 current + 1 preview behaviour', () => {
  const vm = renderPresentationNormal({
    mode: 'presentation',
    scriptLines: ['Line one.', 'Line two.', 'Line three.', 'Line four.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
  });
  assert.equal(vm.currentLines.length, 3);
  assert.equal(vm.previewLine?.text, 'Line four.');
  assert.equal(vm.totalLines.length, 4);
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
