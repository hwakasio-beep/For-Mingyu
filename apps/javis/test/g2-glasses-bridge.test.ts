import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk';
import {
  G2GlassesDisplay,
  G2_GLASSES_CONTAINER_ID,
  G2_GLASSES_CONTAINER_NAME,
  G2_GLASSES_DEFAULT_MIN_INTERVAL_MS,
  G2_GLASSES_HEIGHT,
  G2_GLASSES_MAX_LINES,
  G2_GLASSES_WIDTH,
  buildG2StartUpPage,
  formatGlassesFrame,
  type EvenAppGlassesBridgeLike,
} from '../src/display/g2-glasses-bridge.ts';
import { renderDisplay } from '../src/core/display-model.ts';
import type { DisplayViewModel } from '../src/types/display.ts';

function makeVm(lines: string[]): DisplayViewModel {
  return {
    type: 'presentation-normal',
    statusDot: '●',
    currentLines: lines.slice(0, 3).map((text) => ({ text, tone: 'final' as const })),
    previewLine: { text: lines[3] ?? '', tone: 'interim' as const },
    totalLines: lines.map((text) => ({ text, tone: 'final' as const })),
    pageNumber: 1,
    totalPages: 1,
  };
}

function toPlain(value: unknown): any {
  if (value && typeof (value as { toJson?: unknown }).toJson === 'function') {
    return (value as { toJson: () => unknown }).toJson();
  }
  return value;
}

const wait = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class MockGlassesBridge implements EvenAppGlassesBridgeLike {
  public createCalls: unknown[] = [];
  public upgradeCalls: unknown[] = [];
  public startupResult: unknown = 0; // StartUpPageCreateResult.success
  public upgradeResult = true;

  public async createStartUpPageContainer(container: unknown): Promise<unknown> {
    this.createCalls.push(container);
    return this.startupResult;
  }

  public async textContainerUpgrade(container: unknown): Promise<unknown> {
    this.upgradeCalls.push(container);
    return this.upgradeResult;
  }
}

class FakeClock {
  public now = 0;
  private _nextId = 1;
  private _timers = new Map<number, { cb: () => void; at: number }>();

  public nowFn = (): number => this.now;

  public setTimeoutFn = (cb: () => void, ms: number): number => {
    const id = this._nextId++;
    this._timers.set(id, { cb, at: this.now + ms });
    return id;
  };

  public clearTimeoutFn = (timer: unknown): void => {
    if (typeof timer === 'number') this._timers.delete(timer);
  };

  public advance(ms: number): void {
    this.now += ms;
    for (const [id, timer] of [...this._timers.entries()]) {
      if (timer.at <= this.now) {
        this._timers.delete(id);
        timer.cb();
      }
    }
  }

  public get pendingTimers(): number {
    return this._timers.size;
  }
}

