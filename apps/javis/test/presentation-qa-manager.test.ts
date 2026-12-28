import test from 'node:test';
import assert from 'node:assert/strict';
import { PresentationQaManager } from '../src/core/presentation-qa-manager.ts';
import { KnowledgeStore } from '../src/core/knowledge-store.ts';
import { GeminiApiClient } from '../src/gemini/gemini-client.ts';
import type { PresentationQaOverlayState } from '../types/display.ts';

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
    if (typeof id === 'number') {
      this._timers.delete(id);
    }
  };

  public advanceTime(ms: number): void {
    this._currentTime += ms;
    const due: Array<{ id: number; callback: () => void }> = [];

    for (const [id, timer] of this._timers.entries()) {
      if (timer.triggerTime <= this._currentTime) {
        due.push({ id, callback: timer.callback });
      }
    }

    for (const item of due) {
      this._timers.delete(item.id);
      item.callback();
    }
  }

  public get pendingCount(): number {
    return this._timers.size;
  }
}

test('PresentationQaManager: English confirmed question activates overlay', async () => {
  let overlayReceived: PresentationQaOverlayState | null = null;

  const mockGemini = {
    generatePresentationAnswer: async (q: string) => {
      return {
        koreanMeaning: '해상도는 무엇인가요?',
        recommendedAnswer: 'It is 576x288 OLED.',
        isGrounded: true,
      };
    },
    preloadPresentationScript: () => {},
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
    onOverlayChange: (overlay) => {
      overlayReceived = overlay;
    },
  });

  await manager.handleTranscript({
    text: 'What is the display resolution?',
    isFinal: true,
  });

  assert.ok(manager.isOverlayActive());
  assert.equal(manager.overlay?.koreanMeaning, '해상도는 무엇인가요?');
  assert.equal(manager.overlay?.recommendedAnswer, 'It is 576x288 OLED.');
  assert.equal(overlayReceived?.recommendedAnswer, 'It is 576x288 OLED.');
});

test('PresentationQaManager: 12-second auto-hide timer closes overlay', async () => {
  const fakeTimer = new FakeTimer();
  let overlayState: PresentationQaOverlayState | null = null;

  const mockGemini = {
    generatePresentationAnswer: async () => ({
      koreanMeaning: '다음 일정은?',
      recommendedAnswer: 'Good question — let me follow up after the talk.',
      isGrounded: false,
    }),
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
    autoHideMs: 12000,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
    onOverlayChange: (overlay) => {
      overlayState = overlay;
    },
  });

  await manager.handleTranscript({
    text: 'What is the plan next month?',
    isFinal: true,
  });

  assert.ok(manager.isOverlayActive());

  // 10 seconds pass -> still active
  fakeTimer.advanceTime(10000);
  assert.ok(manager.isOverlayActive());

  // 2.1 more seconds pass (12.1s total) -> auto-hides!
  fakeTimer.advanceTime(2100);
  assert.equal(manager.isOverlayActive(), false);
  assert.equal(manager.overlay, null);
  assert.equal(overlayState, null);
});

test('PresentationQaManager: remote "next" command dismisses overlay immediately', async () => {
  const fakeTimer = new FakeTimer();
  let overlayDismissedNotified = false;

  const mockGemini = {
    generatePresentationAnswer: async () => ({
      koreanMeaning: '테스트 질문',
      recommendedAnswer: 'Accurate answer.',
      isGrounded: true,
    }),
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
    autoHideMs: 12000,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
    onOverlayChange: (overlay) => {
      if (overlay === null) {
        overlayDismissedNotified = true;
      }
    },
  });

  await manager.handleTranscript({
    text: 'Is this slide interactive?',
    isFinal: true,
  });

  assert.ok(manager.isOverlayActive());

  // Page Pro Max "next" slide command is triggered
  const dismissed = manager.handleRemoteCommand('next');
  assert.equal(dismissed, true);
  assert.equal(manager.isOverlayActive(), false);
  assert.equal(manager.overlay, null);
  assert.equal(overlayDismissedNotified, true);
  // Timer is cancelled
  assert.equal(fakeTimer.pendingCount, 0);
});

