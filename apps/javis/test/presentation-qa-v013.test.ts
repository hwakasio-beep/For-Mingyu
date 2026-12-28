import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE,
  PresentationQaManager,
} from '../src/core/presentation-qa-manager.ts';
import {
  renderPresentationQa,
} from '../src/core/display-model.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import { formatGlassesFrame } from '../src/display/g2-glasses-bridge.ts';
import { GeminiApiClient } from '../src/gemini/gemini-client.ts';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { G2GlassesDisplay } from '../src/display/g2-glasses-bridge.ts';
import type { PresentationDisplayState } from '../src/types/display.ts';

class FakeTimer {
  private _currentTime = 0;
  private _nextId = 1;
  private _timers = new Map<number, { callback: () => void; triggerTime: number }>();

  public setTimeout = (cb: () => void, ms: number): number => {
    const id = this._nextId++;
    this._timers.set(id, { callback: cb, triggerTime: this._currentTime + ms });
    return id;
  };

  public clearTimeout = (id: unknown): void => {
    if (typeof id === 'number') this._timers.delete(id);
  };

  public advanceTime(ms: number): void {
    this._currentTime += ms;
    const due: Array<{ id: number; callback: () => void }> = [];
    for (const [id, timer] of this._timers.entries()) {
      if (timer.triggerTime <= this._currentTime) due.push({ id, callback: timer.callback });
    }
    for (const item of due) {
      this._timers.delete(item.id);
      item.callback();
    }
  }
}

function qaState(koreanMeaning: string, recommendedAnswer: string): PresentationDisplayState {
  return {
    mode: 'presentation',
    scriptLines: ['Current script page line one.', 'Current script page line two.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Audience question?',
      koreanMeaning,
      recommendedAnswer,
    },
  };
}

