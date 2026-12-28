import test from 'node:test';
import assert from 'node:assert/strict';
import { SttSessionManager } from '../src/stt/stt-session-manager.ts';
import { SonioxSttClient } from '../src/stt/soniox-client.ts';
import { resolveStatusDot } from '../src/core/display-model.ts';
import type {
  SttErrorEvent,
  SttStreamingClient,
  SttTranscriptEvent,
} from '../src/stt/types.ts';
import type { ConnectionStatus } from '../src/types/app-state.ts';

test('resolveStatusDot: status dot transitions (● connected / ! disconnected / ! reconnecting / ! connecting)', () => {
  assert.equal(resolveStatusDot('connected'), '●');
  assert.equal(resolveStatusDot('disconnected'), '!');
  assert.equal(resolveStatusDot('reconnecting'), '!');
  assert.equal(resolveStatusDot('connecting'), '!');
});

class MockControllableSttClient implements SttStreamingClient {
  public isConnected = false;
  public engine = 'soniox' as const;
  public connectCount = 0;
  public disconnectCount = 0;
  public chunksSent: Uint8Array[] = [];

  public shouldFailConnect = false;

  private _transcriptListeners = new Set<(e: SttTranscriptEvent) => void>();
  private _errorListeners = new Set<(e: SttErrorEvent) => void>();

  public async connect(): Promise<void> {
    this.connectCount += 1;
    if (this.shouldFailConnect) {
      this.isConnected = false;
      throw new Error('Simulated socket handshake failure');
    }
    this.isConnected = true;
  }

  public sendAudioChunk(chunk: ArrayBuffer | Uint8Array | Int16Array): void {
    if (chunk instanceof Uint8Array) {
      this.chunksSent.push(chunk);
    }
  }

  public async disconnect(): Promise<void> {
    this.disconnectCount += 1;
    this.isConnected = false;
  }

  public onTranscript(listener: (e: SttTranscriptEvent) => void): () => void {
    this._transcriptListeners.add(listener);
    return () => this._transcriptListeners.delete(listener);
  }

  public onError(listener: (e: SttErrorEvent) => void): () => void {
    this._errorListeners.add(listener);
    return () => this._errorListeners.delete(listener);
  }

  public simulateTranscript(text: string, isFinal: boolean): void {
    for (const l of this._transcriptListeners) {
      l({
        text,
        isFinal,
        timestampMs: Date.now(),
        source: 'soniox',
      });
    }
  }

  public simulateSocketError(): void {
    this.isConnected = false;
    for (const l of this._errorListeners) {
      l({
        code: 'socket_drop',
        message: 'Socket dropped unexpectedly',
        fatal: false,
        source: 'soniox',
      });
    }
  }
}

