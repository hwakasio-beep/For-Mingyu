import test from 'node:test';
import assert from 'node:assert/strict';
import { SentenceAccumulator, type SentenceUpdate } from '../src/core/sentence-buffer.ts';
import {
  TRANSLATION_PENDING_TEXT,
  renderConversation,
} from '../src/core/display-model.ts';
import { updatePairRollingLines, type RollingLine } from '../src/ui/rolling-lines.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import { formatGlassesFrame } from '../src/display/g2-glasses-bridge.ts';
import { DeepgramSttClient } from '../src/stt/deepgram-client.ts';
import type { ConversationDisplayState, TranslationStatus } from '../src/types/display.ts';
import type { SttTranscriptEvent } from '../src/stt/types.ts';

function squash(text: string): string {
  return text.replace(/\s+/g, '');
}

const HANGUL = /[가-힣]/;
const LATIN = /[A-Za-z]/;

function statusFor(update: SentenceUpdate): TranslationStatus {
  if (!update.original) return 'idle';
  if (update.translationPending || !update.translation || !update.isComplete) return 'pending';
  return 'ready';
}

/** Mirrors companion-view: semantic slots + fixed order render. */
function stateFor(
  update: SentenceUpdate,
  answerSlots: string[] = ['', '']
): ConversationDisplayState {
  return {
    mode: 'conversation',
    originalLine: update.original,
    translationLine: update.translation,
    translationStatus: statusFor(update),
    answerSlots,
    connectionStatus: 'connected',
  };
}

test('Fix #1: TOP is ALWAYS original and BOTTOM is ALWAYS Korean across 6+ utterances, including interim-before-translation', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });
  let previousKorean = '';

  for (let i = 1; i <= 7; i += 1) {
    const seg = i - 1;
    const original = `Utterance number ${i} is now complete and visible.`;
    const translation = `문장 번호 ${i}번이 안경 화면 위에 완전하게 표시되었습니다.`;

    // 1) Interim original arrives BEFORE its translation is ready.
    const interim = buffer.push({
      text: `Utterance number ${i} is now`,
      isFinal: false,
      segmentIndex: seg,
    });
    const interimVm = renderConversation(stateFor(interim));

    assert.equal(interimVm.type, 'conversation');
    assert.equal(interimVm.totalLines.length, 4);
    // TOP (0–1): the new English original.
    const topText = interimVm.originalLines.map((l) => l.text).join(' ');
    assert.ok(squash(topText).includes(squash(`Utterance number ${i} is now`)));
    assert.equal(HANGUL.test(topText), false, 'Korean must never appear on the top lines');
    // BOTTOM (2–3): 번역 중… (pending placeholder), never the old Korean above the new English.
    const bottomText = interimVm.translationLines.map((l) => l.text).join(' ');
    assert.equal(bottomText.includes(TRANSLATION_PENDING_TEXT), true);
    assert.equal(LATIN.test(bottomText), false);
    if (previousKorean) {
      assert.equal(bottomText.includes(previousKorean), false);
    }
    assert.equal(interimVm.totalLines[2].text + interimVm.totalLines[3].text !== '', true);

    // Phone preview + glasses payload keep the exact same order.
    const html = renderG2DisplayHtml(interimVm);
    assert.ok(html.indexOf('Utterance number') < html.indexOf(TRANSLATION_PENDING_TEXT));
    const interimFrame = formatGlassesFrame(interimVm).split('\n');
    assert.equal(interimFrame.length, 4);
    assert.equal(LATIN.test(interimFrame[0] + interimFrame[1]), true);
    assert.equal(interimFrame[2].includes(TRANSLATION_PENDING_TEXT), true);
    assert.equal(LATIN.test(interimFrame[2] + interimFrame[3]), false);

    // 2) Final original + Korean translation arrive together.
    const finalUpdate = buffer.push({
      text: original,
      translation,
      isFinal: true,
      segmentIndex: seg,
    });
    assert.equal(finalUpdate.sentenceFinalized, true);
    const vm = renderConversation(stateFor(finalUpdate));

    assert.equal(vm.totalLines.length, 4);
    // Lines 0–1 = original.
    assert.equal(squash(vm.originalLines.map((l) => l.text).join(' ')), squash(original));
    assert.equal(vm.originalLines.every((l) => HANGUL.test(l.text) === false), true);
    // Lines 2–3 = translation.
    assert.equal(squash(vm.translationLines.map((l) => l.text).join(' ')), squash(translation));
    assert.equal(vm.translationLines.every((l) => LATIN.test(l.text) === false), true);
    assert.equal(vm.translationLines[0].tone, 'final');

    // Preview HTML: original appears before translation.
    const finalHtml = renderG2DisplayHtml(vm);
    assert.ok(finalHtml.indexOf('Utterance number') < finalHtml.indexOf('문장 번호'));

    // Glasses payload: lines 0–1 English, lines 2–3 Korean.
    const frame = formatGlassesFrame(vm).split('\n');
    assert.equal(frame.length, 4);
    assert.equal(squash(frame[0] + ' ' + frame[1]), squash(original));
    assert.equal(squash(frame[2] + ' ' + frame[3]), squash(translation));
    assert.equal(frame[2].includes(TRANSLATION_PENDING_TEXT), false);

    previousKorean = translation;
  }
});