test('Fix #5: streaming question fragments accumulate into ONE complete English sentence before Gemini is called', async () => {
  const questions: string[] = [];
  const mockGemini = {
    generatePresentationAnswer: async (q: string) => {
      questions.push(q);
      return {
        koreanMeaning: '로드맵에 대해 더 설명해 주시겠어요?',
        recommendedAnswer: 'We will ship in phases next year.',
        isGrounded: true,
      };
    },
    preloadPresentationScript: () => {},
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({ geminiClient: mockGemini });

  // Interim fragments never trigger.
  await manager.handleTranscript({ text: 'Can you tell', isFinal: false, segmentIndex: 0 });
  assert.equal(questions.length, 0);
  assert.equal(manager.isOverlayActive(), false);

  // Finalized chunk without sentence punctuation: still waiting (merged, no partial overlay).
  await manager.handleTranscript({ text: 'Can you tell us', isFinal: true, segmentIndex: 0 });
  assert.equal(questions.length, 0);
  assert.equal(manager.isOverlayActive(), false);

  await manager.handleTranscript({ text: 'more about', isFinal: true, segmentIndex: 1 });
  assert.equal(questions.length, 0);
  assert.equal(manager.isOverlayActive(), false);

  // Final chunk completes the question with `?` → ONE call with the FULL sentence.
  await manager.handleTranscript({ text: 'the roadmap?', isFinal: true, segmentIndex: 2 });
  assert.deepEqual(questions, ['Can you tell us more about the roadmap?']);
  assert.equal(manager.isOverlayActive(), true);
  assert.equal(manager.overlay?.questionText, 'Can you tell us more about the roadmap?');
  assert.equal(manager.overlay?.koreanMeaning, '로드맵에 대해 더 설명해 주시겠어요?');
  assert.equal(manager.overlay?.recommendedAnswer, 'We will ship in phases next year.');
});

test('Fix #5: interim-only and non-question statements never open the Q&A overlay', async () => {
  let calls = 0;
  const mockGemini = {
    generatePresentationAnswer: async () => {
      calls += 1;
      return { koreanMeaning: '질문', recommendedAnswer: 'Answer.', isGrounded: true };
    },
  } as unknown as GeminiApiClient;
  const manager = new PresentationQaManager({ geminiClient: mockGemini });

  await manager.handleTranscript({ text: 'What is this', isFinal: false });
  await manager.handleTranscript({ text: 'This is the conclusion of our talk.', isFinal: true });
  assert.equal(calls, 0);
  assert.equal(manager.isOverlayActive(), false);

  // After a reconnect the segment index restarts; a punctuated question also
  // works without a segmentIndex (snapshot mode).
  await manager.handleTranscript({ text: 'Is this slide interactive?', isFinal: true });
  assert.equal(calls, 1);
  assert.equal(manager.isOverlayActive(), true);
});

test('Fix #5: translation failure / English echo shows a clean error banner and never a broken or duplicated overlay', async () => {
  // 1) Provider reports translationFailed (e.g. Gemini fallback or echo guard).
  const banners: string[] = [];
  let overlayEvents = 0;
  const failedManager = new PresentationQaManager({
    geminiClient: {
      generatePresentationAnswer: async () => ({
        koreanMeaning: 'What is the price?',
        recommendedAnswer: 'It is cheap.',
        isGrounded: true,
        translationFailed: true,
      }),
    } as unknown as GeminiApiClient,
    onTranslationError: (msg) => banners.push(msg),
    onOverlayChange: (o) => {
      if (o) overlayEvents += 1;
    },
  });
  await failedManager.handleTranscript({ text: 'What is the price?', isFinal: true });
  assert.equal(failedManager.isOverlayActive(), false);
  assert.equal(overlayEvents, 0);
  assert.deepEqual(banners, [PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE]);
  assert.ok(banners[0].startsWith('번역 오류:'));

  // 2) Manager also catches an echoed English "translation" even if the flag is missing.
  const echoManager = new PresentationQaManager({
    geminiClient: {
      generatePresentationAnswer: async () => ({
        koreanMeaning: 'What is the price?',
        recommendedAnswer: 'It is cheap.',
        isGrounded: true,
      }),
    } as unknown as GeminiApiClient,
    onTranslationError: (msg) => banners.push(msg),
  });
  await echoManager.handleTranscript({ text: 'What is the price?', isFinal: true });
  assert.equal(echoManager.isOverlayActive(), false);
  assert.equal(banners.length, 2);

  // 3) A rejected Gemini call surfaces the clean banner (no crash, no overlay).
  const rejectManager = new PresentationQaManager({
    geminiClient: {
      generatePresentationAnswer: async () => {
        throw new Error('network down');
      },
    } as unknown as GeminiApiClient,
    onTranslationError: (msg) => banners.push(msg),
  });
  await rejectManager.handleTranscript({ text: 'What is the timeline?', isFinal: true });
  assert.equal(rejectManager.isOverlayActive(), false);
  assert.equal(banners.length, 3);
  assert.equal(banners[2], PRESENTATION_QA_TRANSLATION_ERROR_MESSAGE);
});

test('Fix #5 / Gemini client: echo guard flags koreanMeaning equal to the English question as translationFailed', async () => {
  const makeResponse = (koreanMeaning: string) => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  koreanMeaning,
                  isGrounded: true,
                  recommendedAnswer: 'It is 576 by 288.',
                }),
              },
            ],
          },
        },
      ],
    }),
  });

  const echoClient = new GeminiApiClient({
    apiKey: 'key',
    fetchFn: (async () => makeResponse('What is the resolution?')) as unknown as typeof fetch,
  });
  const echoed = await echoClient.generatePresentationAnswer('What is the resolution?');
  assert.equal(echoed.translationFailed, true);

  const okClient = new GeminiApiClient({
    apiKey: 'key',
    fetchFn: (async () => makeResponse('해상도는 무엇인가요?')) as unknown as typeof fetch,
  });
  const ok = await okClient.generatePresentationAnswer('What is the resolution?');
  assert.equal(ok.translationFailed, false);
});

