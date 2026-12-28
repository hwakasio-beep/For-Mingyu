import test from 'node:test';
import assert from 'node:assert/strict';
import { updateRollingLines, type RollingLine } from '../src/ui/rolling-lines.ts';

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
