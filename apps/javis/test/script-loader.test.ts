import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SCRIPT_FILE_BYTES,
  checkScriptFileMeta,
  formatLoadedScriptStatus,
  normalizeScriptText,
  processScriptFile,
} from '../src/core/script-loader.ts';

test('script-loader: accepts .txt with UTF-8 BOM and normalizes CRLF/CR to LF', () => {
  const raw = '\uFEFFLine 1\r\nLine 2\rLine 3\r\n';
  const result = processScriptFile(
    { name: 'talk.txt', type: 'text/plain', size: raw.length },
    raw
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.fileName, 'talk.txt');
  assert.equal(result.content, 'Line 1\nLine 2\nLine 3\n');
  assert.ok(!result.content.includes('\r'));
  assert.ok(!result.content.startsWith('\uFEFF'));
});

test('script-loader: accepts .md by extension even when MIME type is empty', () => {
  const result = processScriptFile(
    { name: 'Keynote.MD', type: '', size: 20 },
    '\uFEFF# Title\r\n\r\nBody'
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.fileName, 'Keynote.MD');
  assert.equal(result.content, '# Title\n\nBody');
});

test('script-loader: accepts text/plain MIME type without a .txt/.md extension', () => {
  const result = processScriptFile(
    { name: 'notes', type: 'text/plain; charset=utf-8', size: 10 },
    'Hello\r\nworld'
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.content, 'Hello\nworld');
});

test('script-loader: accepts text/markdown MIME type', () => {
  const result = processScriptFile(
    { name: 'slides', type: 'text/markdown' },
    '## Slide'
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.content, '## Slide');
});

test('script-loader: rejects unsupported extension/MIME (e.g. .pdf) with a short Korean message', () => {
  const result = processScriptFile(
    { name: 'deck.pdf', type: 'application/pdf', size: 1024 },
    '%PDF-1.7 fake content'
  );

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, 'unsupported-type');
  assert.match(result.message, /지원하지 않는 파일 형식/);
});

test('script-loader: rejects files larger than 1 MB by metadata and by UTF-8 content bytes', () => {
  const oversizedMeta = checkScriptFileMeta({
    name: 'huge.txt',
    type: 'text/plain',
    size: MAX_SCRIPT_FILE_BYTES + 1,
  });
  assert.ok(oversizedMeta);
  assert.equal(oversizedMeta?.code, 'too-large');
  assert.match(oversizedMeta?.message ?? '', /너무 큽니다/);

  // Even without metadata size, multi-byte UTF-8 content over 1 MB is rejected.
  const koreanOverLimit = '가'.repeat(Math.ceil(MAX_SCRIPT_FILE_BYTES / 3) + 1);
  const result = processScriptFile(
    { name: 'huge.txt', type: 'text/plain' },
    koreanOverLimit
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, 'too-large');
});

test('script-loader: accepts content exactly at the 1 MB boundary', () => {
  const exactlyOneMb = 'a'.repeat(MAX_SCRIPT_FILE_BYTES);
  const result = processScriptFile(
    { name: 'limit.txt', type: 'text/plain', size: MAX_SCRIPT_FILE_BYTES },
    exactlyOneMb
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.byteLength, MAX_SCRIPT_FILE_BYTES);
});

test('script-loader: rejects empty, BOM-only, and whitespace-only files', () => {
  for (const raw of ['', '\uFEFF', '  \r\n\t\r\n  ']) {
    const result = processScriptFile(
      { name: 'empty.txt', type: 'text/plain', size: raw.length },
      raw
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'empty');
    assert.match(result.message, /비어 있습니다/);
  }
});

test('script-loader: normalizes line endings and formats the one-line status', () => {
  assert.equal(normalizeScriptText('\uFEFFa\r\nb\rc'), 'a\nb\nc');
  assert.equal(formatLoadedScriptStatus('script.txt', 12), '불러옴: script.txt (12페이지)');
  assert.equal(formatLoadedScriptStatus('script.txt', 0), '불러옴: script.txt (1페이지)');
});
