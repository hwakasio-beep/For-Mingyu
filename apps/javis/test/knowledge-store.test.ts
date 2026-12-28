import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KNOWLEDGE_SNIPPET_CHARS,
  KnowledgeStore,
  MAX_KNOWLEDGE_FILES,
  MAX_KNOWLEDGE_TOTAL_CHARS,
  formatCharCount,
  formatKnowledgeLoadedStatus,
  resolveKnowledgeContext,
} from '../src/core/knowledge-store.ts';
import { MAX_SCRIPT_FILE_BYTES } from '../src/core/script-loader.ts';

test('knowledge-store: adds multiple files, lists metadata, and sums total chars', () => {
  const store = new KnowledgeStore();
  const first = 'Hello world';
  const second = '# 제목\n\n내용';

  const r1 = store.addFile('a.txt', first.length, 'text/plain', first);
  const r2 = store.addFile('notes.md', second.length, '', second);

  assert.equal(r1.ok, true);
  assert.deepEqual(r1.entry, { name: 'a.txt', charCount: first.length });
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.entry, { name: 'notes.md', charCount: second.length });
  assert.deepEqual(store.listFiles(), [
    { name: 'a.txt', charCount: first.length },
    { name: 'notes.md', charCount: second.length },
  ]);
  assert.equal(store.totalChars(), first.length + second.length);
  assert.equal(store.fileCount, 2);
});

test('knowledge-store: normalizes BOM/CRLF and re-uploading the same filename replaces it', () => {
  const store = new KnowledgeStore();
  const oldContent = '\uFEFFold content\r\nline 2';
  store.addFile('notes.txt', oldContent.length, 'text/plain', oldContent);

  const newContent = 'new replacement content\nline 2';
  const result = store.addFile('notes.txt', newContent.length, 'text/plain', newContent);

  assert.equal(result.ok, true);
  assert.equal(store.listFiles().length, 1);
  assert.equal(store.listFiles()[0].name, 'notes.txt');
  assert.equal(store.listFiles()[0].charCount, newContent.length);
  assert.equal(store.totalChars(), newContent.length);

  const snippet = store.buildContextSnippet('');
  assert.ok(snippet.includes('new replacement content'));
  assert.equal(snippet.includes('old content'), false);
  assert.equal(snippet.includes('\r'), false);
  assert.equal(snippet.startsWith('\uFEFF'), false);
});

test('knowledge-store: removes a single file and clears all files', () => {
  const store = new KnowledgeStore();
  store.addFile('a.txt', 5, 'text/plain', 'alpha');
  store.addFile('b.md', 4, '', 'beta');

  assert.equal(store.removeFile('missing.txt'), false);
  assert.equal(store.removeFile('a.txt'), true);
  assert.deepEqual(store.listFiles(), [{ name: 'b.md', charCount: 4 }]);
  assert.equal(store.totalChars(), 4);

  store.clear();
  assert.deepEqual(store.listFiles(), []);
  assert.equal(store.totalChars(), 0);
  assert.equal(store.removeFile('b.md'), false);
});

test('knowledge-store: rejects unsupported extension (.pdf), empty file, and >1MB content', () => {
  const store = new KnowledgeStore();

  const pdf = store.addFile('deck.pdf', 11, 'application/pdf', '%PDF-1.7 ok');
  assert.equal(pdf.ok, false);
  assert.match(pdf.error ?? '', /지원하지 않는 파일 형식/);

  const empty = store.addFile('empty.txt', 6, 'text/plain', '  \n\r\n ');
  assert.equal(empty.ok, false);
  assert.match(empty.error ?? '', /비어 있습니다/);

  const oversizedMeta = store.addFile(
    'huge.txt',
    MAX_SCRIPT_FILE_BYTES + 1,
    'text/plain',
    'x'
  );
  assert.equal(oversizedMeta.ok, false);
  assert.match(oversizedMeta.error ?? '', /너무 큽니다/);

  // UTF-8 content guard fires even when metadata size is missing.
  const oversizedContent = store.addFile(
    'huge.txt',
    undefined,
    'text/plain',
    'a'.repeat(MAX_SCRIPT_FILE_BYTES + 1)
  );
  assert.equal(oversizedContent.ok, false);
  assert.match(oversizedContent.error ?? '', /너무 큽니다/);

  assert.equal(store.listFiles().length, 0);
});

