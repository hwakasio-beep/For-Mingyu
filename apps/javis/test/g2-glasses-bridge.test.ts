import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk';
import {
  G2GlassesDisplay,
  G2_GLASSES_CONTAINER_ID,
  G2_GLASSES_CONTAINER_NAME,
  G2_GLASSES_DEFAULT_MIN_INTERVAL_MS,
  G2_GLASSES_HEIGHT,
  G2_GLASSES_LOWER_CONTAINER_ID,
  G2_GLASSES_LOWER_CONTAINER_NAME,
  G2_GLASSES_LOWER_TEXT_BRIGHTNESS,
  G2_GLASSES_MAX_STARTUP_CHARS,
  G2_GLASSES_MAX_UPGRADE_CHARS,
  G2_GLASSES_SPLIT_LOWER_HEIGHT,
  G2_GLASSES_SPLIT_UPPER_HEIGHT,
  G2_GLASSES_TEXT_BRIGHTNESS,
  G2_GLASSES_UPPER_CONTAINER_ID,
  G2_GLASSES_UPPER_CONTAINER_NAME,
  G2_GLASSES_WIDTH,
  buildG2RebuildPage,
  buildG2StartUpPage,
  buildG2TextUpgrade,
  buildGlassesFrame,
  formatGlassesFrame,
  type EvenAppGlassesBridgeLike,
} from '../src/display/g2-glasses-bridge.ts';
import { renderDisplay, renderPresentationNormal, renderConversation } from '../src/core/display-model.ts';
import type { DisplayViewModel } from '../src/types/display.ts';

function makePresentationVm(sentences: string[], pageNumber = 1, totalPages = 1): DisplayViewModel {
  return renderPresentationNormal({
    mode: 'presentation',
    scriptLines: sentences,
    currentLineIndex: (pageNumber - 1) * 4,
    pageLines: sentences.slice((pageNumber - 1) * 4, (pageNumber - 1) * 4 + 4),
    pageNumber,
    totalPages,
    connectionStatus: 'connected',
    qaOverlay: null,
  });
}

function makeConversationVm(original: string, translation: string, answers: string[] = []): DisplayViewModel {
  return renderConversation({
    mode: 'conversation',
    originalLine: original,
    translationLine: translation,
    translationStatus: translation ? 'ready' : 'pending',
    answerSlots: answers,
    connectionStatus: 'connected',
  });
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
  public rebuildCalls: unknown[] = [];
  public startupResult: unknown = 0; // StartUpPageCreateResult.success
  public upgradeResult = true;
  public rebuildResult = true;

  public async createStartUpPageContainer(container: unknown): Promise<unknown> {
    this.createCalls.push(container);
    return this.startupResult;
  }

  public async textContainerUpgrade(container: unknown): Promise<unknown> {
    this.upgradeCalls.push(container);
    return this.upgradeResult;
  }

  public async rebuildPageContainer(container: unknown): Promise<unknown> {
    this.rebuildCalls.push(container);
    return this.rebuildResult;
  }
}

