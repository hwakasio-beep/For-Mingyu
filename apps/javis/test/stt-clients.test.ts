import test from 'node:test';
import assert from 'node:assert/strict';
import { SonioxSttClient, SONIOX_DEFAULT_MODEL } from '../src/stt/soniox-client.ts';
import { DeepgramSttClient } from '../src/stt/deepgram-client.ts';
import type { SttTranscriptEvent } from '../src/stt/types.ts';

class MockWebSocketBase {
  public readyState = 1; // WS_OPEN
  public sentMessages: unknown[] = [];
  public closed = false;

  protected listeners: Record<string, ((e?: any) => void)[]> = {};

  public addEventListener(event: string, cb: (e?: any) => void): void {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(cb);
  }

  public removeEventListener(event: string, cb: (e?: any) => void): void {
    if (!this.listeners[event]) return;
    this.listeners[event] = this.listeners[event].filter((l) => l !== cb);
  }

  public send(data: unknown): void {
    this.sentMessages.push(data);
  }

  public close(): void {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', { code: 1000 });
  }

  public emit(event: string, data?: any): void {
    const handlers = this.listeners[event] || [];
    for (const h of handlers) {
      h(data);
    }
  }
}

test('SonioxSttClient: presentation mode sends en language_hints, conversation sends multilingual', async () => {
  let createdWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    public url: string;
    constructor(url: string) {
      super();
      this.url = url;
      createdWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockSonioxWs as any,
  });

  // Presentation mode
  await client.connect({
    apiKey: 'soniox-test-key',
    mode: 'presentation',
  });

  assert.ok(createdWs !== null);
  const presWs = createdWs as MockWebSocketBase;
  assert.equal(presWs.sentMessages.length, 1);
  const presConfig = JSON.parse(presWs.sentMessages[0] as string);
  assert.deepEqual(presConfig.language_hints, ['en']);
  assert.equal(presConfig.translation, undefined);

  await client.disconnect();
  assert.equal(presWs.closed, true);

  // Conversation mode
  await client.connect({
    apiKey: 'soniox-test-key',
    mode: 'conversation',
  });

  const convWs = createdWs as MockWebSocketBase;
  assert.equal(convWs.sentMessages.length, 1);
  const convConfig = JSON.parse(convWs.sentMessages[0] as string);
  assert.deepEqual(convConfig.language_hints, ['en', 'ja', 'zh', 'ko']);
  assert.deepEqual(convConfig.translation, { type: 'one_way', target_language: 'ko' });

  await client.disconnect();
});

test('SonioxSttClient: maps token stream to interim and final results', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockSonioxWs as any,
  });

  const transcripts: SttTranscriptEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));

  await client.connect({
    apiKey: 'soniox-key',
    mode: 'conversation',
  });

  // Interim token frame: non-final tokens only
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Good ', is_final: false },
        { text: 'morning', is_final: false },
      ],
    }),
  });

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Good morning');
  assert.equal(transcripts[0].isFinal, false);

  // Final token frame: all tokens finalized
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Good morning everyone.', is_final: true },
      ],
    }),
  });

  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[1].text, 'Good morning everyone.');
  assert.equal(transcripts[1].isFinal, true);

  await client.disconnect();
});

test('SonioxSttClient: authenticates via soniox-api-key subprotocol, start frame has no api_key, default model is stt-rt-v6', async () => {
  let protocolsUsed: string | string[] | undefined;
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor(_url: string, protocols?: string | string[]) {
      super();
      protocolsUsed = protocols;
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockSonioxWs as any,
  });

  const rawKey = 'soniox-secret-key-1234';
  await client.connect({
    apiKey: rawKey,
    mode: 'presentation',
  });

  // WebSocket subprotocol auth (browser-compatible, replaces deprecated JSON api_key)
  assert.deepEqual(protocolsUsed, ['soniox-api-key', rawKey]);

  const rawFrame = activeWs!.sentMessages[0] as string;
  const startFrame = JSON.parse(rawFrame);
  assert.equal(startFrame.model, 'stt-rt-v6');
  assert.equal(SONIOX_DEFAULT_MODEL, 'stt-rt-v6');
  assert.equal('api_key' in startFrame, false);
  assert.equal(rawFrame.includes(rawKey), false);

  await client.disconnect();
});

test('SonioxSttClient: separates original and translation tokens into text and translation', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockSonioxWs as any,
  });

  const transcripts: SttTranscriptEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));

  await client.connect({
    apiKey: 'soniox-key',
    mode: 'conversation',
  });

  // Interim frame: original tokens + translation tokens (both non-final)
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Good ', translation_status: 'original', is_final: false },
        { text: 'morning', translation_status: 'original', is_final: false },
        { text: '좋은 ', translation_status: 'translation', is_final: false },
        { text: '아침', translation_status: 'translation', is_final: false },
      ],
    }),
  });

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Good morning');
  assert.equal(transcripts[0].translation, '좋은 아침');
  assert.equal(transcripts[0].isFinal, false);

  // Final frame: original and translation tokens both final
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Good morning everyone.', translation_status: 'original', is_final: true },
        { text: '좋은 아침입니다, 여러분.', translation_status: 'translation', is_final: true },
      ],
    }),
  });

  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[1].text, 'Good morning everyone.');
  assert.equal(transcripts[1].translation, '좋은 아침입니다, 여러분.');
  assert.equal(transcripts[1].isFinal, true);
  assert.equal(transcripts[1].text.includes('좋은'), false);
  assert.equal(transcripts[1].translation?.includes('Good morning'), false);

  await client.disconnect();
});