test('Fix #5: Q. (Korean question) is ALWAYS on TOP and A. (English answer) ALWAYS on BOTTOM across 6+ varied overlays', () => {
  const cases = [
    {
      korean: '해상도는 무엇인가요?',
      answer: 'It is 576 by 288 monochrome OLED.',
    },
    {
      korean: '이 기능은 언제 출시되나요?',
      answer: 'It ships in phases next year with a beta first.',
    },
    {
      korean: '지연 시간은 얼마나 되나요?',
      answer: 'Under 800ms.',
    },
    {
      korean: '이 발표에서 소개한 글래스 디스플레이 해상도와 지연 시간 최적화 방식을 조금 더 구체적으로 설명해 주실 수 있을까요?',
      answer: 'Yes, end-to-end latency is under 800ms.',
    },
    {
      korean: '배터리 수명은 어느 정도이며 충전은 어떻게 하나요?',
      answer: 'It lasts a full day of meetings and charges in the case.',
    },
    {
      korean: '질문 감사합니다.',
      answer: 'Good question — let me follow up after the talk.',
    },
  ];

  for (const item of cases) {
    const vm = renderPresentationQa(qaState(item.korean, item.answer));
    assert.equal(vm.type, 'presentation-qa');
    assert.equal(vm.totalLines.length, 4);

    // Line 0 ALWAYS starts with Q.
    assert.ok(vm.totalLines[0].text.startsWith('Q. '), `Q must be first: ${JSON.stringify(vm.totalLines[0])}`);
    const firstAnswerIdx = vm.totalLines.findIndex((l) => l.text.startsWith('A. '));
    assert.ok(firstAnswerIdx >= 2, `A must begin on line 2 or 3, got ${firstAnswerIdx}`);
    // All Q lines come before all A lines (never swapped).
    for (let i = 0; i < firstAnswerIdx; i += 1) {
      assert.equal(vm.questionLines.includes(vm.totalLines[i]), true, 'lines before A belong to Q');
    }
    for (let i = firstAnswerIdx; i < 4; i += 1) {
      assert.equal(vm.answerLines.includes(vm.totalLines[i]), true, 'lines from A onward belong to A');
    }
    assert.equal(vm.questionLines.every((l) => l.tone === 'final'), true);
    assert.equal(vm.answerLines.every((l) => l.tone === 'accent'), true);
    assert.equal(vm.questionLines[vm.questionLines.length - 1].text.includes('A. '), false);
    assert.equal(vm.answerLines[0].text.startsWith('A. '), true);

    // Phone preview and glasses payload keep Q above A.
    const html = renderG2DisplayHtml(vm);
    assert.ok(html.indexOf('Q. ') < html.indexOf('A. '), 'preview must render Q above A');
    const frameLines = formatGlassesFrame(vm).split('\n');
    assert.equal(frameLines.length, 4);
    assert.ok(frameLines[0].startsWith('Q. '));
    assert.ok(frameLines.slice(2).join('\n').includes('A. '));
  }
});

test('Fix #5: long Q that fits 3 lines moves the answer to line 3 only (Q never leaves the top, A never leaves the bottom)', () => {
  const longQ =
    '이 발표에서 소개한 글래스 디스플레이 해상도와 지연 시간 최적화 방식을 조금 더 구체적으로 설명해 주실 수 있을까요?';
  const vm = renderPresentationQa(qaState(longQ, 'Yes, end-to-end latency is under 800ms.'));
  assert.equal(vm.questionLines.length, 3);
  assert.equal(vm.answerLines.length, 1);
  assert.equal(vm.totalLines[0].text.startsWith('Q. '), true);
  assert.equal(vm.totalLines[3].text.startsWith('A. '), true);
  assert.equal(vm.totalLines[3].tone, 'accent');
  assert.equal(vm.questionLines.some((l) => l.text.includes('…')), false, 'no mid-sentence ellipsis on Q');
});

test('Fix #5: Q&A display drops whole trailing sentences instead of truncating mid-sentence', () => {
  // Multi-sentence Korean translation where the second sentence cannot fit in 3 lines.
  const korean =
    '첫 번째 질문 문장은 여기서 완전히 끝납니다. 두 번째 문장은 아주 길어서 세 번째 줄과 네 번째 줄까지 넘쳐나고도 남을 만큼 길게 이어지는 추가 설명입니다 정말로.';
  const vm = renderPresentationQa(qaState(korean, 'First complete answer sentence. Second answer sentence that overflows the two bottom lines and cannot be shown fully.'));
  assert.equal(vm.totalLines.some((l) => l.text.includes('…')), false);
  const qText = vm.questionLines.map((l) => l.text).join(' ');
  assert.ok(qText.includes('첫 번째 질문 문장은 여기서 완전히 끝납니다.'));
  assert.equal(qText.includes('두 번째 문장은'), false);
  const aText = vm.answerLines.map((l) => l.text).join(' ');
  assert.ok(aText.includes('First complete answer sentence.'));
  assert.equal(aText.includes('Second answer sentence'), false);
});

// ---------------------------------------------------------------------------
// Companion-view integration: clean restore + error banner wiring
// ---------------------------------------------------------------------------