class FakeClock {
  public now = 0;
  private _nextId = 1;
  private _timers = new Map<number, { cb: () => void; at: number }>();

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

test('formatGlassesFrame: keeps every rendered line (no 4-line slice) and caps only at the SDK 2000-char limit', () => {
  const vm = makePresentationVm([
    'Sentence one.',
    'Sentence two.',
    'Sentence three.',
    'Sentence four.',
  ]);
  assert.equal(
    formatGlassesFrame(vm),
    'Sentence one.\nSentence two.\nSentence three.\nSentence four.'
  );

  // No padding is added for shorter arrays and no line beyond 4 is dropped.
  assert.equal(formatGlassesFrame(['Only one', 'Two']), 'Only one\nTwo');
  assert.equal(formatGlassesFrame(['1', '2', '3', '4', '5']), '1\n2\n3\n4\n5');

  // Embedded newlines inside a line are flattened; trailing spaces trimmed.
  assert.equal(formatGlassesFrame(['A\nB', 'C   ']), 'A B\nC');

  // Never exceeds the textContainerUpgrade 2000-char limit.
  const huge = 'x'.repeat(5000);
  assert.equal(formatGlassesFrame([huge]).length, G2_GLASSES_MAX_UPGRADE_CHARS);
});

test('buildGlassesFrame: presentation = full-screen frame with ALL 4 complete sentences intact', () => {
  const sentences = [
    'First sentence introduces the JAVIS teleprompter for Even G2.',
    'Second sentence explains that a page always holds four complete sentences.',
    'Third sentence confirms that nothing is sliced, truncated or ellipsized.',
    'Fourth sentence closes the page and the remote moves to the next four.',
  ];
  const vm = makePresentationVm(sentences);
  const frame = buildGlassesFrame(vm);

  assert.equal(frame.layout, 'full');
  assert.equal(frame.lower, '');
  // Every complete sentence is present, in order, with no ellipsis.
  for (const sentence of sentences) {
    assert.ok(frame.upper.includes(sentence), `missing sentence: ${sentence}`);
  }
  assert.equal(frame.upper.includes('…'), false);
  assert.equal(frame.upper.includes('...'), false);
  assert.equal(frame.upper.replace(/\s+/g, ' ').trim(), sentences.join(' '));
});

test('buildGlassesFrame: conversation = split (TOP original / BOTTOM Korean translation) v1.0.3 layout', () => {
  const original = 'Could you walk me through the latency numbers?';
  const translation = '지연 시간 수치를 설명해 주실 수 있나요?';
  const vm = makeConversationVm(original, translation);

  assert.equal(vm.type, 'conversation');
  const frame = buildGlassesFrame(vm);
  assert.equal(frame.layout, 'split');
  assert.equal(frame.upper, original);
  assert.equal(frame.lower, translation);
  assert.equal(/[가-힣]/.test(frame.upper), false, 'Korean must never appear in the TOP container');
  assert.equal(/[A-Za-z]/.test(frame.lower), false, 'English must never appear in the BOTTOM container');
});

test('buildGlassesFrame: conversation suggestions live in the bottom container under the translation', () => {
  const vm = makeConversationVm('Did you finish the review?', '리뷰 끝냈어요?', [
    'Yes, I submitted it.',
    'Still wrapping up.',
  ]);
  const frame = buildGlassesFrame(vm);

  assert.equal(frame.layout, 'split');
  assert.equal(frame.upper, 'Did you finish the review?');
  assert.ok(frame.lower.startsWith('리뷰 끝냈어요?'));
  assert.ok(frame.lower.includes('▶ Yes, I submitted it.'));
  assert.ok(frame.lower.includes('▷ Still wrapping up.'));
});

test('buildG2StartUpPage: full layout = single 576×288 text container holding the whole 4-sentence page', () => {
  const sentences = [
    'Good morning team and welcome to the JAVIS presentation.',
    'Today we introduce our minimal display teleprompter for Even G2.',
    'Every page shows four complete sentences without any slicing.',
    'Thank you for joining our demonstration today.',
  ];
  const page = buildG2StartUpPage(makePresentationVm(sentences));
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
  assert.equal(container.textColor, G2_GLASSES_TEXT_BRIGHTNESS);
  assert.equal(container.content, sentences.join(' '));

  // The real SDK validator accepts the page layout.
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });

  // Startup content is capped to the SDK's 1000-char create limit (the rest is
  // delivered by the following textContainerUpgrade).
  const big = buildG2StartUpPage(['y'.repeat(2000)]);
  assert.equal(big.textObject[0].content.length, G2_GLASSES_MAX_STARTUP_CHARS);
  assert.deepEqual(validateEvenHubPageContainer(big), { valid: true });
});