test('knowledge-store: enforces the 10-file cap but still allows replacing an existing name', () => {
  const store = new KnowledgeStore();

  for (let i = 1; i <= MAX_KNOWLEDGE_FILES; i++) {
    const result = store.addFile(`file${i}.txt`, 4, 'text/plain', `doc${i}`);
    assert.equal(result.ok, true);
  }
  assert.equal(store.listFiles().length, MAX_KNOWLEDGE_FILES);

  const eleventh = store.addFile('file11.txt', 5, 'text/plain', 'doc11');
  assert.equal(eleventh.ok, false);
  assert.match(eleventh.error ?? '', /최대 10개/);
  assert.equal(store.listFiles().length, MAX_KNOWLEDGE_FILES);

  // Re-uploading an existing filename at the cap replaces it instead of adding.
  const replaced = store.addFile('file1.txt', 8, 'text/plain', 'replaced');
  assert.equal(replaced.ok, true);
  assert.equal(store.listFiles().length, MAX_KNOWLEDGE_FILES);
  assert.ok(store.buildContextSnippet('').includes('replaced'));
});

test('knowledge-store: enforces the 120,000-char combined cap and keeps previous state on rejection', () => {
  const store = new KnowledgeStore();
  const seventyK = 'a'.repeat(70000);
  const sixtyK = 'b'.repeat(60000);
  const fiftyK = 'c'.repeat(50000);

  assert.equal(store.addFile('a.txt', seventyK.length, 'text/plain', seventyK).ok, true);
  assert.equal(store.totalChars(), 70000);

  const rejected = store.addFile('b.txt', sixtyK.length, 'text/plain', sixtyK);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error ?? '', /합쳐서 최대 120,000자/);
  assert.deepEqual(store.listFiles(), [{ name: 'a.txt', charCount: 70000 }]);
  assert.equal(store.totalChars(), 70000);

  const atCap = store.addFile('b.txt', fiftyK.length, 'text/plain', fiftyK);
  assert.equal(atCap.ok, true);
  assert.equal(store.totalChars(), MAX_KNOWLEDGE_TOTAL_CHARS);
  assert.equal(store.listFiles().length, 2);

  // Replacing with a larger file that exceeds the combined cap is rejected,
  // leaving the earlier content untouched.
  const overOnReplace = store.addFile(
    'a.txt',
    70001,
    'text/plain',
    'a'.repeat(70001)
  );
  assert.equal(overOnReplace.ok, false);
  assert.match(overOnReplace.error ?? '', /합쳐서 최대/);
  assert.equal(store.totalChars(), MAX_KNOWLEDGE_TOTAL_CHARS);
  assert.equal(store.listFiles()[0].charCount, 70000);
});

test('buildContextSnippet: returns empty string when no files are loaded', () => {
  const store = new KnowledgeStore();
  assert.equal(store.buildContextSnippet('anything'), '');
});

test('buildContextSnippet: returns all files concatenated with headers when small enough', () => {
  const store = new KnowledgeStore();
  store.addFile('a.txt', 10, 'text/plain', 'Alpha line');
  store.addFile('b.md', 9, '', 'Beta line');

  const snippet = store.buildContextSnippet('unrelated query');
  assert.equal(
    snippet,
    '=== a.txt ===\nAlpha line\n\n=== b.md ===\nBeta line'
  );
  assert.ok(snippet.length <= DEFAULT_KNOWLEDGE_SNIPPET_CHARS);
});