test('PresentationQaManager: pressing next while Gemini request is in-flight drops the late reply', async () => {
  const fakeTimer = new FakeTimer();
  let resolveAnswer: (value: {
    koreanMeaning: string;
    recommendedAnswer: string;
    isGrounded: boolean;
  }) => void = () => {};
  let overlayShownCount = 0;

  const mockGemini = {
    generatePresentationAnswer: () =>
      new Promise<{ koreanMeaning: string; recommendedAnswer: string; isGrounded: boolean }>(
        (resolve) => {
          resolveAnswer = resolve;
        }
      ),
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
    autoHideMs: 12000,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
    onOverlayChange: (overlay) => {
      if (overlay !== null) {
        overlayShownCount++;
      }
    },
  });

  const pending = manager.handleTranscript({
    text: 'What is the roadmap?',
    isFinal: true,
  });

  // Page Pro Max "next" is pressed while Gemini is still answering.
  assert.equal(manager.handleRemoteCommand('next'), false);
  assert.equal(fakeTimer.pendingCount, 0);

  resolveAnswer({
    koreanMeaning: '로드맵은?',
    recommendedAnswer: 'Late answer.',
    isGrounded: true,
  });
  await pending;

  // The late reply must not appear on the next slide.
  assert.equal(overlayShownCount, 0);
  assert.equal(manager.isOverlayActive(), false);
  assert.equal(manager.overlay, null);
  assert.equal(fakeTimer.pendingCount, 0);
});

test('PresentationQaManager: plain statements or interim utterances do not open overlay', async () => {
  let callCount = 0;
  const mockGemini = {
    generatePresentationAnswer: async () => {
      callCount++;
      return { koreanMeaning: '', recommendedAnswer: '', isGrounded: false };
    },
  } as unknown as GeminiApiClient;

  const manager = new PresentationQaManager({
    geminiClient: mockGemini,
  });

  // Interim question
  await manager.handleTranscript({
    text: 'What is this',
    isFinal: false,
  });
  assert.equal(callCount, 0);
  assert.equal(manager.isOverlayActive(), false);

  // Confirmed statement (not a question)
  await manager.handleTranscript({
    text: 'This is the conclusion of our talk.',
    isFinal: true,
  });
  assert.equal(callCount, 0);
  assert.equal(manager.isOverlayActive(), false);
});

test('PresentationQaManager: passes query-matched knowledge snippet to generatePresentationAnswer', async () => {
  const calls: Array<{ q: string; script?: string; knowledge?: string }> = [];
  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async (q: string, script?: string, knowledge?: string) => {
      calls.push({ q, script, knowledge });
      return {
        koreanMeaning: '공장 예산은?',
        recommendedAnswer: 'It is 4.2 billion won.',
        isGrounded: true,
      };
    },
  } as unknown as GeminiApiClient;

  const store = new KnowledgeStore();
  const content = 'The 2027 budget for the Cheongju plant is 4.2 billion won.';
  store.addFile('budget.txt', content.length, 'text/plain', content);

  const manager = new PresentationQaManager({ geminiClient: mockGemini, knowledgeStore: store });
  await manager.handleTranscript({
    text: 'What is the plant budget?',
    isFinal: true,
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].script, undefined);
  assert.ok(calls[0].knowledge?.includes('=== budget.txt ==='));
  assert.ok(calls[0].knowledge?.includes('4.2 billion won'));
  assert.ok(manager.isOverlayActive());
  assert.equal(manager.overlay?.recommendedAnswer, 'It is 4.2 billion won.');

  // Without a knowledge store, the knowledge argument stays undefined.
  const legacyManager = new PresentationQaManager({ geminiClient: mockGemini });
  await legacyManager.handleTranscript({
    text: 'What is the display size?',
    isFinal: true,
  });
  assert.equal(calls[1].knowledge, undefined);
});