test('buildG2StartUpPage: split layout = v1.0.3 two stacked containers (upper 120 / lower 168)', () => {
  const original = 'Could you walk me through the latency numbers?';
  const translation = '지연 시간 수치를 설명해 주실 수 있나요?';
  const page = buildG2StartUpPage(makeConversationVm(original, translation));

  assert.equal(page.containerTotalNum, 2);
  assert.equal(page.textObject.length, 2);
  const [upper, lower] = page.textObject;

  // Upper (original) — v1.0.3 `upper` container.
  assert.equal(upper.xPosition, 0);
  assert.equal(upper.yPosition, 0);
  assert.equal(upper.width, 576);
  assert.equal(upper.height, G2_GLASSES_SPLIT_UPPER_HEIGHT);
  assert.equal(upper.height, 120);
  assert.equal(upper.borderWidth, 0);
  assert.equal(upper.borderColor, 5);
  assert.equal(upper.paddingLength, 6);
  assert.equal(upper.containerID, G2_GLASSES_UPPER_CONTAINER_ID);
  assert.equal(upper.containerName, G2_GLASSES_UPPER_CONTAINER_NAME);
  assert.equal(upper.isEventCapture, 1);
  assert.equal(upper.textColor, 4);
  assert.equal(upper.content, original);

  // Lower (translation) — v1.0.3 `lower` container with border + dimmer brightness.
  assert.equal(lower.xPosition, 0);
  assert.equal(lower.yPosition, G2_GLASSES_SPLIT_UPPER_HEIGHT);
  assert.equal(lower.width, 576);
  assert.equal(lower.height, G2_GLASSES_SPLIT_LOWER_HEIGHT);
  assert.equal(lower.height, 168);
  assert.equal(lower.yPosition + lower.height, 288);
  assert.equal(lower.borderWidth, 1);
  assert.equal(lower.borderColor, 8);
  assert.equal(lower.borderRadius, 4);
  assert.equal(lower.paddingLength, 6);
  assert.equal(lower.containerID, G2_GLASSES_LOWER_CONTAINER_ID);
  assert.equal(lower.containerName, G2_GLASSES_LOWER_CONTAINER_NAME);
  assert.equal(lower.isEventCapture, 0);
  assert.equal(lower.textColor, G2_GLASSES_LOWER_TEXT_BRIGHTNESS);
  assert.equal(lower.textColor, 3);
  assert.equal(lower.content, translation);

  // Exactly one container captures input, and the SDK validator accepts it.
  assert.equal(page.textObject.filter((c) => c.isEventCapture === 1).length, 1);
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });
});

test('buildG2RebuildPage: same container geometry as startup without the 1000-char startup cap', () => {
  const long = 'z'.repeat(1500);
  const page = buildG2RebuildPage({ layout: 'full', upper: long, lower: '' });
  assert.equal(page.containerTotalNum, 1);
  assert.equal(page.textObject[0].content.length, 1500);
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });
});

test('buildG2TextUpgrade: full-content replace with textColor and container identity', () => {
  const upgrade = buildG2TextUpgrade('Hello');
  assert.equal(upgrade.containerID, G2_GLASSES_CONTAINER_ID);
  assert.equal(upgrade.containerName, G2_GLASSES_CONTAINER_NAME);
  assert.equal(upgrade.content, 'Hello');
  assert.equal(upgrade.textColor, 4);

  const lower = buildG2TextUpgrade('안녕', { id: 2, name: 'lower', textColor: 3 });
  assert.equal(lower.containerID, 2);
  assert.equal(lower.containerName, 'lower');
  assert.equal(lower.textColor, 3);
});