test('SttSessionManager: Reconnect backoff schedule (500ms -> 1000ms -> 2000ms -> ... capped at maxDelay)', async () => {
  type QueuedTimer = { id: number; cb: () => void; ms: number };
  const queuedTimers: QueuedTimer[] = [];
  let nextTimerId = 1;

  const mockSetTimeout = (cb: () => void, ms: number): number => {
    const id = nextTimerId++;
    queuedTimers.push({ id, cb, ms });
    return id;
  };

  const mockClearTimeout = (timerId: unknown): void => {
    const idx = queuedTimers.findIndex((t) => t.id === timerId);
    if (idx !== -1) {
      queuedTimers.splice(idx, 1);
    }
  };

  const client = new MockControllableSttClient();
  const manager = new SttSessionManager({
    backoff: {
      initialDelayMs: 500,
      multiplier: 2.0,
      maxDelayMs: 4000,
      jitter: 0,
    },
    setTimeoutFn: mockSetTimeout,
    clearTimeoutFn: mockClearTimeout,
    createClient: () => client,
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      isActive: true,
      lastGuideMessage: null,
    } as any,
  });

  const statuses: ConnectionStatus[] = [];
  manager.setCallbacks({
    onStatusChange: (status) => statuses.push(status),
  });

  // 1. Initial Start
  await manager.start({
    engine: 'soniox',
    mode: 'presentation',
    keys: { soniox: 'test-key', deepgram: '', gemini: '' },
  });

  assert.equal(manager.status, 'connected');
  assert.equal(resolveStatusDot(manager.status), '●');
  assert.equal(client.connectCount, 1);

  // 2. Drop 1 -> schedules reconnect after 500ms
  client.simulateSocketError();
  assert.equal(manager.status, 'reconnecting');
  assert.equal(resolveStatusDot(manager.status), '!');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 500);

  // Next delay stored is 1000ms
  assert.equal(manager.getCurrentDelayMs(), 1000);

  // Run timer 1, but make it fail
  client.shouldFailConnect = true;
  const timer1 = queuedTimers.shift()!;
  timer1.cb();
  // Allow async performConnect to settle
  await new Promise((r) => setImmediate(r));

  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 1000); // Backoff increased to 1000ms
  assert.equal(manager.getCurrentDelayMs(), 2000);

  // Run timer 2, fails again
  const timer2 = queuedTimers.shift()!;
  timer2.cb();
  await new Promise((r) => setImmediate(r));

  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 2000); // Backoff increased to 2000ms
  assert.equal(manager.getCurrentDelayMs(), 4000); // Next capped at 4000ms

  // Run timer 3, fails again
  const timer3 = queuedTimers.shift()!;
  timer3.cb();
  await new Promise((r) => setImmediate(r));

  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 4000); // Backoff reaches maxDelayMs cap (4000ms)

  // Run timer 4, this time client succeeds!
  client.shouldFailConnect = false;
  const timer4 = queuedTimers.shift()!;
  timer4.cb();
  await new Promise((r) => setImmediate(r));

  // 3. Success resets backoff and status to 'connected'
  assert.equal(manager.status, 'connected');
  assert.equal(resolveStatusDot(manager.status), '●');
  assert.equal(manager.getCurrentDelayMs(), 500, 'Backoff delay resets to initial 500ms on success');
  assert.equal(queuedTimers.length, 0);

  await manager.stop();
});

test('SttSessionManager: real Soniox onError + connect rejection schedules 500ms -> 1000ms -> 2000ms (no double-advance)', async () => {
  type QueuedTimer = { id: number; cb: () => void; ms: number };
  const queuedTimers: QueuedTimer[] = [];
  let nextTimerId = 1;

  const mockSetTimeout = (cb: () => void, ms: number): number => {
    const id = nextTimerId++;
    queuedTimers.push({ id, cb, ms });
    return id;
  };
  const mockClearTimeout = (timerId: unknown): void => {
    const idx = queuedTimers.findIndex((t) => t.id === timerId);
    if (idx !== -1) {
      queuedTimers.splice(idx, 1);
    }
  };

  class ScriptedSonioxWs {
    public static instances: ScriptedSonioxWs[] = [];
    public static failNext = false;
    public readyState = 0;
    private listeners: Record<string, ((e?: any) => void)[]> = {};

    constructor(_url: string, _protocols?: string | string[]) {
      ScriptedSonioxWs.instances.push(this);
      setTimeout(() => {
        if (ScriptedSonioxWs.failNext) {
          this.emit('error', {});
          return;
        }
        this.readyState = 1;
        this.emit('open');
      }, 1);
    }

    public addEventListener(event: string, cb: (e?: any) => void): void {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(cb);
    }

    public removeEventListener(): void {}

    public send(): void {}

    public close(): void {
      this.readyState = 3;
    }

    public emit(event: string, data?: any): void {
      for (const handler of this.listeners[event] || []) {
        handler(data);
      }
    }
  }

  const manager = new SttSessionManager({
    backoff: {
      initialDelayMs: 500,
      multiplier: 2.0,
      maxDelayMs: 10_000,
      jitter: 0,
    },
    setTimeoutFn: mockSetTimeout,
    clearTimeoutFn: mockClearTimeout,
    createClient: () => new SonioxSttClient({ webSocketClass: ScriptedSonioxWs as any }),
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      isActive: true,
      lastGuideMessage: null,
    } as any,
  });

  await manager.start({
    engine: 'soniox',
    mode: 'presentation',
    keys: { soniox: 'test-key', deepgram: '', gemini: '' },
  });

  assert.equal(manager.status, 'connected');
  assert.equal(ScriptedSonioxWs.instances.length, 1);
  assert.equal(queuedTimers.length, 0);
  assert.equal(manager.getCurrentDelayMs(), 500);

  // Drop after connected -> schedules first reconnect after 500ms
  ScriptedSonioxWs.instances[0].emit('error', {});
  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 500);
  assert.equal(manager.getCurrentDelayMs(), 1000);

  // Next attempt fails via BOTH surfaceError(onError) and connect() rejection.
  // It must advance the backoff only ONCE (next timer 1000ms, not 2000ms).
  ScriptedSonioxWs.failNext = true;
  const timer1 = queuedTimers.shift()!;
  timer1.cb();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 1000, 'single backoff advance: 500ms failure -> 1000ms timer');
  assert.equal(manager.getCurrentDelayMs(), 2000);

  // Second failing attempt -> 2000ms timer (not 4000ms)
  const timer2 = queuedTimers.shift()!;
  timer2.cb();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);
  assert.equal(queuedTimers[0].ms, 2000, 'single backoff advance: 1000ms failure -> 2000ms timer');
  assert.equal(manager.getCurrentDelayMs(), 4000);

  // Recovery resets backoff and status
  ScriptedSonioxWs.failNext = false;
  const timer3 = queuedTimers.shift()!;
  timer3.cb();
  await new Promise((r) => setTimeout(r, 25));

  assert.equal(manager.status, 'connected');
  assert.equal(queuedTimers.length, 0);
  assert.equal(manager.getCurrentDelayMs(), 500);

  await manager.stop();
});

