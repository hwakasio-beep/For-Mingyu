import test from 'node:test';
import assert from 'node:assert/strict';
import { SonioxSttClient, SONIOX_DEFAULT_MODEL } from '../src/stt/soniox-client.ts';
import {
  DeepgramSttClient,
  DEEPGRAM_TRANSLATION_ERROR_CODE,
  DEEPGRAM_TRANSLATION_ERROR_MESSAGE,
  resolveDeepgramLanguage,
} from '../src/stt/deepgram-client.ts';
import { SttSessionManager } from '../src/stt/stt-session-manager.ts';
import { toExactPcmArrayBuffer } from '../src/stt/pcm-buffer.ts';
import type {
  SttClientConfig,
  SttErrorEvent,
  SttStreamingClient,
  SttTranscriptEvent,
} from '../src/stt/types.ts';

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

function bytesOf(sent: unknown): Uint8Array {
  assert.ok(sent instanceof ArrayBuffer, 'chunk is sent as an exact ArrayBuffer');
  return new Uint8Array(sent);
}

test('toExactPcmArrayBuffer: slices typed-array views to [byteOffset, byteOffset + byteLength)', () => {
  const backing = new ArrayBuffer(16);
  new Uint8Array(backing).set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

  // Uint8Array subarray with non-zero byteOffset.
  const u8 = new Uint8Array(backing, 4, 6);
  assert.deepEqual(Array.from(bytesOf(toExactPcmArrayBuffer(u8))), [4, 5, 6, 7, 8, 9]);

  // Int16Array subarray: byteOffset is 2 bytes, byteLength is 3 samples * 2 = 6 bytes.
  const i16 = new Int16Array(backing, 2, 3);
  const i16Out = bytesOf(toExactPcmArrayBuffer(i16));
  assert.equal(i16Out.byteLength, 6);
  assert.deepEqual(Array.from(i16Out), [2, 3, 4, 5, 6, 7]);

  // Full ArrayBuffer passes through untouched.
  const full = toExactPcmArrayBuffer(backing);
  assert.equal(full, backing);
  assert.equal(full.byteLength, 16);
});

test('SonioxSttClient: sendAudioChunk transmits only the sliced PCM view bytes (no stray buffer bytes)', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({ webSocketClass: MockSonioxWs as any });
  await client.connect({ apiKey: 'soniox-key', mode: 'presentation' });

  // sentMessages[0] is the JSON init frame; audio chunks follow.
  assert.equal(activeWs!.sentMessages.length, 1);

  const backing = new ArrayBuffer(16);
  new Uint8Array(backing).set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

  const sub = new Uint8Array(backing, 4, 6); // byteOffset 4, byteLength 6
  client.sendAudioChunk(sub);
  const sentSub = bytesOf(activeWs!.sentMessages[1]);
  assert.equal(sentSub.byteLength, 6, 'must not send the whole 16-byte backing buffer');
  assert.deepEqual(Array.from(sentSub), [4, 5, 6, 7, 8, 9]);

  const i16 = new Int16Array(backing, 2, 3); // byteOffset 2, byteLength 6
  client.sendAudioChunk(i16);
  const sentI16 = bytesOf(activeWs!.sentMessages[2]);
  assert.equal(sentI16.byteLength, 6);
  assert.deepEqual(Array.from(sentI16), [2, 3, 4, 5, 6, 7]);

  await client.disconnect();
});

test('DeepgramSttClient: sendAudioChunk transmits only the sliced PCM view bytes (no stray buffer bytes)', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockDeepgramWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({ webSocketClass: MockDeepgramWs as any });
  await client.connect({ apiKey: 'deepgram-key', mode: 'conversation' });

  const backing = new ArrayBuffer(16);
  new Uint8Array(backing).set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

  const sub = new Uint8Array(backing, 5, 4); // byteOffset 5, byteLength 4
  client.sendAudioChunk(sub);
  const sentSub = bytesOf(activeWs!.sentMessages[0]);
  assert.equal(sentSub.byteLength, 4);
  assert.deepEqual(Array.from(sentSub), [5, 6, 7, 8]);

  const i16 = new Int16Array(backing, 6, 2); // byteOffset 6, byteLength 4
  client.sendAudioChunk(i16);
  const sentI16 = bytesOf(activeWs!.sentMessages[1]);
  assert.equal(sentI16.byteLength, 4);
  assert.deepEqual(Array.from(sentI16), [6, 7, 8, 9]);

  await client.disconnect();
});

