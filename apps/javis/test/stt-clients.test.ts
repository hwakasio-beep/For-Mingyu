import test from 'node:test';
import assert from 'node:assert/strict';
import { SonioxSttClient } from '../src/stt/soniox-client.ts';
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
  let hookCalledWith = '';
  client.setTranslationHook(async (text) => {
    hookCalledWith = text;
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

  // Interim transcript (is_final: false)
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
  assert.equal(transcripts[0].translation, '[번역] Hello world interim');
  assert.equal(hookCalledWith, 'Hello world interim');

  // Final transcript (is_final: true)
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

  // Disconnect sends CloseStream frame
  await client.disconnect();
  assert.equal(activeWs!.closed, true);
  const closeStreamSent = activeWs!.sentMessages.some((msg) =>
    typeof msg === 'string' && msg.includes('CloseStream')
  );
  assert.equal(closeStreamSent, true);
});