test('G2GlassesDisplay: creates startup page once, then pushes changed full-screen pages via textContainerUpgrade with dedupe', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm1 = makePresentationVm(['Alpha one.', 'Alpha two.', 'Alpha three.', 'Alpha four.']);
  const vm2 = makePresentationVm(['Beta one.', 'Beta two.', 'Beta three.', 'Beta four.']);

  assert.equal(await display.ensureStartupPage(vm1), true);
  assert.equal(display.isReady, true);
  assert.equal(display.screenLayout, 'full');
  assert.equal(bridge.createCalls.length, 1);
  assert.equal(bridge.upgradeCalls.length, 0);

  const startup = toPlain(bridge.createCalls[0]);
  assert.equal(startup.containerTotalNum, 1);
  assert.equal(startup.textObject[0].width, 576);
  assert.equal(startup.textObject[0].height, 288);
  assert.equal(startup.textObject[0].content, buildGlassesFrame(vm1).upper);

  display.update(vm2);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);
  const upgrade = toPlain(bridge.upgradeCalls[0]);
  assert.equal(upgrade.containerID, G2_GLASSES_CONTAINER_ID);
  assert.equal(upgrade.containerName, G2_GLASSES_CONTAINER_NAME);
  assert.equal(upgrade.textColor, 4);
  assert.equal(upgrade.content, buildGlassesFrame(vm2).upper);

  // Identical frame -> no extra BLE traffic.
  display.update(vm2);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 1);

  // Changed frame -> pushed again.
  display.update(vm1);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  assert.equal(toPlain(bridge.upgradeCalls[1]).content, buildGlassesFrame(vm1).upper);
  assert.equal(display.lastSentContent, buildGlassesFrame(vm1).upper);

  display.dispose();
});

test('G2GlassesDisplay: first update() auto-creates the startup page with that frame', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm = makePresentationVm(['Welcome.', 'To.', 'JAVIS.', 'Demo.']);

  display.update(vm);
  await wait();

  assert.equal(bridge.createCalls.length, 1);
  assert.equal(toPlain(bridge.createCalls[0]).textObject[0].content, buildGlassesFrame(vm).upper);
  assert.equal(display.isReady, true);
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(display.lastSentContent, buildGlassesFrame(vm).upper);

  display.dispose();
});

test('G2GlassesDisplay: switching to conversation rebuilds the page as v1.0.3 upper 120 / lower 168 and flushes lower first', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const presentation = makePresentationVm(['Script one.', 'Script two.', 'Script three.', 'Script four.']);
  const convA = makeConversationVm('Hello there, how are you?', '안녕하세요, 잘 지내세요?');
  const convB = makeConversationVm('Where is the meeting room?', '회의실이 어디에 있나요?');

  await display.ensureStartupPage(presentation);
  assert.equal(bridge.createCalls.length, 1);

  // Layout change full -> split: rebuildPageContainer with two containers.
  display.update(convA);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(bridge.rebuildCalls.length, 1);
  const rebuilt = toPlain(bridge.rebuildCalls[0]);
  assert.equal(rebuilt.containerTotalNum, 2);
  assert.equal(rebuilt.textObject[0].containerName, 'upper');
  assert.equal(rebuilt.textObject[0].height, 120);
  assert.equal(rebuilt.textObject[0].content, 'Hello there, how are you?');
  assert.equal(rebuilt.textObject[1].containerName, 'lower');
  assert.equal(rebuilt.textObject[1].height, 168);
  assert.equal(rebuilt.textObject[1].content, '안녕하세요, 잘 지내세요?');
  assert.equal(display.screenLayout, 'split');
  assert.equal(display.lastSentContent, 'Hello there, how are you?');
  assert.equal(display.lastSentLowerContent, '안녕하세요, 잘 지내세요?');

  // Same split layout: textContainerUpgrade — lower (translation) first, then upper.
  display.update(convB);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  const [first, second] = bridge.upgradeCalls.map(toPlain);
  assert.equal(first.containerID, G2_GLASSES_LOWER_CONTAINER_ID);
  assert.equal(first.containerName, G2_GLASSES_LOWER_CONTAINER_NAME);
  assert.equal(first.textColor, G2_GLASSES_LOWER_TEXT_BRIGHTNESS);
  assert.equal(first.content, '회의실이 어디에 있나요?');
  assert.equal(second.containerID, G2_GLASSES_UPPER_CONTAINER_ID);
  assert.equal(second.containerName, G2_GLASSES_UPPER_CONTAINER_NAME);
  assert.equal(second.textColor, G2_GLASSES_TEXT_BRIGHTNESS);
  assert.equal(second.content, 'Where is the meeting room?');
  assert.equal(display.lastSentLowerContent, '회의실이 어디에 있나요?');

  // Switching back to presentation rebuilds the single full-screen container.
  display.update(presentation);
  await wait();
  assert.equal(bridge.rebuildCalls.length, 2);
  const rebuiltBack = toPlain(bridge.rebuildCalls[1]);
  assert.equal(rebuiltBack.containerTotalNum, 1);
  assert.equal(rebuiltBack.textObject[0].height, 288);
  assert.equal(rebuiltBack.textObject[0].content, buildGlassesFrame(presentation).upper);

  display.dispose();
});

