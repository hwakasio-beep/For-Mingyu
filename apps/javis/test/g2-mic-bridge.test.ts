import test from 'node:test';
import assert from 'node:assert/strict';
import {
  G2MicrophoneBridge,
  type EvenAppAudioBridgeLike,
} from '../src/audio/g2-mic-bridge.ts';

class MockAudioBridge implements EvenAppAudioBridgeLike {
  public audioControlCalls: boolean[] = [];
  public shouldFailAudioControl = false;
  public eventListener: ((event: any) => void) | null = null;
  public unsubscribed = false;

  public async audioControl(isOpen: boolean): Promise<boolean> {
    this.audioControlCalls.push(isOpen);
    if (this.shouldFailAudioControl) {
      return false; // Permission denied or error
    }
    return true;
  }

  public onEvenHubEvent(callback: (event: any) => void): () => void {
    this.eventListener = callback;
    return () => {
      this.unsubscribed = true;
      this.eventListener = null;
    };
  }

  public simulateAudioFrame(pcmBytes: Uint8Array): void {
    if (this.eventListener) {
      this.eventListener({
        audioEvent: {
          audioPcm: pcmBytes,
        },
      });
    }
  }
}

test('G2MicrophoneBridge: starts mic, dispatches 16kHz PCM chunks, and stops cleanly', async () => {
  const mockSdkBridge = new MockAudioBridge();
  const bridge = new G2MicrophoneBridge({ bridge: mockSdkBridge });

  const receivedChunks: Uint8Array[] = [];
  bridge.onPcmChunk((chunk) => receivedChunks.push(chunk));

  assert.equal(bridge.isActive, false);

  // 1. Start audio
  const startSuccess = await bridge.start();
  assert.equal(startSuccess, true);
  assert.equal(bridge.isActive, true);
  assert.deepEqual(mockSdkBridge.audioControlCalls, [true]);

  // 2. Dispatch audio frames
  const fakePcm1 = new Uint8Array([0x00, 0x10, 0x20, 0x30]);
  const fakePcm2 = new Uint8Array([0x40, 0x50]);
  mockSdkBridge.simulateAudioFrame(fakePcm1);
  mockSdkBridge.simulateAudioFrame(fakePcm2);

  assert.equal(receivedChunks.length, 2);
  assert.deepEqual(receivedChunks[0], fakePcm1);
  assert.deepEqual(receivedChunks[1], fakePcm2);

  // 3. Stop audio
  await bridge.stop();
  assert.equal(bridge.isActive, false);
  assert.deepEqual(mockSdkBridge.audioControlCalls, [true, false]);
  assert.equal(mockSdkBridge.unsubscribed, true);

  // Frames after stop are ignored
  mockSdkBridge.simulateAudioFrame(new Uint8Array([0x99]));
  assert.equal(receivedChunks.length, 2);
});

test('G2MicrophoneBridge: permission denied / failure surfaces 1-line guidance without blank screen', async () => {
  const mockSdkBridge = new MockAudioBridge();
  mockSdkBridge.shouldFailAudioControl = true; // Returns false

  const bridge = new G2MicrophoneBridge({ bridge: mockSdkBridge });

  let errorCaptured: Error | null = null;
  let guideCaptured: string | null = null;

  bridge.onError((err, guide) => {
    errorCaptured = err;
    guideCaptured = guide;
  });

  const startSuccess = await bridge.start();
  assert.equal(startSuccess, false);
  assert.equal(bridge.isActive, false);
  assert.ok(errorCaptured !== null);
  assert.equal(guideCaptured, '마이크 권한 필요');
  assert.equal(bridge.lastGuideMessage, '마이크 권한 필요');
});

test('G2MicrophoneBridge: handles missing bridge runtime with 1-line guidance', async () => {
  const bridge = new G2MicrophoneBridge({
    bridgeResolver: async () => null,
  });

  let guideCaptured: string | null = null;
  bridge.onError((_err, guide) => {
    guideCaptured = guide;
  });

  const success = await bridge.start();
  assert.equal(success, false);
  assert.equal(guideCaptured, 'G2 마이크 브리지 없음');
});

test('G2MicrophoneBridge: calls createStartUpPageContainer before audioControl(true) for hardware readiness', async () => {
  const callOrder: string[] = [];
  let capturedContainer: any = null;
  const mockBridge: EvenAppAudioBridgeLike = {
    async createStartUpPageContainer(container: unknown) {
      callOrder.push('createStartUpPageContainer');
      capturedContainer = container;
      return { errCode: 0 };
    },
    async audioControl(isOpen: boolean) {
      callOrder.push(`audioControl:${isOpen}`);
      return true;
    },
    onEvenHubEvent() {
      return () => {};
    },
  };

  const bridge = new G2MicrophoneBridge({ bridge: mockBridge });
  const started = await bridge.start();

  assert.equal(started, true);
  assert.deepEqual(callOrder, ['createStartUpPageContainer', 'audioControl:true']);

  // The default startup page is a valid 576x288 text container (not an empty object),
  // otherwise createStartUpPageContainer returns invalid on real glasses.
  assert.ok(capturedContainer);
  assert.equal(capturedContainer.containerTotalNum, 1);
  assert.equal(capturedContainer.textObject.length, 1);
  assert.equal(capturedContainer.textObject[0].width, 576);
  assert.equal(capturedContainer.textObject[0].height, 288);
  assert.equal(capturedContainer.textObject[0].isEventCapture, 1);
});

test('G2MicrophoneBridge: awaits an injected ensureStartupPage hook instead of creating its own startup page', async () => {
  const callOrder: string[] = [];
  let ownCreateCalls = 0;
  const mockBridge: EvenAppAudioBridgeLike = {
    async createStartUpPageContainer() {
      ownCreateCalls += 1;
      callOrder.push('ownCreateStartUpPageContainer');
      return 0;
    },
    async audioControl(isOpen: boolean) {
      callOrder.push(`audioControl:${isOpen}`);
      return true;
    },
    onEvenHubEvent() {
      return () => {};
    },
  };

  const bridge = new G2MicrophoneBridge({
    bridge: mockBridge,
    ensureStartupPage: async () => {
      callOrder.push('ensureStartupPage');
      return true;
    },
  });
  const started = await bridge.start();

  assert.equal(started, true);
  assert.equal(ownCreateCalls, 0, 'startup page must be owned by the glasses display adapter');
  assert.deepEqual(callOrder, ['ensureStartupPage', 'audioControl:true']);
});