test('SonioxSttClient: translation tokens without is_final follow original finality (no broken isFinal)', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockSonioxWs as any,
  });

  const transcripts: SttTranscriptEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));

  await client.connect({
    apiKey: 'soniox-key',
    mode: 'conversation',
  });

  // Translation tokens omit is_final while original tokens are still provisional -> interim
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Thank ', translation_status: 'original', is_final: false },
        { text: 'you.', translation_status: 'original', is_final: false },
        { text: '감사', translation_status: 'translation' },
        { text: '합니다.', translation_status: 'translation' },
      ],
    }),
  });

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Thank you.');
  assert.equal(transcripts[0].translation, '감사합니다.');
  assert.equal(transcripts[0].isFinal, false);

  // Translation tokens omit is_final and follow finalized originals -> final
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Thank you.', translation_status: 'original', is_final: true },
        { text: '감사합니다.', translation_status: 'translation' },
      ],
    }),
  });

  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[1].text, 'Thank you.');
  assert.equal(transcripts[1].translation, '감사합니다.');
  assert.equal(transcripts[1].isFinal, true);

  // translation_status: 'none' tokens belong to original text, not translation
  activeWs!.emit('message', {
    data: JSON.stringify({
      tokens: [
        { text: 'Bonjour', translation_status: 'none', is_final: true },
        { text: ' à tous', translation_status: 'none', is_final: true },
      ],
    }),
  });

  assert.equal(transcripts.length, 3);
  assert.equal(transcripts[2].text, 'Bonjour à tous');
  assert.equal(transcripts[2].translation, undefined);
  assert.equal(transcripts[2].isFinal, true);

  await client.disconnect();
});

test('DeepgramSttClient: conversation mode uses language=multi and never detect_language', async () => {
  let endpointUsed = '';

  class MockDeepgramWs extends MockWebSocketBase {
    constructor(url: string) {
      super();
      endpointUsed = url;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({
    webSocketClass: MockDeepgramWs as any,
  });

  await client.connect({
    apiKey: 'deepgram-test-key',
    mode: 'conversation',
  });

  assert.ok(endpointUsed.includes('model=nova-3'));
  assert.ok(endpointUsed.includes('language=multi'));
  assert.equal(endpointUsed.includes('detect_language'), false);

  await client.disconnect();
});

test('DeepgramSttClient: authenticates via subprotocol and maps is_final', async () => {
  let endpointUsed = '';
  let protocolsUsed: string | string[] | undefined;
  let activeWs: MockWebSocketBase | null = null;

  class MockDeepgramWs extends MockWebSocketBase {
    constructor(url: string, protocols?: string | string[]) {
      super();
      endpointUsed = url;
      protocolsUsed = protocols;
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({
    webSocketClass: MockDeepgramWs as any,
  });

  const transcripts: SttTranscriptEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));

  // Hook test
  const hookCalls: string[] = [];
  client.setTranslationHook(async (text) => {
    hookCalls.push(text);
    return `[번역] ${text}`;
  });

  await client.connect({
    apiKey: 'deepgram-secret-key',
    mode: 'presentation',
  });

  // Check subprotocol authentication
  assert.deepEqual(protocolsUsed, ['token', 'deepgram-secret-key']);
  assert.ok(endpointUsed.includes('model=nova-3'));
  assert.ok(endpointUsed.includes('language=en'));

  // Interim transcript (is_final: false) -> emitted immediately WITHOUT calling the translation hook
  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: false,
      channel: {
        alternatives: [{ transcript: 'Hello world interim' }],
      },
    }),
  });

  await new Promise((r) => setTimeout(r, 10));

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Hello world interim');
  assert.equal(transcripts[0].isFinal, false);
  assert.equal(transcripts[0].translation, undefined);
  assert.deepEqual(hookCalls, []);

  // Final transcript (is_final: true) -> translation hook called exactly once
  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: {
        alternatives: [{ transcript: 'Hello world final statement' }],
      },
    }),
  });

  await new Promise((r) => setTimeout(r, 10));

  assert.equal(transcripts.length, 2);
  assert.equal(transcripts[1].text, 'Hello world final statement');
  assert.equal(transcripts[1].isFinal, true);
  assert.equal(transcripts[1].translation, '[번역] Hello world final statement');
  assert.deepEqual(hookCalls, ['Hello world final statement']);

  // Disconnect sends CloseStream frame
  await client.disconnect();
  assert.equal(activeWs!.closed, true);
  const closeStreamSent = activeWs!.sentMessages.some((msg) =>
    typeof msg === 'string' && msg.includes('CloseStream')
  );
  assert.equal(closeStreamSent, true);
});

test('DeepgramSttClient: late out-of-order translation response never overwrites a newer transcript', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockDeepgramWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({
    webSocketClass: MockDeepgramWs as any,
  });

  const transcripts: SttTranscriptEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));

  const pending: Array<{ text: string; resolve: (translation: string) => void }> = [];
  let hookCalls = 0;
  client.setTranslationHook(
    (text) =>
      new Promise<string>((resolve) => {
        hookCalls++;
        pending.push({ text, resolve });
      })
  );

  await client.connect({
    apiKey: 'deepgram-secret-key',
    mode: 'conversation',
  });

  // Two finalized utterances arrive back-to-back; translations resolve out of order.
  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: { alternatives: [{ transcript: 'First final' }] },
    }),
  });
  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: { alternatives: [{ transcript: 'Second final' }] },
    }),
  });

  assert.equal(hookCalls, 2);
  assert.equal(transcripts.length, 0);

  // Newer translation resolves first -> emitted.
  pending[1].resolve('[번역] Second final');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Second final');
  assert.equal(transcripts[0].translation, '[번역] Second final');

  // Older translation resolves late -> dropped, never overwrites the newer transcript.
  pending[0].resolve('[번역] First final');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Second final');

  await client.disconnect();
});