function createFakeDomContainer(): HTMLElement {
  const elements = new Map<string, any>();
  const container: any = {
    innerHTML: '',
    querySelector(selector: string) {
      if (!selector.startsWith('#')) return null;
      const id = selector.slice(1);
      if (!elements.has(id)) {
        const el: any = {
          id,
          style: {},
          textContent: '',
          value: '',
          files: [],
          innerHTML: '',
          scrollTop: 0,
          scrollHeight: 0,
          click: () => {},
          setAttribute: () => {},
          addEventListener: (event: string, cb: any) => {
            el[`on_${event}`] = cb;
          },
        };
        elements.set(id, el);
      }
      return elements.get(id);
    },
  };
  return container as HTMLElement;
}

const wait = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('Fix #5: after the overlay is dismissed (next button / 12s auto-hide) the EXACT intact presentation page returns without skipping', async () => {
  const container = createFakeDomContainer();
  const fakeTimer = new FakeTimer();
  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async () => ({
      koreanMeaning: '핵심 이점은 무엇인가요?',
      recommendedAnswer: 'It reduces jitter.',
      isGrounded: true,
    }),
  } as unknown as GeminiApiClient;

  // Inject a manager with controllable timers to exercise the 12s auto-hide.
  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
  });

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
    presentationQaManager: manager,
    glassesDisplay: new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 }),
  });

  const scriptSession = handle.getScriptSession()!;
  const preview = container.querySelector('#g2PreviewMount') as any;
  const pageBefore = preview.innerHTML;
  assert.ok(pageBefore.includes('Good morning team and welcome'));

  // Partial question fragments build one complete question → one overlay.
  await manager.handleTranscript({ text: 'What are', isFinal: false, segmentIndex: 0 });
  await manager.handleTranscript({ text: 'What are the main benefits?', isFinal: true, segmentIndex: 0 });
  assert.equal(manager.isOverlayActive(), true);
  assert.ok(preview.innerHTML.includes('Q. 핵심 이점은 무엇인가요?'));
  assert.ok(preview.innerHTML.indexOf('Q. ') < preview.innerHTML.indexOf('A. '));

  // 12s auto-hide → overlay closes, identical script page returns, page index unchanged.
  fakeTimer.advanceTime(12100);
  assert.equal(manager.isOverlayActive(), false);
  assert.equal(scriptSession.getCurrentPageIndex(), 0);
  assert.equal(preview.innerHTML, pageBefore, 'the exact intact page must come back');

  // Re-open and dismiss via the [다음] button: same exact page, no page skip.
  await manager.handleTranscript({ text: 'Can you explain the latency?', isFinal: true, segmentIndex: 1 });
  assert.equal(manager.isOverlayActive(), true);
  const btnNext = container.querySelector('#btnEyesFreeNext') as any;
  btnNext.on_click();
  assert.equal(manager.isOverlayActive(), false);
  assert.equal(scriptSession.getCurrentPageIndex(), 0, 'dismiss must not skip the current page');
  assert.equal(preview.innerHTML, pageBefore);

  // The following next (after debounce cooldown) advances exactly one page.
  await wait(300);
  btnNext.on_click();
  assert.equal(scriptSession.getCurrentPageIndex(), 1);

  handle.dispose();
});

test('Fix #5: companion-view shows the clean 번역 오류 banner when Q&A translation fails and keeps the script page', async () => {
  const container = createFakeDomContainer();
  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async () => ({
      koreanMeaning: 'What is the price?',
      recommendedAnswer: 'It is 99 dollars.',
      isGrounded: true,
      translationFailed: true,
    }),
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
    glassesDisplay: new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 }),
  });

  const preview = container.querySelector('#g2PreviewMount') as any;
  const pageBefore = preview.innerHTML;

  await handle.getPresentationQaManager()!.handleTranscript({
    text: 'What is the price?',
    isFinal: true,
  });

  assert.equal(handle.getPresentationQaManager()!.isOverlayActive(), false);
  const banner = container.querySelector('#companionGuidanceStatus') as any;
  assert.equal(banner.style.display, 'block');
  assert.ok(banner.textContent.startsWith('번역 오류:'));
  assert.equal(preview.innerHTML, pageBefore, 'script page stays untouched when the overlay never opens');

  handle.dispose();
});