test('Fix #1: updatePairRollingLines pair helper keeps [original, translation] invariant and never promotes old Korean', () => {
  let pair: RollingLine[] = [];
  let lastKorean = '';

  for (let i = 1; i <= 6; i += 1) {
    const original = `Question number ${i}?`;
    const translation = `질문 ${i}번입니다.`;

    // Original arrives first, translation pending.
    pair = updatePairRollingLines(pair, { original, isFinal: false });
    assert.equal(pair[0].text, original);
    assert.equal(pair[1].text, TRANSLATION_PENDING_TEXT);
    if (lastKorean) {
      assert.equal(pair[1].text.includes(lastKorean), false, 'old Korean never moves into the bottom pair slot');
      assert.equal(pair[0].text.includes(lastKorean), false, 'old Korean never occupies slot 0');
    }

    // Translation arrives.
    pair = updatePairRollingLines(pair, { original, translation, isFinal: true });
    assert.deepEqual(pair, [
      { text: original, tone: 'interim' },
      { text: translation, tone: 'final' },
    ]);
    lastKorean = translation;
  }
});

test('Fix #2: consecutive short finalized chunks merge into ONE full sentence without erasing earlier words', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });

  const u1 = buffer.push({ text: 'We are', isFinal: true, translation: '우리는', segmentIndex: 0 });
  assert.equal(u1.original, 'We are');
  assert.equal(u1.sentenceFinalized, false);
  assert.ok(u1.original.length >= 6, 'never just a 1–3 word flicker');

  const u2 = buffer.push({
    text: 'shipping the new',
    isFinal: true,
    translation: '새로운',
    segmentIndex: 1,
  });
  assert.equal(u2.original, 'We are shipping the new', 'earlier finalized words are preserved');
  assert.equal(u2.sentenceFinalized, false);

  const u3 = buffer.push({
    text: 'version this week.',
    isFinal: true,
    translation: '버전을 이번 주에 출시합니다.',
    segmentIndex: 2,
  });
  assert.equal(u3.sentenceFinalized, true);
  assert.equal(u3.original, 'We are shipping the new version this week.');
  assert.equal(u3.finalizedOriginal, 'We are shipping the new version this week.');
  assert.equal(u3.translation, '우리는 새로운 버전을 이번 주에 출시합니다.');
  assert.equal(u3.isComplete, true);
  assert.equal(u3.translationPending, false);

  const vm = renderConversation(stateFor(u3));
  assert.equal(squash(vm.originalLines.map((l) => l.text).join(' ')), squash(u3.original));
  assert.equal(squash(vm.translationLines.map((l) => l.text).join(' ')), squash(u3.translation));
});

test('Fix #2: streaming interim words accumulate onto the running sentence without erasing earlier words', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });

  buffer.push({ text: 'Good', isFinal: false, segmentIndex: 0 });
  buffer.push({ text: 'Good morning', isFinal: false, segmentIndex: 0 });
  const mid = buffer.push({ text: 'Good morning everyone', isFinal: false, segmentIndex: 0 });
  assert.equal(mid.original, 'Good morning everyone');

  // Soniox interim frame also carries a provisional Korean translation snapshot.
  const withTranslation = buffer.push({
    text: 'Good morning everyone',
    translation: '좋은 아침입니다 여러분',
    isFinal: false,
    segmentIndex: 0,
  });
  assert.equal(withTranslation.original, 'Good morning everyone');
  assert.equal(withTranslation.translation, '좋은 아침입니다 여러분');
  assert.equal(withTranslation.sentenceFinalized, false);

  const final = buffer.push({
    text: 'Good morning everyone.',
    translation: '좋은 아침입니다, 여러분.',
    isFinal: true,
    segmentIndex: 0,
  });
  assert.equal(final.sentenceFinalized, true);
  assert.equal(final.original, 'Good morning everyone.');
  assert.equal(final.translation, '좋은 아침입니다, 여러분.');

  // The completed sentence + Korean stay anchored on the screen until the next sentence starts.
  const idle = buffer.push({ text: '', isFinal: false });
  assert.equal(idle.original, 'Good morning everyone.');
  assert.equal(idle.translation, '좋은 아침입니다, 여러분.');

  // When the next sentence starts, the old Korean is NEVER pushed to the top.
  const next = buffer.push({ text: 'Next topic', isFinal: false, segmentIndex: 1 });
  const nextVm = renderConversation(stateFor(next));
  assert.ok(nextVm.originalLines[0].text.includes('Next topic'));
  assert.equal(HANGUL.test(nextVm.originalLines.map((l) => l.text).join(' ')), false);
  assert.equal(nextVm.translationLines[0].text, TRANSLATION_PENDING_TEXT);
});