test('resolveDeepgramLanguage: matches selected mode/language (never omitted)', () => {
  assert.equal(resolveDeepgramLanguage('presentation'), 'en');
  assert.equal(resolveDeepgramLanguage('conversation'), 'multi');
  assert.equal(resolveDeepgramLanguage('conversation', 'ja'), 'ja');
  assert.equal(resolveDeepgramLanguage('conversation', ' KO '), 'ko');
  assert.equal(resolveDeepgramLanguage('presentation', 'en'), 'en');
  assert.equal(resolveDeepgramLanguage('conversation', 'multi'), 'multi');
  assert.equal(resolveDeepgramLanguage('presentation', 'auto'), 'en');
  assert.equal(resolveDeepgramLanguage('conversation', 'unknown'), 'multi');
  assert.equal(resolveDeepgramLanguage('conversation', '   '), 'multi');
});

test('DeepgramSttClient: explicit language parameter overrides conversation multi hint', async () => {
  let endpointUsed = '';

  class MockDeepgramWs extends MockWebSocketBase {
    constructor(url: string) {
      super();
      endpointUsed = url;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({ webSocketClass: MockDeepgramWs as any });
  await client.connect({ apiKey: 'deepgram-key', mode: 'conversation', language: ' JA ' });

  assert.ok(endpointUsed.includes('model=nova-3'));
  assert.ok(endpointUsed.includes('language=ja'));
  assert.equal(endpointUsed.includes('language=multi'), false);
  assert.equal(endpointUsed.includes('detect_language'), false);

  await client.disconnect();
});

test('SonioxSttClient: explicit language narrows language_hints, multi keeps the conversation set', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockSonioxWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new SonioxSttClient({ webSocketClass: MockSonioxWs as any });

  await client.connect({ apiKey: 'soniox-key', mode: 'conversation', language: 'ja' });
  const jaConfig = JSON.parse((activeWs as any).sentMessages[0] as string);
  assert.deepEqual(jaConfig.language_hints, ['ja']);
  assert.deepEqual(jaConfig.translation, { type: 'one_way', target_language: 'ko' });
  await client.disconnect();

  await client.connect({ apiKey: 'soniox-key', mode: 'conversation', language: 'multi' });
  const multiConfig = JSON.parse((activeWs as any).sentMessages[0] as string);
  assert.deepEqual(multiConfig.language_hints, ['en', 'ja', 'zh', 'ko']);
  await client.disconnect();
});

test('SttSessionManager: forwards explicit language + targetLanguage to the STT client config (defaults by mode)', async () => {
  const capturedConfigs: SttClientConfig[] = [];

  const mockClient: SttStreamingClient = {
    isConnected: false,
    engine: 'deepgram',
    connect: async (config: SttClientConfig) => {
      capturedConfigs.push(config);
    },
    sendAudioChunk: () => {},
    disconnect: async () => {},
    onTranscript: () => () => {},
    onError: () => () => {},
  };

  const manager = new SttSessionManager({
    createClient: () => mockClient,
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      lastGuideMessage: null,
    } as any,
  });

  const res = await manager.start({
    engine: 'deepgram',
    mode: 'conversation',
    keys: { soniox: '', deepgram: 'dg-key', gemini: 'gm-key' },
    language: 'ja',
    targetLanguage: 'ko',
  });
  assert.equal(res.success, true);
  assert.equal(capturedConfigs.length, 1);
  assert.equal(capturedConfigs[0].language, 'ja');
  assert.equal(capturedConfigs[0].targetLanguage, 'ko');
  await manager.stop();

  // Presentation mode without an explicit language -> 'en'.
  const res2 = await manager.start({
    engine: 'soniox',
    mode: 'presentation',
    keys: { soniox: 'sx-key', deepgram: '', gemini: '' },
  });
  assert.equal(res2.success, true);
  assert.equal(capturedConfigs[1].language, 'en');
  assert.equal(capturedConfigs[1].targetLanguage, 'ko');
  await manager.stop();

  // Conversation mode without an explicit language -> 'multi'.
  await manager.start({
    engine: 'deepgram',
    mode: 'conversation',
    keys: { soniox: '', deepgram: 'dg-key', gemini: 'gm-key' },
  });
  assert.equal(capturedConfigs[2].language, 'multi');
  await manager.stop();
});