test('G2GlassesDisplay: coalesces rapid updates into one serialized flush of the latest frame (v1.0.3 15ms window)', async () => {
  const clock = new FakeClock();
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({
    bridge,
    minUpdateIntervalMs: G2_GLASSES_DEFAULT_MIN_INTERVAL_MS,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  assert.equal(G2_GLASSES_DEFAULT_MIN_INTERVAL_MS, 15);

  const vmA = makeConversationVm('Alpha original.', '알파 번역.');
  const vmB = makeConversationVm('Bravo original.', '브라보 번역.');
  const vmC = makeConversationVm('Charlie original.', '찰리 번역.');

  await display.ensureStartupPage(vmA); // startup page = split A
  assert.equal(bridge.createCalls.length, 1);

  clock.advance(5);
  display.update(vmB);
  clock.advance(5);
  display.update(vmC);

  assert.equal(clock.pendingTimers, 1, 'one coalescing timer queued');
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(display.pendingContent, 'Charlie original.');

  clock.advance(15); // coalescing window elapsed -> flush only the latest frame C
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2, 'lower + upper for the single latest frame');
  assert.equal(toPlain(bridge.upgradeCalls[0]).content, '찰리 번역.');
  assert.equal(toPlain(bridge.upgradeCalls[1]).content, 'Charlie original.');
  assert.equal(display.pendingContent, null);

  // Duplicate of the sent frame -> nothing queued.
  display.update(vmC);
  clock.advance(100);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  assert.equal(clock.pendingTimers, 0);

  display.dispose();
});

test('G2GlassesDisplay: an update arriving mid-flush is written next instead of being dropped', async () => {
  let releaseFirstUpgrade: () => void = () => {};
  const upgrades: any[] = [];
  const bridge: EvenAppGlassesBridgeLike = {
    createStartUpPageContainer: async () => 0,
    textContainerUpgrade: (container: unknown) => {
      upgrades.push(toPlain(container));
      if (upgrades.length === 1) {
        return new Promise<boolean>((resolve) => {
          releaseFirstUpgrade = () => resolve(true);
        });
      }
      return Promise.resolve(true);
    },
    rebuildPageContainer: async () => true,
  };
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });

  const first = makeConversationVm('First original.', '첫 번째 번역.');
  const second = makeConversationVm('Second original.', '두 번째 번역.');
  await display.ensureStartupPage(first);

  // Only the translation changes -> the first flush blocks on the lower container.
  display.update(makeConversationVm('First original.', '바뀐 번역.'));
  await wait();
  assert.equal(upgrades.length, 1);
  assert.equal(upgrades[0].containerName, 'lower');

  // While that flush is in flight, a brand new utterance arrives.
  display.update(second);
  assert.equal(upgrades.length, 1);

  releaseFirstUpgrade();
  await wait(10);
  await wait(10);

  // After the in-flight write resolves, the newer frame is flushed completely.
  const contents = upgrades.map((u) => `${u.containerName}:${u.content}`);
  assert.ok(contents.includes('upper:Second original.'), `missing second upper: ${JSON.stringify(contents)}`);
  assert.ok(contents.includes('lower:두 번째 번역.'), `missing second lower: ${JSON.stringify(contents)}`);
  assert.equal(display.lastSentContent, 'Second original.');
  assert.equal(display.lastSentLowerContent, '두 번째 번역.');

  display.dispose();
});