test('Fix #2: unpunctuated chunks close at the ~2-line full-sentence cap and roll to a new sentence', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });

  const f1 = buffer.push({ text: 'The team reviewed the', isFinal: true, segmentIndex: 0 });
  assert.equal(f1.sentenceFinalized, false);

  const f2 = buffer.push({ text: 'entire design document', isFinal: true, segmentIndex: 1 });
  assert.equal(f2.sentenceFinalized, true, 'two lines reached → sentence cap closes the sentence');
  assert.equal(f2.finalizedOriginal, 'The team reviewed the entire design document');
  assert.ok(f2.original.length >= 40);

  const f3 = buffer.push({ text: 'and approved it yesterday.', isFinal: true, segmentIndex: 2 });
  assert.equal(f3.sentenceFinalized, true);
  assert.equal(f3.finalizedOriginal, 'and approved it yesterday.');
  assert.equal(f3.original, 'and approved it yesterday.', 'a new sentence starts after the cap roll');
  assert.equal(f3.original.includes('The team'), false);
});

test('Fix #2: Deepgram-style late translation (older segment final arriving after the next segment interim) attaches to the right chunk', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });

  // Segment 0 interim grows.
  buffer.push({ text: 'We have', isFinal: false, segmentIndex: 0 });
  // Segment 1 interim arrives while segment 0 final translation is still in flight.
  const mid = buffer.push({ text: 'decided to move', isFinal: false, segmentIndex: 1 });
  assert.equal(
    mid.original,
    'We have decided to move',
    'earlier segment words stay visible while the next segment streams'
  );

  // Late final for segment 0 with its Korean translation.
  const lateFinal = buffer.push({
    text: 'We have',
    translation: '우리는',
    isFinal: true,
    segmentIndex: 0,
  });
  assert.equal(lateFinal.original, 'We have decided to move');
  assert.equal(lateFinal.translation, '우리는');
  assert.equal(lateFinal.translationPending, true, 'segment 1 translation still pending');
  assert.equal(lateFinal.sentenceFinalized, false);

  // Segment 1 finalizes with punctuation and translation → whole sentence completes.
  const final = buffer.push({
    text: 'decided to move to Seoul.',
    translation: '서울로 이사하기로 했습니다.',
    isFinal: true,
    segmentIndex: 1,
  });
  assert.equal(final.sentenceFinalized, true);
  assert.equal(final.original, 'We have decided to move to Seoul.');
  assert.equal(final.translation, '우리는 서울로 이사하기로 했습니다.');
});