test('DeepgramSttClient: empty translation hook result emits translation undefined (no duplicate English) and a non-fatal 번역 오류 notice', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockDeepgramWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({ webSocketClass: MockDeepgramWs as any });
  const transcripts: SttTranscriptEvent[] = [];
  const errors: SttErrorEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));
  client.onError((e) => errors.push(e));

  // Gemini failed and returned '' (the fixed behavior instead of the English original).
  client.setTranslationHook(async () => '');

  await client.connect({ apiKey: 'deepgram-secret-key', mode: 'conversation' });

  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: { alternatives: [{ transcript: 'Director and since then we have shipped it.' }] },
    }),
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].text, 'Director and since then we have shipped it.');
  assert.equal(transcripts[0].isFinal, true);
  assert.equal(transcripts[0].translation, undefined, 'must not copy the original as translation');

  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, DEEPGRAM_TRANSLATION_ERROR_CODE);
  assert.equal(errors[0].fatal, false);
  assert.equal(errors[0].message, DEEPGRAM_TRANSLATION_ERROR_MESSAGE);
  assert.ok(errors[0].message.startsWith('번역 오류:'));

  // The session must stay alive: no socket close / reconnect triggered.
  assert.equal(client.isConnected, true);
  assert.equal(activeWs!.closed, false);

  await client.disconnect();
});

test('DeepgramSttClient: rejected translation hook emits translation undefined and a non-fatal 번역 오류 notice with the reason', async () => {
  let activeWs: MockWebSocketBase | null = null;

  class MockDeepgramWs extends MockWebSocketBase {
    constructor() {
      super();
      activeWs = this;
      setTimeout(() => this.emit('open'), 1);
    }
  }

  const client = new DeepgramSttClient({ webSocketClass: MockDeepgramWs as any });
  const transcripts: SttTranscriptEvent[] = [];
  const errors: SttErrorEvent[] = [];
  client.onTranscript((t) => transcripts.push(t));
  client.onError((e) => errors.push(e));

  client.setTranslationHook(async () => {
    throw new Error('Gemini HTTP error 404');
  });

  await client.connect({ apiKey: 'deepgram-secret-key', mode: 'conversation' });

  activeWs!.emit('message', {
    data: JSON.stringify({
      is_final: true,
      channel: { alternatives: [{ transcript: 'Hello world.' }] },
    }),
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(transcripts.length, 1);
  assert.equal(transcripts[0].translation, undefined);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, DEEPGRAM_TRANSLATION_ERROR_CODE);
  assert.equal(errors[0].fatal, false);
  assert.equal(errors[0].message, '번역 오류: Gemini HTTP error 404');
  assert.equal(client.isConnected, true);

  await client.disconnect();
});

test('SttSessionManager: translation_failed error is reported via onNotice and never triggers a reconnect', async () => {
  let errorListener: ((e: SttErrorEvent) => void) | null = null;
  let scheduledTimers = 0;

  const mockClient: SttStreamingClient = {
    isConnected: false,
    engine: 'deepgram',
    connect: async () => {},
    sendAudioChunk: () => {},
    disconnect: async () => {},
    onTranscript: () => () => {},
    onError: (listener) => {
      errorListener = listener;
      return () => {};
    },
  };

  const manager = new SttSessionManager({
    createClient: () => mockClient,
    setTimeoutFn: () => {
      scheduledTimers += 1;
      return 1;
    },
    clearTimeoutFn: () => {},
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      lastGuideMessage: null,
    } as any,
  });

  const notices: string[] = [];
  const statuses: string[] = [];
  manager.setCallbacks({
    onNotice: (message) => notices.push(message),
    onStatusChange: (status) => statuses.push(status),
  });

  const res = await manager.start({
    engine: 'deepgram',
    mode: 'conversation',
    keys: { soniox: '', deepgram: 'dg-key', gemini: 'gm-key' },
  });
  assert.equal(res.success, true);
  assert.equal(manager.status, 'connected');
  const statusCountBefore = statuses.length;

  assert.ok(errorListener);
  errorListener({
    code: DEEPGRAM_TRANSLATION_ERROR_CODE,
    message: DEEPGRAM_TRANSLATION_ERROR_MESSAGE,
    fatal: false,
    source: 'deepgram',
  });

  assert.deepEqual(notices, [DEEPGRAM_TRANSLATION_ERROR_MESSAGE]);
  assert.equal(manager.status, 'connected');
  assert.equal(manager.isRunning, true);
  assert.equal(statuses.length, statusCountBefore);
  assert.equal(scheduledTimers, 0, 'a translation failure must not schedule a reconnect');

  await manager.stop();
});
