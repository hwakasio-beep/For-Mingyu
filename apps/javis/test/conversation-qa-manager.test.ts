import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationQaManager } from '../src/core/conversation-qa-manager.ts';
import { GeminiApiClient } from '../src/gemini/gemini-client.ts';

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

    // Sort by trigger time
    for (const item of due) {
      this._timers.delete(item.id);
      item.callback();
    }
  }

  public get pendingCount(): number {
    return this._timers.size;
  }
}

test('ConversationQaManager: interim speech (isFinal: false) is ignored without querying Gemini', async () => {
  let geminiCalls = 0;
  const mockGemini = {
    generateConversationSuggestions: async () => {
      geminiCalls++;
      return ['Answer 1', 'Answer 2'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({
    geminiClient: mockGemini,
  });

  await manager.handleTranscript({
    text: 'What time is it',
    isFinal: false,
    language: 'en',
  });

  assert.equal(geminiCalls, 0);
  assert.deepEqual(manager.answerSlots, ['', '']);
});

test('ConversationQaManager: confirmed question triggers Gemini and updates answerSlots', async () => {
  let slotsNotified: [string, string] = ['', ''];
  const mockGemini = {
    generateConversationSuggestions: async (q: string) => {
      return [`Yes for: ${q}`, 'No thanks'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({
    geminiClient: mockGemini,
    onAnswerSlotsChange: (slots) => {
      slotsNotified = slots;
    },
  });

  await manager.handleTranscript({
    text: 'Can we proceed with this plan?',
    isFinal: true,
    language: 'en',
  });

  assert.equal(manager.latestConfirmedQuestion, 'Can we proceed with this plan?');
  assert.deepEqual(manager.answerSlots, [
    'Yes for: Can we proceed with this plan?',
    'No thanks',
  ]);
  assert.deepEqual(slotsNotified, [
    'Yes for: Can we proceed with this plan?',
    'No thanks',
  ]);
});

test('ConversationQaManager: anti-flickering locks question answers during plain statements until 5s timer expires', async () => {
  const fakeTimer = new FakeTimer();
  let geminiCalls = 0;

  const mockGemini = {
    generateConversationSuggestions: async () => {
      geminiCalls++;
      return ['Confirmed A', 'Confirmed B'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({
    geminiClient: mockGemini,
    autoHideMs: 5000,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
  });

  // 1. Confirmed question arrives
  await manager.handleTranscript({
    text: 'Do you agree?',
    isFinal: true,
    language: 'en',
  });

  assert.equal(geminiCalls, 1);
  assert.deepEqual(manager.answerSlots, ['Confirmed A', 'Confirmed B']);

  // 2. Continuous plain statements follow -> answers stay locked, 5s timer starts
  await manager.handleTranscript({
    text: 'We are looking at the quarterly charts.',
    isFinal: true,
    language: 'en',
  });

  assert.equal(geminiCalls, 1); // No new Gemini call
  assert.deepEqual(manager.answerSlots, ['Confirmed A', 'Confirmed B']); // Still locked!

  // 3. Advance timer by 3000ms (less than 5s) -> still visible
  fakeTimer.advanceTime(3000);
  assert.deepEqual(manager.answerSlots, ['Confirmed A', 'Confirmed B']);

  // 4. Another statement arrives at 3s -> resets the 5s auto-hide timer
  await manager.handleTranscript({
    text: 'The revenue looks positive.',
    isFinal: true,
    language: 'en',
  });
  assert.deepEqual(manager.answerSlots, ['Confirmed A', 'Confirmed B']);

  // Advance by 4000ms -> total elapsed from last statement = 4s -> still visible
  fakeTimer.advanceTime(4000);
  assert.deepEqual(manager.answerSlots, ['Confirmed A', 'Confirmed B']);

  // Advance by 1100ms -> total elapsed from last statement = 5.1s -> auto-hides!
  fakeTimer.advanceTime(1100);
  assert.deepEqual(manager.answerSlots, ['', '']);
  assert.equal(manager.latestConfirmedQuestion, null);
});

test('ConversationQaManager: new question before 5s cancels timer and refreshes answers', async () => {
  const fakeTimer = new FakeTimer();

  const mockGemini = {
    generateConversationSuggestions: async (q: string) => {
      if (q.includes('First')) {
        return ['Ans 1A', 'Ans 1B'] as [string, string];
      }
      return ['Ans 2A', 'Ans 2B'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({
    geminiClient: mockGemini,
    autoHideMs: 5000,
    setTimeoutFn: fakeTimer.setTimeout,
    clearTimeoutFn: fakeTimer.clearTimeout,
  });

  await manager.handleTranscript({
    text: 'First question?',
    isFinal: true,
    language: 'en',
  });
  assert.deepEqual(manager.answerSlots, ['Ans 1A', 'Ans 1B']);

  // Statement starts timer
  await manager.handleTranscript({
    text: 'Let me explain why.',
    isFinal: true,
    language: 'en',
  });
  fakeTimer.advanceTime(2000);

  // Second question arrives before 5s
  await manager.handleTranscript({
    text: 'Second question?',
    isFinal: true,
    language: 'en',
  });
  assert.deepEqual(manager.answerSlots, ['Ans 2A', 'Ans 2B']);

  // Advance time past the original 5s
  fakeTimer.advanceTime(4000);
  // Answers are still Ans 2 because the timer for question 1 was cancelled and question 2 had no subsequent statement yet
  assert.deepEqual(manager.answerSlots, ['Ans 2A', 'Ans 2B']);
});

test('ConversationQaManager: plain statements alone never show recommendation answers', async () => {
  const mockGemini = {
    generateConversationSuggestions: async () => {
      return ['Should not be called', 'Never'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({
    geminiClient: mockGemini,
  });

  await manager.handleTranscript({
    text: 'The weather is very pleasant today.',
    isFinal: true,
    language: 'en',
  });

  assert.deepEqual(manager.answerSlots, ['', '']);
});
