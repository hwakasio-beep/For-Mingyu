import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SttSessionManager,
  validateApiKeysForStart,
} from '../src/stt/stt-session-manager.ts';
import type { SttStreamingClient } from '../src/stt/types.ts';
import type { ApiKeys } from '../src/types/app-state.ts';

test('validateApiKeysForStart: Deepgram selected + empty Gemini key -> blocks with "Gemini 키 필요"', () => {
  const keys: ApiKeys = {
    soniox: '',
    deepgram: 'test-deepgram-key',
    gemini: '',
  };
  const result = validateApiKeysForStart('deepgram', keys);
  assert.equal(result.valid, false);
  assert.equal(result.guideMessage, 'Gemini 키 필요');
});

test('validateApiKeysForStart: Deepgram selected + empty Deepgram key -> blocks with "Deepgram 키 필요"', () => {
  const keys: ApiKeys = {
    soniox: '',
    deepgram: '',
    gemini: 'test-gemini-key',
  };
  const result = validateApiKeysForStart('deepgram', keys);
  assert.equal(result.valid, false);
  assert.equal(result.guideMessage, 'Deepgram 키 필요');
});

test('validateApiKeysForStart: Soniox selected + empty Soniox key -> blocks with "Soniox 키 필요"', () => {
  const keys: ApiKeys = {
    soniox: '',
    deepgram: 'test-dg',
    gemini: 'test-gem',
  };
  const result = validateApiKeysForStart('soniox', keys);
  assert.equal(result.valid, false);
  assert.equal(result.guideMessage, 'Soniox 키 필요');
});

test('validateApiKeysForStart: valid keys pass', () => {
  const sonioxOk = validateApiKeysForStart('soniox', {
    soniox: 'valid-soniox-key',
    deepgram: '',
    gemini: '',
  });
  assert.equal(sonioxOk.valid, true);
  assert.equal(sonioxOk.guideMessage, undefined);

  const deepgramOk = validateApiKeysForStart('deepgram', {
    soniox: '',
    deepgram: 'valid-dg-key',
    gemini: 'valid-gemini-key',
  });
  assert.equal(deepgramOk.valid, true);
  assert.equal(deepgramOk.guideMessage, undefined);
});

test('SttSessionManager: Deepgram selected + missing Gemini key -> 0 socket connections attempted', async () => {
  let socketAttemptCount = 0;

  const mockCreateClient = (): SttStreamingClient => {
    socketAttemptCount += 1;
    return {
      isConnected: false,
      engine: 'deepgram',
      connect: async () => {},
      sendAudioChunk: () => {},
      disconnect: async () => {},
      onTranscript: () => () => {},
      onError: () => () => {},
    };
  };

  const manager = new SttSessionManager({
    createClient: mockCreateClient,
  });

  let guidanceReceived: string | null = null;
  manager.setCallbacks({
    onGuidance: (guide) => {
      guidanceReceived = guide;
    },
  });

  const res = await manager.start({
    engine: 'deepgram',
    mode: 'presentation',
    keys: {
      soniox: '',
      deepgram: 'valid-deepgram-key',
      gemini: '', // Empty Gemini key
    },
  });

  assert.equal(res.success, false);
  assert.equal(res.guideMessage, 'Gemini 키 필요');
  assert.equal(guidanceReceived, 'Gemini 키 필요');
  assert.equal(socketAttemptCount, 0, 'Must not attempt any socket connection when key is missing');
  assert.equal(manager.isRunning, false);
  assert.equal(manager.status, 'disconnected');
});

test('SttSessionManager: Soniox selected + missing Soniox key -> 0 socket connections attempted', async () => {
  let socketAttemptCount = 0;

  const mockCreateClient = (): SttStreamingClient => {
    socketAttemptCount += 1;
    return {
      isConnected: false,
      engine: 'soniox',
      connect: async () => {},
      sendAudioChunk: () => {},
      disconnect: async () => {},
      onTranscript: () => () => {},
      onError: () => () => {},
    };
  };

  const manager = new SttSessionManager({
    createClient: mockCreateClient,
  });

  const res = await manager.start({
    engine: 'soniox',
    mode: 'conversation',
    keys: {
      soniox: '   ', // whitespace only
      deepgram: 'valid-dg',
      gemini: 'valid-gem',
    },
  });

  assert.equal(res.success, false);
  assert.equal(res.guideMessage, 'Soniox 키 필요');
  assert.equal(socketAttemptCount, 0, 'Must not attempt any socket connection when Soniox key is missing');
  assert.equal(manager.isRunning, false);
  assert.equal(manager.status, 'disconnected');
});