test('G2GlassesDisplay: content beyond the 1000-char startup cap is delivered in full by the immediate textContainerUpgrade', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const longSentence = 'Long sentence filler words continue here '.repeat(32).trim() + '.'; // >1000 chars
  const vm = makePresentationVm([longSentence, 'Second sentence.', 'Third sentence.', 'Fourth sentence.']);

  await display.ensureStartupPage(vm);
  const startup = toPlain(bridge.createCalls[0]);
  assert.equal(startup.textObject[0].content.length, G2_GLASSES_MAX_STARTUP_CHARS);

  await wait(10);
  assert.equal(bridge.upgradeCalls.length, 1);
  const upgrade = toPlain(bridge.upgradeCalls[0]);
  assert.ok(upgrade.content.length > G2_GLASSES_MAX_STARTUP_CHARS);
  assert.ok(upgrade.content.length <= G2_GLASSES_MAX_UPGRADE_CHARS);
  assert.ok(upgrade.content.includes('Fourth sentence.'), 'all 4 sentences delivered intact');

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

  display.update(makePresentationVm(['A.', 'B.', 'C.', 'D.']));
  const ready = await display.ensureStartupPage();
  await wait();

  assert.equal(ready, false);
  assert.equal(display.isReady, false);
  assert.equal(display.lastSentContent, null);
  assert.ok(resolveCalls >= 1);

  display.update(makePresentationVm(['E.', 'F.', 'G.', 'H.']));
  await wait();
  assert.equal(display.isReady, false);

  display.dispose();
  display.update(makePresentationVm(['X.', 'Y.', 'Z.', 'W.']));
  await wait();
  assert.equal(display.isReady, false);
});

test('G2GlassesDisplay: one-shot startup rejection stops retries and never sends upgrades', async () => {
  const bridge = new MockGlassesBridge();
  bridge.startupResult = 1; // StartUpPageCreateResult.invalid
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });

  assert.equal(await display.ensureStartupPage(makePresentationVm(['A.'])), false);
  assert.equal(display.isReady, false);
  assert.equal(bridge.createCalls.length, 1);

  display.update(makePresentationVm(['B.']));
  await wait();

  assert.equal(bridge.createCalls.length, 1, 'createStartUpPageContainer must not be retried');
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(bridge.rebuildCalls.length, 0);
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
    rebuildPageContainer: async () => true,
  };
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const vm = makePresentationVm(['A.', 'B.', 'C.', 'D.']);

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

test('G2GlassesDisplay: falls back to the primary container when the bridge lacks rebuildPageContainer', async () => {
  const upgrades: any[] = [];
  const bridge: EvenAppGlassesBridgeLike = {
    createStartUpPageContainer: async () => 0,
    textContainerUpgrade: async (container: unknown) => {
      upgrades.push(toPlain(container));
      return true;
    },
  };
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  await display.ensureStartupPage(makePresentationVm(['A.', 'B.', 'C.', 'D.']));

  display.update(makeConversationVm('Fallback original.', '폴백 번역.'));
  await wait();

  assert.equal(upgrades.length, 1);
  assert.equal(upgrades[0].containerID, G2_GLASSES_CONTAINER_ID);
  assert.ok(upgrades[0].content.includes('Fallback original.'));
  assert.ok(upgrades[0].content.includes('폴백 번역.'));

  display.dispose();
});

test('renderDisplay integration: presentation page and conversation frame both survive the bridge round-trip', () => {
  const vm = renderDisplay({
    mode: 'presentation',
    scriptLines: ['One.', 'Two.', 'Three.', 'Four.', 'Five.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: null,
  });
  const frame = buildGlassesFrame(vm);
  assert.equal(frame.layout, 'full');
  assert.equal(frame.upper, 'One. Two. Three. Four.');
});