test('Fix #1: with suggested replies active the fixed grid is line0 original, line1 translation, lines2–3 answers', () => {
  const base = {
    mode: 'conversation' as const,
    originalLine: 'Did you finish the review?',
    translationLine: '리뷰 끝냈어요?',
    translationStatus: 'ready' as const,
    answerSlots: ['Yes, I did.', 'Still working.'],
    connectionStatus: 'connected' as const,
  };
  const vm = renderConversation(base);
  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.totalLines[0].text, 'Did you finish the review?');
  assert.equal(vm.totalLines[1].text, '리뷰 끝냈어요?');
  assert.equal(vm.totalLines[2].text, 'Yes, I did.');
  assert.equal(vm.totalLines[3].text, 'Still working.');
  assert.equal(vm.originalLines.length, 1);
  assert.equal(vm.translationLines.length, 1);
  assert.equal(vm.answerSlots.length, 2);

  // Answer order/tone preserved; phone preview and glasses frame keep the same order.
  assert.equal(vm.answerSlots[0].tone, 'accent');
  assert.equal(vm.answerSlots[1].tone, 'primary');
  const html = renderG2DisplayHtml(vm);
  assert.ok(html.indexOf('Did you finish the review?') < html.indexOf('리뷰 끝냈어요?'));
  assert.ok(html.indexOf('리뷰 끝냈어요?') < html.indexOf('Yes, I did.'));
  assert.ok(html.indexOf('Yes, I did.') < html.indexOf('Still working.'));
  const frame = formatGlassesFrame(vm).split('\n');
  assert.deepEqual(frame, ['Did you finish the review?', '리뷰 끝냈어요?', 'Yes, I did.', 'Still working.']);

  // Pending translation with suggestions: line 1 shows 번역 중…, answers keep lines 2–3.
  const pendingVm = renderConversation({
    ...base,
    originalLine: 'Are you joining us?',
    translationLine: '',
    translationStatus: 'pending',
  });
  assert.equal(pendingVm.totalLines[0].text, 'Are you joining us?');
  assert.equal(pendingVm.totalLines[1].text, TRANSLATION_PENDING_TEXT);
  assert.equal(pendingVm.totalLines[2].text, 'Yes, I did.');
  assert.equal(pendingVm.totalLines[3].text, 'Still working.');
});

test('Fix #2/#3: an overflowing multi-sentence chunk rolls over at a complete sentence boundary (never mid-sentence)', () => {
  const buffer = new SentenceAccumulator({ maxLines: 2 });
  const update = buffer.push({
    text:
      'We shipped it. The new version includes a full sentence buffer that keeps every word visible on the glasses screen.',
    translation: '출시했습니다. 새 버전에는 문장 버퍼가 포함됩니다.',
    isFinal: true,
    segmentIndex: 0,
  });

  assert.equal(update.sentenceFinalized, true);
  assert.equal(update.finalizedOriginal, 'We shipped it.', 'the closed block ends on a complete sentence');
  assert.equal(
    update.original,
    'The new version includes a full sentence buffer that keeps every word visible on the glasses screen.',
    'the remaining complete sentence carries over to the new top block'
  );
  assert.equal(update.original.startsWith('The new version'), true);
});

test('Fix #2: Deepgram client does not drop a pending final translation when the next segment interim arrives', async () => {
  class MockWs {
    public readyState = 1;
    public listeners: Record<string, Array<(e?: any) => void>> = {};
    public addEventListener(ev: string, cb: (e?: any) => void): void {
      (this.listeners[ev] ||= []).push(cb);
    }
    public removeEventListener(): void {}
    public send(): void {}
    public close(): void {
      this.readyState = 3;
      this.emit('close', { code: 1000 });
    }
    public emit(ev: string, data?: any): void {
      for (const cb of this.listeners[ev] || []) cb(data);
    }
  }

  let ws: MockWs | null = null;
  class MockDeepgramWs extends MockWs {
    constructor() {
      super();
      ws = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const transcripts: SttTranscriptEvent[] = [];
  const client = new DeepgramSttClient({ webSocketClass: MockDeepgramWs as any });
  client.onTranscript((t) => transcripts.push(t));

  let resolveTranslation: (value: string) => void = () => {};
  client.setTranslationHook(
    () =>
      new Promise<string>((resolve) => {
        resolveTranslation = resolve;
      })
  );

  await client.connect({ apiKey: 'dg-key', mode: 'conversation' });

  ws!.emit('message', {
    data: JSON.stringify({
      is_final: false,
      channel: { alternatives: [{ transcript: 'We have' }] },
    }),
  });
  ws!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: { alternatives: [{ transcript: 'We have' }] },
    }),
  });
  // Next segment interim arrives BEFORE the translation hook resolves.
  ws!.emit('message', {
    data: JSON.stringify({
      is_final: false,
      channel: { alternatives: [{ transcript: 'decided to move' }] },
    }),
  });

  // The interim for segment 1 is emitted immediately (no added latency).
  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[1].text, 'decided to move');
  assert.equal(transcripts[1].isFinal, false);
  assert.equal(transcripts[1].segmentIndex, 1);

  resolveTranslation('우리는');
  await new Promise((r) => setTimeout(r, 10));

  const final = transcripts.find((t) => t.isFinal);
  assert.ok(final, 'final translation must NOT be dropped by the next interim');
  assert.equal(final!.text, 'We have');
  assert.equal(final!.translation, '우리는');
  assert.equal(final!.segmentIndex, 0);

  await client.disconnect();
});