test('SttSessionManager: Preserves last final text across reconnections', async () => {
  const client = new MockControllableSttClient();
  const manager = new SttSessionManager({
    createClient: () => client,
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      isActive: true,
      lastGuideMessage: null,
    } as any,
  });

  await manager.start({
    engine: 'soniox',
    mode: 'conversation',
    keys: { soniox: 'test-key', deepgram: '', gemini: '' },
  });

  // Emit an interim transcript
  client.simulateTranscript('Hello world interim', false);
  assert.equal(manager.lastFinalTranscript, '');

  // Emit a final transcript
  client.simulateTranscript('Welcome to the JAVIS presentation', true);
  assert.equal(manager.lastFinalTranscript, 'Welcome to the JAVIS presentation');

  // Emit another interim transcript
  client.simulateTranscript('Next sentence coming...', false);
  // Last final transcript remains unchanged
  assert.equal(manager.lastFinalTranscript, 'Welcome to the JAVIS presentation');

  // Trigger drop
  client.simulateSocketError();
  assert.equal(manager.status, 'reconnecting');
  // Reconnecting state still preserves the last final text!
  assert.equal(manager.lastFinalTranscript, 'Welcome to the JAVIS presentation');

  await manager.stop();
});

test('SttSessionManager: stop() cancels reconnect timers, disconnects socket, and cleans up completely (0 leak)', async () => {
  const queuedTimers: Array<{ cb: () => void; id: number }> = [];
  let timerCancelled = false;

  const manager = new SttSessionManager({
    setTimeoutFn: (cb) => {
      const id = 999;
      queuedTimers.push({ cb, id });
      return id;
    },
    clearTimeoutFn: () => {
      timerCancelled = true;
      queuedTimers.length = 0;
    },
    createClient: () => client,
    micBridge: {
      start: async () => true,
      stop: async () => {},
      destroy: () => {},
      onPcmChunk: () => () => {},
      onError: () => () => {},
      isActive: true,
      lastGuideMessage: null,
    } as any,
  });

  const client = new MockControllableSttClient();

  await manager.start({
    engine: 'soniox',
    mode: 'presentation',
    keys: { soniox: 'test-key', deepgram: '', gemini: '' },
  });

  // Trigger socket drop -> backoff timer is scheduled
  client.simulateSocketError();
  assert.equal(manager.status, 'reconnecting');
  assert.equal(queuedTimers.length, 1);

  // Click Stop
  await manager.stop();

  assert.equal(manager.isRunning, false);
  assert.equal(manager.status, 'disconnected');
  assert.equal(resolveStatusDot(manager.status), '!');
  assert.equal(timerCancelled, true);
  assert.equal(queuedTimers.length, 0);
  assert.equal(client.isConnected, false);
});
