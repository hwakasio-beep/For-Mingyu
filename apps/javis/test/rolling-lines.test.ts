import test from 'node:test';
import assert from 'node:assert/strict';
import {
  updatePairRollingLines,
  updateRollingLines,
  type RollingLine,
} from '../src/ui/rolling-lines.ts';

test('updateRollingLines: final1 -> interim2 -> final2 preserves final1 at line 0 (final) and puts final2 at line 1 (final)', () => {
  let lines: RollingLine[] = [];

  lines = updateRollingLines(lines, { text: 'final1', isFinal: true });
  assert.deepEqual(lines, [
    { text: '', tone: 'final' },
    { text: 'final1', tone: 'final' },
  ]);

  lines = updateRollingLines(lines, { text: 'interim2', isFinal: false });
  assert.deepEqual(lines, [
    { text: 'final1', tone: 'final' },
    { text: 'interim2', tone: 'interim' },
  ]);

  lines = updateRollingLines(lines, { text: 'final2', isFinal: true });
  assert.deepEqual(lines, [
    { text: 'final1', tone: 'final' },
    { text: 'final2', tone: 'final' },
  ]);
});

test('updateRollingLines: interim updates never overwrite the last finalized line', () => {
  let lines: RollingLine[] = [
    { text: 'first final', tone: 'final' },
    { text: 'second final', tone: 'final' },
  ];

  lines = updateRollingLines(lines, { text: 'interim a', isFinal: false });
  assert.deepEqual(lines, [
    { text: 'second final', tone: 'final' },
    { text: 'interim a', tone: 'interim' },
  ]);

  lines = updateRollingLines(lines, { text: 'interim ab', isFinal: false });
  assert.deepEqual(lines, [
    { text: 'second final', tone: 'final' },
    { text: 'interim ab', tone: 'interim' },
  ]);
});

test('updateRollingLines: interim text is never promoted to final tone', () => {
  const lines = updateRollingLines(
    [
      { text: 'waiting interim', tone: 'interim' },
      { text: 'another interim', tone: 'interim' },
    ],
    { text: 'first real final', isFinal: true }
  );

  assert.deepEqual(lines, [
    { text: '', tone: 'final' },
    { text: 'first real final', tone: 'final' },
  ]);
  assert.equal(lines.some((line) => line.tone === 'final' && line.text.includes('interim')), false);
});

test('updateRollingLines: empty updates leave the visible lines unchanged', () => {
  const current: RollingLine[] = [
    { text: 'final1', tone: 'final' },
    { text: 'interim2', tone: 'interim' },
  ];

  const lines = updateRollingLines(current, { text: '', isFinal: true });
  assert.deepEqual(lines, current);
});

test('updatePairRollingLines: final original + translation pair -> line 0 = original (dim), line 1 = translation (final)', () => {
  const lines = updatePairRollingLines([], {
    original: 'Good morning',
    translation: '좋은 아침입니다',
    isFinal: true,
  });

  assert.deepEqual(lines, [
    { text: 'Good morning', tone: 'interim' },
    { text: '좋은 아침입니다', tone: 'final' },
  ]);
  // Original stays dimmer than the bright finalized translation line.
  assert.equal(lines[0].tone, 'interim');
  assert.equal(lines[1].tone, 'final');
});

test('updatePairRollingLines: interim original + translation update -> both lines interim, then final promotes translation only', () => {
  let lines: RollingLine[] = [];

  lines = updatePairRollingLines(lines, {
    original: 'Good',
    translation: '좋은',
    isFinal: false,
  });
  assert.deepEqual(lines, [
    { text: 'Good', tone: 'interim' },
    { text: '좋은', tone: 'interim' },
  ]);

  lines = updatePairRollingLines(lines, {
    original: 'Good morning',
    translation: '좋은 아침',
    isFinal: false,
  });
  assert.deepEqual(lines, [
    { text: 'Good morning', tone: 'interim' },
    { text: '좋은 아침', tone: 'interim' },
  ]);

  lines = updatePairRollingLines(lines, {
    original: 'Good morning',
    translation: '좋은 아침입니다',
    isFinal: true,
  });
  assert.deepEqual(lines, [
    { text: 'Good morning', tone: 'interim' },
    { text: '좋은 아침입니다', tone: 'final' },
  ]);
});

test('updatePairRollingLines: original without translation keeps original on TOP and shows 번역 중… on BOTTOM (never flips)', () => {
  const current: RollingLine[] = [
    { text: 'first final', tone: 'final' },
    { text: 'second final', tone: 'final' },
  ];
  const pending = [
    { text: 'Gemini 키 필요', tone: 'interim' },
    { text: '번역 중…', tone: 'interim' },
  ];

  // Monolingual final update (e.g. guidance / English-only stream).
  assert.deepEqual(
    updatePairRollingLines(current, { original: 'Gemini 키 필요', isFinal: true }),
    pending
  );

  // Monolingual interim update.
  assert.deepEqual(
    updatePairRollingLines(current, { original: 'mono interim', isFinal: false }),
    [
      { text: 'mono interim', tone: 'interim' },
      { text: '번역 중…', tone: 'interim' },
    ]
  );

  // Blank translation counts as absent.
  assert.deepEqual(
    updatePairRollingLines(current, { original: 'mono final', translation: '   ', isFinal: true }),
    [
      { text: 'mono final', tone: 'interim' },
      { text: '번역 중…', tone: 'interim' },
    ]
  );

  // From an empty buffer the fallback still renders the text (never blank).
  assert.deepEqual(
    updatePairRollingLines([], { original: 'Gemini 키 필요', isFinal: true }),
    pending
  );

  // v0.1.3: an original-only interim frame for a NEW utterance must NEVER push
  // the old Korean translation up to line 0 above the new English original.
  const pair: RollingLine[] = [
    { text: 'Good morning', tone: 'interim' },
    { text: '좋은 아침입니다', tone: 'final' },
  ];
  const next = updatePairRollingLines(pair, { original: 'How are you', isFinal: false });
  assert.deepEqual(next, [
    { text: 'How are you', tone: 'interim' },
    { text: '번역 중…', tone: 'interim' },
  ]);
  assert.equal(next[0].text.includes('좋은'), false, 'old translation must never sit on top');
  assert.equal(next[1].text.includes('How are you'), false, 'new original must never sit on bottom');
});

test('updatePairRollingLines: empty update preserves the previous finalized pair', () => {
  const pair: RollingLine[] = [
    { text: 'Good morning', tone: 'interim' },
    { text: '좋은 아침입니다', tone: 'final' },
  ];

  assert.deepEqual(
    updatePairRollingLines(pair, { original: '', translation: '', isFinal: true }),
    pair
  );
  assert.deepEqual(
    updatePairRollingLines(pair, { original: '   ', translation: '  ', isFinal: false }),
    pair
  );

  // Even when called with fewer lines, empty updates normalize to two lines.
  assert.deepEqual(
    updatePairRollingLines([], { original: '', translation: '', isFinal: false }),
    [
      { text: '', tone: 'final' },
      { text: '', tone: 'final' },
    ]
  );
});