test('buildContextSnippet: scores and selects only relevant English-keyword chunks when large', () => {
  const store = new KnowledgeStore();
  const fillerBody =
    'This section covers routine administrative procedures and general office guidance. '.repeat(6);
  const content = [
    `Section A\n${fillerBody} MARKER_SECTION_A`,
    `Section B\n${fillerBody} MARKER_SECTION_B`,
    `Section C\nThe 2027 budget for the Cheongju plant is 4.2 billion won. MARKER_BUDGET`,
    `Section D\n${fillerBody} MARKER_SECTION_D`,
    `Section E\n${fillerBody} MARKER_SECTION_E`,
    `Section F\n${fillerBody} MARKER_SECTION_F`,
    `Section G\n${fillerBody} MARKER_SECTION_G`,
  ].join('\n\n');

  store.addFile('handbook.md', content.length, '', content);

  // Larger than maxChars -> must go through chunk scoring.
  const snippet = store.buildContextSnippet('What is the Cheongju plant budget?', 700);

  assert.ok(snippet.length <= 700);
  assert.ok(snippet.includes('Cheongju plant'));
  assert.ok(snippet.includes('4.2 billion won'));
  assert.ok(snippet.includes('=== handbook.md ==='));
  assert.equal(snippet.includes('MARKER_SECTION_A'), false);
  assert.equal(snippet.includes('MARKER_SECTION_G'), false);
});

test('buildContextSnippet: Korean keywords match with particle-tolerant bigram scoring', () => {
  const store = new KnowledgeStore();
  const fillerBody =
    '이 문서는 일반 사무 절차와 공통 행정 안내를 다루는 반복 설명 구간입니다. '.repeat(12);
  const content = [
    `첫째 구역\n${fillerBody} 표식_첫째`,
    `둘째 구역\n${fillerBody} 표식_둘째`,
    `셋째 구역\n청주 공장의 2027년 예산은 42억 원입니다. 표식_예산`,
    `넷째 구역\n${fillerBody} 표식_넷째`,
    `다섯째 구역\n${fillerBody} 표식_다섯째`,
  ].join('\n\n');

  store.addFile('사내규정.txt', content.length, 'text/plain', content);

  const snippet = store.buildContextSnippet('청주 공장 예산 알려줘', 700);

  assert.ok(snippet.length <= 700);
  assert.ok(snippet.includes('청주 공장의 2027년 예산은 42억 원입니다.'));
  assert.ok(snippet.includes('표식_예산'));
  assert.equal(snippet.includes('표식_첫째'), false);
  assert.equal(snippet.includes('표식_다섯째'), false);
});

test('buildContextSnippet: respects maxChars cap even when a single chunk is larger', () => {
  const store = new KnowledgeStore();
  const longLine = 'x'.repeat(3000);
  store.addFile('big.txt', longLine.length, 'text/plain', longLine);

  const snippet = store.buildContextSnippet('x', 200);
  assert.ok(snippet.length <= 200);
  assert.ok(snippet.startsWith('=== big.txt ===\n'));
});

test('buildContextSnippet: falls back to leading chunks when no keyword matches', () => {
  const store = new KnowledgeStore();
  const fillerBody =
    'General office guidance repeated for length and padding purposes only. '.repeat(6);
  const content = [
    `Chapter One\n${fillerBody} FIRST_CHAPTER_MARKER`,
    `Chapter Two\n${fillerBody} SECOND_CHAPTER_MARKER`,
    `Chapter Three\n${fillerBody} THIRD_CHAPTER_MARKER`,
  ].join('\n\n');
  store.addFile('long.md', content.length, '', content);

  const snippet = store.buildContextSnippet('zzzz qqqq', 500);
  assert.ok(snippet.length > 0);
  assert.ok(snippet.length <= 500);
  assert.ok(snippet.includes('FIRST_CHAPTER_MARKER'));
});

test('knowledge-store: helper formatters and resolveKnowledgeContext', () => {
  assert.equal(formatCharCount(12430), '12,430');
  assert.equal(formatCharCount(0), '0');
  assert.equal(
    formatKnowledgeLoadedStatus(2, 3, 12430),
    '불러옴: 2개 파일 추가 (총 3개 · 12,430자)'
  );

  assert.equal(resolveKnowledgeContext(undefined, 'q'), undefined);

  const store = new KnowledgeStore();
  assert.equal(resolveKnowledgeContext(store, 'q'), undefined);

  store.addFile('a.txt', 5, 'text/plain', 'alpha');
  assert.equal(resolveKnowledgeContext(store, 'alpha'), '=== a.txt ===\nalpha');

  const broken = {
    buildContextSnippet: () => {
      throw new Error('boom');
    },
  };
  assert.equal(resolveKnowledgeContext(broken, 'q'), undefined);
});