test('formatGlassesFrame: joins the 4 rendered lines and pads/truncates cleanly', () => {
  const vm = makeVm(['Line one', 'Line two', 'Line three', 'Preview line']);
  assert.equal(formatGlassesFrame(vm), 'Line one\nLine two\nLine three\nPreview line');

  // Fewer than 4 lines -> padded with blank lines so old rows are cleared.
  assert.equal(formatGlassesFrame(['Only one', 'Two']), 'Only one\nTwo\n\n');

  // More than 4 lines -> capped at 4.
  assert.equal(formatGlassesFrame(['1', '2', '3', '4', '5']), '1\n2\n3\n4');
  assert.equal(G2_GLASSES_MAX_LINES, 4);

  // Embedded newlines inside a line are flattened; trailing spaces trimmed.
  assert.equal(formatGlassesFrame(['A\nB', 'C   ']), 'A B\nC\n\n');

  // Never exceeds the textContainerUpgrade 2000-char limit.
  const huge = 'x'.repeat(5000);
  assert.equal(formatGlassesFrame([huge]).length, 2000);

  // Works with a real renderDisplay() view model as well.
  const realVm = renderDisplay({
    mode: 'presentation',
    scriptLines: ['Good morning team.', 'Second line.', 'Third line.', 'Fourth line.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: null,
  });
  assert.equal(formatGlassesFrame(realVm), 'Good morning team.\nSecond line.\nThird line.\nFourth line.');
});

test('buildG2StartUpPage: valid 576x288 single text container per Even Hub SDK 0.0.16 rules', () => {
  const page = buildG2StartUpPage(makeVm(['Hello', 'World', '', '']));
  assert.equal(page.containerTotalNum, 1);
  assert.equal(page.textObject.length, 1);

  const container = page.textObject[0];
  assert.equal(container.xPosition, 0);
  assert.equal(container.yPosition, 0);
  assert.equal(container.width, G2_GLASSES_WIDTH);
  assert.equal(container.height, G2_GLASSES_HEIGHT);
  assert.equal(container.width, 576);
  assert.equal(container.height, 288);
  assert.equal(container.containerID, G2_GLASSES_CONTAINER_ID);
  assert.equal(container.containerName, G2_GLASSES_CONTAINER_NAME);
  assert.ok(container.containerName.length <= 16);
  assert.equal(container.isEventCapture, 1);
  assert.equal(container.borderWidth, 0);
  assert.equal(container.borderColor, 5);
  assert.equal(container.paddingLength, 4);
  assert.equal(container.textColor, 4);
  assert.equal(container.content, 'Hello\nWorld\n\n');

  // The real SDK validator accepts the page layout.
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });

  // Startup content is capped to the SDK's 1000-char create limit.
  const big = buildG2StartUpPage(['y'.repeat(2000)]);
  assert.ok(big.textObject[0].content.length <= 1000);
  assert.deepEqual(validateEvenHubPageContainer(big), { valid: true });
});

test('G2GlassesDisplay: creates startup page once, then pushes changed frames via textContainerUpgrade with dedupe', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm1 = makeVm(['A1', 'A2', 'A3', 'A4']);
  const vm2 = makeVm(['B1', 'B2', 'B3', 'B4']);

  assert.equal(await display.ensureStartupPage(vm1), true);
  assert.equal(display.isReady, true);
  assert.equal(bridge.createCalls.length, 1);
  assert.equal(bridge.upgradeCalls.length, 0);

  const startup = toPlain(bridge.createCalls[0]);
  assert.equal(startup.containerTotalNum, 1);
  assert.equal(startup.textObject[0].width, 576);
  assert.equal(startup.textObject[0].height, 288);
  assert.equal(startup.textObject[0].content, formatGlassesFrame(vm1));

  display.update(vm2);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);
  const upgrade = toPlain(bridge.upgradeCalls[0]);
  assert.equal(upgrade.containerID, G2_GLASSES_CONTAINER_ID);
  assert.equal(upgrade.containerName, G2_GLASSES_CONTAINER_NAME);
  assert.equal(upgrade.content, formatGlassesFrame(vm2));

  // Identical frame -> no extra BLE traffic.
  display.update(vm2);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);

  // Changed frame -> pushed again.
  display.update(vm1);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  assert.equal(toPlain(bridge.upgradeCalls[1]).content, formatGlassesFrame(vm1));

  display.dispose();
});

test('G2GlassesDisplay: first update() auto-creates the startup page with that frame', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm = makeVm(['Welcome', 'to', 'JAVIS', 'Demo']);

  display.update(vm);
  await wait();

  assert.equal(bridge.createCalls.length, 1);
  assert.equal(toPlain(bridge.createCalls[0]).textObject[0].content, formatGlassesFrame(vm));
  assert.equal(display.isReady, true);
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(display.lastSentContent, formatGlassesFrame(vm));

  display.dispose();
});

