import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSafeError,
  maskKey,
  sanitizeMessage,
} from '../src/security/masking.ts';
import { SonioxSttClient } from '../src/stt/soniox-client.ts';
import { DeepgramSttClient } from '../src/stt/deepgram-client.ts';

test('maskKey: masks keys safely without revealing body', () => {
  assert.equal(maskKey(''), '');
  assert.equal(maskKey(null), '');
  assert.equal(maskKey('short'), '***');
  assert.equal(maskKey('12345678'), '***');
  assert.equal(maskKey('sk-1234567890abcdef'), 'sk-***def');
});

test('sanitizeMessage: scrubs multiple keys and authorization headers', () => {
  const secretKey1 = 'soniox_live_secret_key_9988';
  const secretKey2 = 'deepgram_secret_token_1122';

  const rawMessage = `Connection to wss://stt-rt.soniox.com failed with key=${secretKey1} and token=${secretKey2}`;
  const cleaned = sanitizeMessage(rawMessage, [secretKey1, secretKey2]);

  assert.equal(cleaned.includes(secretKey1), false);
  assert.equal(cleaned.includes(secretKey2), false);
  assert.ok(cleaned.includes('[REDACTED]'));

  // Test Bearer header redaction
  const authLog = 'Header Authorization: Bearer abc123secretTokenValue';
  const cleanAuth = sanitizeMessage(authLog);
  assert.equal(cleanAuth.includes('abc123secretTokenValue'), false);
  assert.ok(cleanAuth.includes('Bearer [REDACTED]'));
});

test('createSafeError: removes keys from error message and stack trace', () => {
  const secretKey = 'my_super_secret_gemini_key_12345';
  const rawError = new Error(`Failed to call API with key ${secretKey}`);

  const safeError = createSafeError(rawError, [secretKey]);
  assert.equal(safeError.message.includes(secretKey), false);
  assert.ok(safeError.message.includes('[REDACTED]'));

  if (safeError.stack) {
    assert.equal(safeError.stack.includes(secretKey), false);
  }
});

test('SonioxSttClient: server error message never exposes API key in emitted events', async () => {
  const secretKey = 'soniox-super-secret-key-xyz';

  class MockErrorWs {
    public readyState = 1;
    private listeners: Record<string, ((e?: any) => void)[]> = {};

    constructor() {
      setTimeout(() => {
        // Emit open
        this.emit('open');
      }, 1);
    }

    public addEventListener(event: string, cb: (e?: any) => void): void {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(cb);
    }

    public removeEventListener(): void {}

    public send(): void {
      // Upon receiving config frame, reply with an error containing the key in the message
      setTimeout(() => {
        this.emit('message', {
          data: JSON.stringify({
            error_code: 401,
            error_type: 'unauthorized',
            error_message: `Invalid token: ${secretKey}`,
          }),
        });
      }, 5);
    }

    public close(): void {}

    public emit(event: string, data?: any): void {
      for (const h of this.listeners[event] || []) {
        h(data);
      }
    }
  }

  const client = new SonioxSttClient({
    webSocketClass: MockErrorWs as any,
  });

  let errorEventMessage = '';
  client.onError((err) => {
    errorEventMessage = err.message;
  });

  await client.connect({
    apiKey: secretKey,
    mode: 'presentation',
  });

  // Wait for mock server error message to be processed
  await new Promise((r) => setTimeout(r, 25));

  assert.ok(errorEventMessage.length > 0, 'Must have received error event');
  assert.equal(errorEventMessage.includes(secretKey), false, 'Error message must not contain secret key');
  assert.ok(errorEventMessage.includes('[REDACTED]'), 'Error message must redact secret key');
});

test('DeepgramSttClient: server error message never exposes API key in emitted events', async () => {
  const secretKey = 'deepgram-super-secret-key-abc';

  class MockErrorWs {
    public readyState = 1;
    private listeners: Record<string, ((e?: any) => void)[]> = {};

    constructor() {
      setTimeout(() => {
        this.emit('open');
        setTimeout(() => {
          this.emit('message', {
            data: JSON.stringify({
              type: 'Error',
              error: `Authentication failed for token ${secretKey}`,
            }),
          });
        }, 5);
      }, 1);
    }

    public addEventListener(event: string, cb: (e?: any) => void): void {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(cb);
    }

    public removeEventListener(): void {}
    public send(): void {}
    public close(): void {}

    public emit(event: string, data?: any): void {
      for (const h of this.listeners[event] || []) {
        h(data);
      }
    }
  }

  const client = new DeepgramSttClient({
    webSocketClass: MockErrorWs as any,
  });

  let errorEventMessage = '';
  client.onError((err) => {
    errorEventMessage = err.message;
  });

  await client.connect({
    apiKey: secretKey,
    mode: 'presentation',
  });

  // Wait for mock server error message to be processed
  await new Promise((r) => setTimeout(r, 25));

  assert.ok(errorEventMessage.length > 0, 'Must have received error event');
  assert.equal(errorEventMessage.includes(secretKey), false, 'Error message must not contain secret key');
  assert.ok(errorEventMessage.includes('[REDACTED]'), 'Error message must redact secret key');
});
