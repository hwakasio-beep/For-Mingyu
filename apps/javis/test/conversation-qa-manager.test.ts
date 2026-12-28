import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationQaManager } from '../src/core/conversation-qa-manager.ts';
import { KnowledgeStore } from '../src/core/knowledge-store.ts';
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

test('ConversationQaManager: keeps last 5 finalized turns and passes previous turns (excluding current question) to Gemini', async () => {
  const receivedCalls: Array<{ q: string; lang?: string; recent?: unknown }> = [];
  const mockGemini = {
    generateConversationSuggestions: async (q: string, lang?: string, recent?: unknown) => {
      receivedCalls.push({ q, lang, recent });
      return ['Okay.', 'Let me check.'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({ geminiClient: mockGemini });

  // Six finalized statements with translations -> buffer keeps only the last 5 (turns 2..6).
  for (let i = 1; i <= 6; i++) {
    await manager.handleTranscript({
      text: `Statement ${i}`,
      translation: `진술 ${i}`,
      isFinal: true,
      language: 'en',
    });
  }

  assert.equal(manager.recentTurns.length, 5);
  assert.deepEqual(
    manager.recentTurns.map((t) => t.original),
    ['Statement 2', 'Statement 3', 'Statement 4', 'Statement 5', 'Statement 6']
  );
  assert.equal(receivedCalls.length, 0); // plain statements never query Gemini

  await manager.handleTranscript({
    text: 'Yeah, that works?',
    isFinal: true,
    language: 'en',
  });

  assert.equal(receivedCalls.length, 1);
  assert.equal(receivedCalls[0].q, 'Yeah, that works?');
  assert.equal(receivedCalls[0].lang, 'en');
  // Previous 5 finalized turns, oldest to newest, excluding the current question itself.
  assert.deepEqual(receivedCalls[0].recent, [
    { original: 'Statement 2', translation: '진술 2' },
    { original: 'Statement 3', translation: '진술 3' },
    { original: 'Statement 4', translation: '진술 4' },
    { original: 'Statement 5', translation: '진술 5' },
    { original: 'Statement 6', translation: '진술 6' },
  ]);

  // The question itself is recorded afterwards and the buffer stays capped at 5.
  assert.deepEqual(
    manager.recentTurns.map((t) => t.original),
    ['Statement 3', 'Statement 4', 'Statement 5', 'Statement 6', 'Yeah, that works?']
  );
  assert.equal(manager.recentTurns[4].translation, undefined);
});

test('ConversationQaManager: skips Q&A suggestions for Korean (ko) utterances but keeps them in history', async () => {
  let geminiCalls = 0;
  const mockGemini = {
    generateConversationSuggestions: async () => {
      geminiCalls++;
      return ['Should not be called', 'Never'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const manager = new ConversationQaManager({ geminiClient: mockGemini });

  // Explicit ko language hint with a question mark -> no Gemini call.
  await manager.handleTranscript({
    text: '이거 내일 가능해요?',
    isFinal: true,
    language: 'ko',
  });
  assert.equal(geminiCalls, 0);
  assert.deepEqual(manager.answerSlots, ['', '']);
  assert.equal(manager.latestConfirmedQuestion, null);

  // No language hint from STT -> detected as ko -> still no Gemini call.
  await manager.handleTranscript({
    text: '어떻게 생각해?',
    isFinal: true,
  });
  assert.equal(geminiCalls, 0);
  assert.equal(manager.latestConfirmedQuestion, null);

  // Korean turns are still recorded in recent-turn history (max 5).
  assert.equal(manager.recentTurns.length, 2);
  assert.equal(manager.recentTurns[0].original, '이거 내일 가능해요?');
  assert.equal(manager.recentTurns[1].original, '어떻게 생각해?');
});

test('ConversationQaManager: arriving suggestion clears an earlier statement 5s timer', async () => {
  const fakeTimer = new FakeTimer();
  let callCount = 0;
  let resolveSecond: (slots: [string, string]) => void = () => {};

  const mockGemini = {
    generateConversationSuggestions: async () => {
      callCount++;
      if (callCount === 1) {
        return ['First A', 'First B'] as [string, string];
      }
      return await new Promise<[string, string]>((resolve) => {
        resolveSecond = resolve;
      });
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
  assert.deepEqual(manager.answerSlots, ['First A', 'First B']);

  // Second question is in-flight; meanwhile a plain statement starts a 5s countdown on the old answers.
  const pendingSecond = manager.handleTranscript({
    text: 'Second question?',
    isFinal: true,
    language: 'en',
  });
  await manager.handleTranscript({
    text: 'Let me explain.',
    isFinal: true,
    language: 'en',
  });
  assert.equal(fakeTimer.pendingCount, 1);
  fakeTimer.advanceTime(4000);

  // The fresh reply arrives -> old 5s timer must be cleared.
  resolveSecond(['Second A', 'Second B']);
  await pendingSecond;
  assert.deepEqual(manager.answerSlots, ['Second A', 'Second B']);
  assert.equal(fakeTimer.pendingCount, 0);

  // Past the original 5s deadline the fresh reply is still visible.
  fakeTimer.advanceTime(2000);
  assert.deepEqual(manager.answerSlots, ['Second A', 'Second B']);
});

test('ConversationQaManager: passes query-matched knowledge snippet to Gemini as the 4th argument', async () => {
  const calls: Array<{ q: string; knowledge?: string }> = [];
  const mockGemini = {
    generateConversationSuggestions: async (
      q: string,
      _lang?: string,
      _recent?: unknown,
      knowledge?: string
    ) => {
      calls.push({ q, knowledge });
      return ['Yes.', 'Let me check.'] as [string, string];
    },
  } as unknown as GeminiApiClient;

  const store = new KnowledgeStore();
  const content = 'The 2027 budget for the Cheongju plant is 4.2 billion won.';
  store.addFile('budget.txt', content.length, 'text/plain', content);

  const manager = new ConversationQaManager({ geminiClient: mockGemini, knowledgeStore: store });
  await manager.handleTranscript({
    text: 'What is the Cheongju plant budget?',
    isFinal: true,
    language: 'en',
  });

  assert.equal(calls.length, 1);
  assert.ok(calls[0].knowledge?.includes('=== budget.txt ==='));
  assert.ok(calls[0].knowledge?.includes('4.2 billion won'));

  // Empty store -> no knowledge argument is passed.
  const emptyManager = new ConversationQaManager({
    geminiClient: mockGemini,
    knowledgeStore: new KnowledgeStore(),
  });
  await emptyManager.handleTranscript({
    text: 'Any question?',
    isFinal: true,
    language: 'en',
  });
  assert.equal(calls[1].knowledge, undefined);

  // No knowledgeStore -> backward compatible (undefined).
  const legacyManager = new ConversationQaManager({ geminiClient: mockGemini });
  await legacyManager.handleTranscript({
    text: 'Another question?',
    isFinal: true,
    language: 'en',
  });
  assert.equal(calls[2].knowledge, undefined);
});