test('G2GlassesDisplay: throttles rapid updates and only sends the latest frame', async () => {
  const clock = new FakeClock();
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({
    bridge,
    minUpdateIntervalMs: G2_GLASSES_DEFAULT_MIN_INTERVAL_MS,
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });

  const vmA = makeVm(['A1', 'A2', 'A3', 'A4']);
  const vmB = makeVm(['B1', 'B2', 'B3', 'B4']);
  const vmC = makeVm(['C1', 'C2', 'C3', 'C4']);
  const vmD = makeVm(['D1', 'D2', 'D3', 'D4']);

  await display.ensureStartupPage(vmA); // t=0, startup content = A
  assert.equal(bridge.createCalls.length, 1);

  // While speech streams in, several interim frames arrive within the 120ms window.
  clock.advance(10); // t=10
  display.update(vmB);
  clock.advance(10); // t=20
  display.update(vmC);

  assert.equal(clock.pendingTimers, 1, 'one trailing throttle timer queued');
  assert.equal(bridge.upgradeCalls.length, 0);

  clock.advance(99); // t=119 -> still throttled
  await wait();
  assert.equal(bridge.upgradeCalls.length, 0);

  clock.advance(1); // t=120 -> trailing flush of only the latest frame (C)
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);
  assert.equal(toPlain(bridge.upgradeCalls[0]).content, formatGlassesFrame(vmC));
  assert.equal(display.pendingContent, null);

  // Duplicate of the sent frame -> nothing queued.
  display.update(vmC);
  clock.advance(200);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);
  assert.equal(clock.pendingTimers, 0);

  // Once the throttle window has elapsed, a new frame is sent immediately.
  display.update(vmD);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  assert.equal(toPlain(bridge.upgradeCalls[1]).content, formatGlassesFrame(vmD));
  assert.equal(clock.pendingTimers, 0);

  // Frames arriving right after that are throttled into one trailing send (latest only).
  const vmE = makeVm(['E1', 'E2', 'E3', 'E4']);
  const vmF = makeVm(['F1', 'F2', 'F3', 'F4']);
  display.update(vmE);
  display.update(vmF);
  assert.equal(clock.pendingTimers, 1);
  clock.advance(120);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 3);
  assert.equal(toPlain(bridge.upgradeCalls[2]).content, formatGlassesFrame(vmF));
  assert.equal(clock.pendingTimers, 0);

  display.dispose();
});

test('G2GlassesDisplay: gracefully no-ops when no Even App bridge exists (plain browser)', async () => {
  let resolveCalls = 0;
  const display = new G2GlassesDisplay({
    bridgeResolver: async () => {
      resolveCalls += 1;
      return null;
    },
    minUpdateIntervalMs: 0,
  });

  display.update(makeVm(['A', 'B', 'C', 'D']));
  const ready = await display.ensureStartupPage();
  await wait();

  assert.equal(ready, false);
  assert.equal(display.isReady, false);
  assert.equal(display.lastSentContent, null);
  assert.ok(resolveCalls >= 1);

  display.update(makeVm(['E', 'F', 'G', 'H']));
  await wait();
  assert.equal(display.isReady, false);

  display.dispose();
  display.update(makeVm(['X', 'Y', 'Z', 'W']));
  await wait();
  assert.equal(display.isReady, false);
});

test('G2GlassesDisplay: one-shot startup rejection stops retries and never sends upgrades', async () => {
  const bridge = new MockGlassesBridge();
  bridge.startupResult = 1; // StartUpPageCreateResult.invalid
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });

  assert.equal(await display.ensureStartupPage(makeVm(['A', '', '', ''])), false);
  assert.equal(display.isReady, false);
  assert.equal(bridge.createCalls.length, 1);

  display.update(makeVm(['B', '', '', '']));
  await wait();

  assert.equal(bridge.createCalls.length, 1, 'createStartUpPageContainer must not be retried');
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(await display.ensureStartupPage(), false);
  assert.equal(bridge.createCalls.length, 1);

  display.dispose();
});

test('G2GlassesDisplay: concurrent ensureStartupPage calls share one createStartUpPageContainer call', async () => {
  let resolveCreate: (value: unknown) => void = () => {};
  let createCalls = 0;
  const bridge: EvenAppGlassesBridgeLike = {
    createStartUpPageContainer: () => {
      createCalls += 1;
      return new Promise((resolve) => {
        resolveCreate = resolve;
      });
    },
    textContainerUpgrade: async () => true,
  };
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm = makeVm(['A', 'B', 'C', 'D']);

  const p1 = display.ensureStartupPage(vm);
  const p2 = display.ensureStartupPage(vm);
  await wait();
  assert.equal(createCalls, 1);

  resolveCreate(0);
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
  assert.equal(createCalls, 1);
  assert.equal(display.isReady, true);

  display.dispose();
});
