import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getVisualWidth,
  isFullWidthChar,
  paginateScript,
  wrapText,
} from '../src/core/text-wrap.ts';

test('isFullWidthChar: distinguishes ASCII vs Hangul/CJK', () => {
  assert.equal(isFullWidthChar('a'), false);
  assert.equal(isFullWidthChar('Z'), false);
  assert.equal(isFullWidthChar('1'), false);
  assert.equal(isFullWidthChar(' '), false);

  assert.equal(isFullWidthChar('한'), true);
  assert.equal(isFullWidthChar('글'), true);
  assert.equal(isFullWidthChar('あ'), true);
  assert.equal(isFullWidthChar('文'), true);
});

test('getVisualWidth: counts ASCII as 1.0 and Hangul as 1.8', () => {
  assert.equal(getVisualWidth('hello'), 5);
  // '안녕' = 2 * 1.8 = 3.6
  assert.equal(Math.round(getVisualWidth('안녕') * 10) / 10, 3.6);
});

test('wrapText: wraps English sentences around 34~38 characters per line', () => {
  const sentence =
    'Today we are presenting our architectural model for Even G2 smart glasses and how low-latency assistants transform workflows.';
  const lines = wrapText(sentence, { maxBudget: 36 });

  assert.ok(lines.length >= 3);
  for (const line of lines) {
    const width = getVisualWidth(line);
    assert.ok(
      width <= 38,
      `Line width ${width} should not exceed 38 characters: "${line}"`
    );
  }
});

test('wrapText: wraps Korean sentences around 18~22 characters per line', () => {
  const koreanSentence =
    '오늘 우리는 이븐 리얼리티스 스마트 글래스를 위한 새로운 발표 보조 모델과 실시간 대화 어시스턴트를 소개합니다.';
  const lines = wrapText(koreanSentence, { maxBudget: 36 });

  assert.ok(lines.length >= 2);
  for (const line of lines) {
    const hangulCount = [...line].filter(isFullWidthChar).length;
    // 18~22 characters per line requirement
    assert.ok(
      hangulCount <= 22,
      `Hangul count ${hangulCount} exceeds 22 chars: "${line}"`
    );
  }
});

test('wrapText: handles long words without spaces by breaking gracefully', () => {
  const longWord = 'SupercalifragilisticexpialidociousAndEvenLongerWithoutAnyWhitespace';
  const lines = wrapText(longWord, { maxBudget: 36 });

  assert.ok(lines.length >= 2);
  for (const line of lines) {
    assert.ok(getVisualWidth(line) <= 36);
  }
});

test('wrapText: exact fit within maxLines does NOT add a premature ellipsis; overflow does', () => {
  // Fits on exactly 1 line -> returned untouched.
  assert.deepEqual(
    wrapText('hello world', { maxBudget: 11, maxLines: 1, truncateWithEllipsis: true }),
    ['hello world']
  );

  // Fits on exactly 2 lines -> no ellipsis.
  assert.deepEqual(
    wrapText('hello world foo', { maxBudget: 11, maxLines: 2, truncateWithEllipsis: true }),
    ['hello world', 'foo']
  );

  // Needs a 3rd line -> line 2 gets the ellipsis.
  const over = wrapText('hello world foo bar bazz', {
    maxBudget: 11,
    maxLines: 2,
    truncateWithEllipsis: true,
  });
  assert.equal(over.length, 2);
  assert.equal(over[0], 'hello world');
  assert.ok(over[1].endsWith('…'));
});

test('paginateScript: v0.1.4 groups 4 complete sentences per page without slicing', () => {
  const sentences = [
    'Line 1 of our presentation slide.',
    'Line 2 detailing system core.',
    'Line 3 explaining user benefits.',
    'Line 4 demonstrating demo run.',
    'Line 5 concluding the remarks.',
    'Line 6 of the next page.',
    'Line 7 keeping the rhythm.',
    'Line 8 closing the topic.',
    'Line 9 the very last sentence.',
  ];
  const script = sentences.join('\n');

  const pages = paginateScript(script);
  assert.equal(pages.length, 3);
  assert.deepEqual(pages[0], sentences.slice(0, 4));
  assert.deepEqual(pages[1], sentences.slice(4, 8));
  assert.deepEqual(pages[2], sentences.slice(8));
  // Nothing is wrapped, sliced or ellipsized.
  for (const page of pages) {
    for (const sentence of page) {
      assert.equal(sentences.includes(sentence), true);
      assert.equal(sentence.includes('…'), false);
    }
  }

  // A 15-sentence script → 4 + 4 + 4 + 3.
  const fifteen = Array.from({ length: 15 }, (_, i) => `Sentence ${i + 1}.`).join(' ');
  assert.deepEqual(
    paginateScript(fifteen).map((p) => p.length),
    [4, 4, 4, 3]
  );
});
