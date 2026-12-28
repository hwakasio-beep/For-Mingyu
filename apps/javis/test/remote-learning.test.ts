import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PageProMaxRemoteController,
  REMOTE_CLICK_JITTER_PX,
  REMOTE_DOUBLE_CLICK_WINDOW_MS,
  REMOTE_LEARNING_TIMEOUT_MS,
  REMOTE_BINDINGS_STORAGE_KEY,
  bindingFromSignal,
  clearRemoteBindings,
  describeRemoteBinding,
  formatRawRemoteSignal,
  loadRemoteBindings,
  saveRemoteBindings,
  type RemoteBindingStorageLike,
  type RemoteBindings,
} from '../src/index.ts';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { G2GlassesDisplay } from '../src/display/g2-glasses-bridge.ts';
import type { GeminiApiClient } from '../src/gemini/gemini-client.ts';
import type { SttSessionManager } from '../src/stt/stt-session-manager.ts';
import type { RemoteActionPayload } from '../src/types/remote.ts';

function createMemoryStorage(): RemoteBindingStorageLike & { dump: Map<string, string> } {
  const dump = new Map<string, string>();
  return {
    dump,
    getItem: (key: string) => dump.get(key) ?? null,
    setItem: (key: string, value: string) => {
      dump.set(key, value);
    },
    removeItem: (key: string) => {
      dump.delete(key);
    },
  };
}

const BODY = { tagName: 'BODY' } as unknown as EventTarget;
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function keyEvent(key: string, extra: Record<string, unknown> = {}) {
  let prevented = false;
  return {
    event: {
      key,
      code: key,
      keyCode: 40,
      repeat: false,
      target: BODY,
      preventDefault: () => {
        prevented = true;
      },
      ...extra,
    } as any,
    wasPrevented: () => prevented,
  };
}

function tap(controller: PageProMaxRemoteController, x = 100, y = 100): boolean {
  const down = controller.handlePress(
    { pointerType: 'mouse', clientX: x, clientY: y, target: BODY },
    'pointerdown'
  );
  const up = controller.handlePress(
    { pointerType: 'mouse', clientX: x, clientY: y, target: BODY },
    'pointerup'
  );
  return down || up;
}

test('Remote bindings helpers: raw signal formatting, labels and binding capture', () => {
  assert.equal(formatRawRemoteSignal({ kind: 'key', key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }), 'key=ArrowDown | code=ArrowDown | keyCode=40');
  assert.equal(formatRawRemoteSignal({ kind: 'wheel', deltaY: 100 }), 'wheel deltaY=+100');
  assert.equal(formatRawRemoteSignal({ kind: 'wheel', deltaY: -120 }), 'wheel deltaY=-120');
  assert.equal(formatRawRemoteSignal({ kind: 'cursor', deltaY: 84 }), 'move=+84px');
  assert.equal(formatRawRemoteSignal({ kind: 'click' }), 'btn=click');
  assert.equal(formatRawRemoteSignal({ kind: 'double-click' }), 'btn=2번 클릭');
  assert.equal(formatRawRemoteSignal({ kind: 'contextmenu' }), 'btn=right-click');

  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'key', key: 'ArrowDown', code: 'ArrowDown' })!), '키: ArrowDown');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'wheel', deltaY: 50 })!), '휠 아래');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'wheel', deltaY: -50 })!), '휠 위');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'cursor', deltaY: 40 })!), '휠 아래');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'click' })!), '버튼: click');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'double-click' })!), '2번 클릭');
  assert.equal(describeRemoteBinding(bindingFromSignal({ kind: 'contextmenu' })!), '우클릭');
  assert.equal(REMOTE_DOUBLE_CLICK_WINDOW_MS, 400);
  assert.equal(REMOTE_CLICK_JITTER_PX, 12);
  assert.equal(REMOTE_LEARNING_TIMEOUT_MS >= 5000 && REMOTE_LEARNING_TIMEOUT_MS <= 8000, true);
  assert.equal(REMOTE_BINDINGS_STORAGE_KEY, 'javis.remoteBindings.v1');
});

test('2-slot learning: tapping/arming a slot captures a keyboard key, labels it 키: ArrowDown, persists it and uses it', () => {
  const storage = createMemoryStorage();
  const actions: RemoteActionPayload[] = [];
  const rawLines: string[] = [];
  let uiChanges = 0;
  let now = 1000;
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    nowFn: () => now,
    onAction: (p) => actions.push(p),
    storage,
    onRawSignal: (line) => rawLines.push(line),
    onRemoteUiChange: () => {
      uiChanges += 1;
    },
  });

  controller.beginLearning('next');
  assert.equal(controller.getListeningSlot(), 'next');
  assert.equal(controller.getBindings().next, null);
  assert.ok(uiChanges >= 1);

  // Pressing ArrowDown while listening binds it to `next` and does NOT turn a page.
  const { event, wasPrevented } = keyEvent('ArrowDown');
  assert.equal(controller.handleKeyDown(event), true);
  assert.equal(wasPrevented(), true);
  assert.deepEqual(controller.getBindings().next, {
    type: 'key',
    key: 'ArrowDown',
    code: 'ArrowDown',
  });
  assert.equal(controller.getListeningSlot(), null);
  assert.equal(actions.length, 0);
  assert.equal(rawLines[rawLines.length - 1], 'key=ArrowDown | code=ArrowDown | keyCode=40');
  assert.equal(describeRemoteBinding(controller.getBindings().next!), '키: ArrowDown');

  // Persisted in localStorage key `javis.remoteBindings.v1`.
  const stored = JSON.parse(storage.dump.get('javis.remoteBindings.v1')!);
  assert.deepEqual(stored.next, { type: 'key', key: 'ArrowDown', code: 'ArrowDown' });
  assert.equal(storage.dump.has('javis.remoteBindings.v1'), true);

  // The learned key now drives the real page command.
  now += 300;
  const press = keyEvent('ArrowDown');
  assert.equal(controller.handleKeyDown(press.event), true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');
  assert.equal(actions[0].source, 'keyboard');

  // Learned mapping survives a controller restart (app relaunch) from localStorage.
  controller.destroy();
  const actions2: RemoteActionPayload[] = [];
  const restarted = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    nowFn: () => 10_000,
    onAction: (p) => actions2.push(p),
    storage,
  });
  assert.deepEqual(restarted.getBindings().next, {
    type: 'key',
    key: 'ArrowDown',
    code: 'ArrowDown',
  });
  assert.equal(restarted.handleKeyDown(keyEvent('ArrowDown').event), true);
  assert.equal(actions2[0].command, 'next');
  restarted.destroy();
});

test('2-slot learning: wheel, cursor-wheel (+/-) and right-click are captured with direction labels and override defaults', () => {
  const storage = createMemoryStorage();
  const actions: RemoteActionPayload[] = [];
  let now = 5000;
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    nowFn: () => now,
    onAction: (p) => actions.push(p),
    storage,
  });

  // Learn wheel UP for `next` (opposite of the default direction).
  controller.beginLearning('next');
  assert.equal(controller.handleWheel({ deltaY: -120, target: BODY, preventDefault: () => {} }), true);
  assert.deepEqual(controller.getBindings().next, { type: 'wheel', direction: 'up' });
  assert.equal(describeRemoteBinding(controller.getBindings().next!), '휠 위');
  assert.equal(actions.length, 0);

  // Wheel up now goes NEXT (learned override of the default prev).
  now += 300;
  assert.equal(controller.handleWheel({ deltaY: -100, target: BODY, preventDefault: () => {} }), true);
  assert.equal(actions[0].command, 'next');

  // Learn cursor-wheel movement DOWN for `prev` via pointermove (Page Pro Max cursor wheel).
  now += 1000; // let the previous wheel's 600ms cursor-suppression window pass
  controller.beginLearning('prev');
  assert.equal(
    controller.handlePointerMove(
      { clientY: 120, movementY: 40, pointerType: 'mouse', buttons: 0, target: BODY },
      'pointermove'
    ),
    true
  );
  assert.deepEqual(controller.getBindings().prev, { type: 'wheel', direction: 'down' });
  assert.equal(describeRemoteBinding(controller.getBindings().prev!), '휠 아래');

  // Cursor wheel down now goes PREV (learned override of default next).
  now += 1000;
  assert.equal(
    controller.handlePointerMove(
      { clientY: 200, movementY: 90, pointerType: 'mouse', buttons: 0, target: BODY },
      'pointermove'
    ),
    true
  );
  assert.equal(actions[1].command, 'prev');

  // Right click (contextmenu) learned for `next`.
  now += 1000;
  controller.restoreDefaultBindings();
  controller.beginLearning('next');
  assert.equal(controller.handlePress({ target: BODY, button: 2 }, 'contextmenu'), true);
  assert.deepEqual(controller.getBindings().next, { type: 'contextmenu' });
  assert.equal(describeRemoteBinding(controller.getBindings().next!), '우클릭');
  now += 300;
  controller.handlePress({ target: BODY, button: 2 }, 'contextmenu');
  assert.equal(actions[actions.length - 1].command, 'next');

  controller.destroy();
});

test('2-slot learning: single click binds 버튼: click and double click binds 2번 클릭', async () => {
  const storage = createMemoryStorage();
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (p) => actions.push(p),
    storage,
  });

  // Single click (after the 400ms double-click window expires) binds `click`.
  controller.beginLearning('prev');
  assert.equal(tap(controller), true);
  assert.equal(controller.getListeningSlot(), 'prev', 'still deciding between click and double-click');
  await wait(440);
  assert.deepEqual(controller.getBindings().prev, { type: 'click' });
  assert.equal(describeRemoteBinding(controller.getBindings().prev!), '버튼: click');
  assert.equal(actions.length, 0);

  // Learned single click drives `prev` after the 400ms window.
  assert.equal(tap(controller), true);
  await wait(440);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'prev');

  // Double click within 400ms binds `double-click`.
  await wait(300);
  controller.beginLearning('next');
  tap(controller);
  await wait(80);
  tap(controller);
  assert.deepEqual(controller.getBindings().next, { type: 'double-click' });
  assert.equal(describeRemoteBinding(controller.getBindings().next!), '2번 클릭');
  assert.equal(actions.length, 1, 'learning capture never fires a page turn');

  // Learned double click drives `next` immediately on the second release.
  await wait(300);
  tap(controller);
  await wait(80);
  tap(controller);
  assert.equal(actions.length, 2);
  assert.equal(actions[1].command, 'next');

  controller.destroy();
});

test('2-slot learning: the 5s listening window times out back to normal state', async () => {
  let uiChanges = 0;
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: () => {},
    storage: createMemoryStorage(),
    learningTimeoutMs: 60,
    onRemoteUiChange: () => {
      uiChanges += 1;
    },
  });
  controller.beginLearning('next');
  assert.equal(controller.getListeningSlot(), 'next');
  assert.equal(uiChanges, 1, 'beginLearning notifies the UI (amber state)');
  await wait(110);
  assert.equal(controller.getListeningSlot(), null);
  assert.equal(controller.getBindings().next, null);
  assert.equal(uiChanges >= 2, true, 'timeout notifies the UI to leave the amber state');
  controller.destroy();
});

test('2-slot learning: basic/default restore removes learned bindings from localStorage', () => {
  const storage = createMemoryStorage();
  saveRemoteBindings({ prev: { type: 'key', key: 'A' }, next: { type: 'click' } }, storage);
  assert.deepEqual(loadRemoteBindings(storage), {
    prev: { type: 'key', key: 'A' },
    next: { type: 'click' },
  });

  const controller = new PageProMaxRemoteController({
    isEnabled: true,
    onAction: () => {},
    storage,
  });
  assert.deepEqual(controller.getBindings().prev, { type: 'key', key: 'A' });
  controller.restoreDefaultBindings();
  assert.equal(controller.getBindings().prev, null);
  assert.equal(controller.getBindings().next, null);
  assert.equal(storage.dump.has(REMOTE_BINDINGS_STORAGE_KEY), false);
  // Malformed JSON in storage never crashes loading.
  storage.setItem(REMOTE_BINDINGS_STORAGE_KEY, '{not-json');
  assert.deepEqual(loadRemoteBindings(storage), { prev: null, next: null });
  // Invalid binding shapes are ignored.
  storage.setItem(REMOTE_BINDINGS_STORAGE_KEY, JSON.stringify({ prev: { type: 'bogus' }, next: { type: 'key', key: '' } }));
  assert.deepEqual(loadRemoteBindings(storage), { prev: null, next: null });
  controller.destroy();
});

test('테스트 mode: a matched remote press flashes the matching slot and never turns the page', () => {
  const actions: RemoteActionPayload[] = [];
  const flashes: string[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (p) => actions.push(p),
    storage: createMemoryStorage(),
    onTestFlash: (slot) => flashes.push(slot),
  });

  controller.setTestMode(true);
  assert.equal(controller.isTestMode(), true);

  // Default mappings flash the matching slot.
  controller.handleKeyDown(keyEvent('ArrowDown').event); // default next
  controller.handleKeyDown(keyEvent('ArrowUp').event); // default prev
  controller.handleWheel({ deltaY: 100, target: BODY, preventDefault: () => {} }); // default next
  assert.deepEqual(flashes, ['next', 'prev', 'next']);
  assert.equal(actions.length, 0, 'test mode never fires page commands');

  // Learned binding also flashes its own slot.
  controller.setTestMode(false);
  controller.beginLearning('prev');
  controller.handleKeyDown(keyEvent('MediaPlayPause').event);
  controller.setTestMode(true);
  flashes.length = 0;
  controller.handleKeyDown(keyEvent('MediaPlayPause').event);
  assert.deepEqual(flashes, ['prev']);
  assert.equal(actions.length, 0);

  controller.setTestMode(false);
  controller.handleKeyDown(keyEvent('MediaPlayPause').event);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'prev');
  controller.destroy();
});

test('2-slot learning: events inside INPUT / TEXTAREA / SELECT / contentEditable are strictly ignored (no capture, no raw readout, no action)', () => {
  const rawLines: string[] = [];
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    isEnabled: true,
    onAction: (p) => actions.push(p),
    storage: createMemoryStorage(),
    onRawSignal: (line) => rawLines.push(line),
  });
  controller.beginLearning('next');

  const editableTargets = [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true },
  ];

  for (const target of editableTargets) {
    const t = target as unknown as EventTarget;
    assert.equal(controller.handleKeyDown(keyEvent('ArrowDown', { target: t }).event), false);
    assert.equal(controller.handleWheel({ deltaY: 100, target: t, preventDefault: () => {} }), false);
    assert.equal(
      controller.handlePress({ pointerType: 'mouse', clientX: 1, clientY: 2, target: t }, 'pointerdown'),
      false
    );
    assert.equal(
      controller.handlePress({ pointerType: 'mouse', clientX: 1, clientY: 2, target: t }, 'pointerup'),
      false
    );
    assert.equal(controller.handlePress({ target: t }, 'click'), false);
    assert.equal(controller.handlePress({ target: t }, 'contextmenu'), false);
  }

  assert.deepEqual(rawLines, [], 'typed text / field events never reach the raw readout');
  assert.equal(controller.getListeningSlot(), 'next', 'learning stays armed but never captures a field event');
  assert.equal(controller.getBindings().next, null);
  assert.equal(actions.length, 0);
  controller.destroy();
});

test('click detection: 400ms double-click window, <=12px jitter tolerance and duplicate pointerup/click/dblclick suppression', async () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (p) => actions.push(p),
    storage: createMemoryStorage(),
  });
  assert.equal(controller.getDoubleClickWindowMs(), 400);

  // Jitter 12px (within tolerance) counts as a click.
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerdown');
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 112, clientY: 100, target: BODY }, 'pointerup'),
    true
  );
  // Duplicates from the same physical press are suppressed.
  assert.equal(controller.handlePress({ pointerType: 'mouse', clientX: 112, clientY: 100, target: BODY }, 'pointerup'), false);
  assert.equal(controller.handlePress({ clientX: 112, clientY: 100, target: BODY }, 'click'), false);
  assert.equal(controller.handlePress({ target: BODY }, 'dblclick'), false);
  await wait(440);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');

  // Jitter 13px (> 12px) is a drag: ignored.
  await wait(300);
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerdown');
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 113, clientY: 100, target: BODY }, 'pointerup'),
    false
  );
  await wait(440);
  assert.equal(actions.length, 1, 'drag beyond jitter tolerance must not fire a click');

  // Two clicks separated by 350ms (< 400ms window) = double click => single prev.
  await wait(100);
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerdown');
  controller.handlePress({ pointerType: 'mouse', clientX: 101, clientY: 100, target: BODY }, 'pointerup');
  await wait(350);
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 101, target: BODY }, 'pointerdown');
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 102, target: BODY }, 'pointerup');
  assert.equal(controller.handlePress({ target: BODY }, 'dblclick'), false);
  await wait(50);
  assert.equal(actions.length, 2);
  assert.equal(actions[1].command, 'prev');

  // Two clicks separated by 450ms (> 400ms) = two single clicks => two next.
  await wait(300);
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerdown');
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerup');
  await wait(450);
  assert.equal(actions.length, 3);
  assert.equal(actions[2].command, 'next');
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerdown');
  controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: BODY }, 'pointerup');
  await wait(450);
  assert.equal(actions.length, 4);
  assert.equal(actions[3].command, 'next');

  controller.destroy();
});

// ---------------------------------------------------------------------------
// Companion-view phone UI integration (2-slot learning card)
// ---------------------------------------------------------------------------

type FakeListener = { type: string; fn: (event: any) => void; options?: any };

function createFakeWindow(storage: RemoteBindingStorageLike) {
  const listeners: FakeListener[] = [];
  const win: any = {
    localStorage: storage,
    addEventListener: (type: string, fn: (event: any) => void, options?: any) => {
      listeners.push({ type, fn, options });
    },
    removeEventListener: (type: string, fn: (event: any) => void) => {
      const index = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (index >= 0) listeners.splice(index, 1);
    },
    dispatch: (type: string, event: any) => {
      for (const listener of listeners.filter((l) => l.type === type)) {
        listener.fn(event);
      }
    },
  };
  return win;
}

function createFakeDomContainer(): HTMLElement {
  const elements = new Map<string, any>();
  const container: any = {
    innerHTML: '',
    querySelector(selector: string) {
      if (!selector.startsWith('#')) return null;
      const id = selector.slice(1);
      if (!elements.has(id)) {
        const el: any = {
          id,
          style: {},
          textContent: '',
          value: '',
          files: [],
          innerHTML: '',
          scrollTop: 0,
          scrollHeight: 0,
          click: () => {},
          setAttribute: () => {},
          addEventListener: (event: string, cb: any) => {
            el[`on_${event}`] = cb;
          },
        };
        elements.set(id, el);
      }
      return elements.get(id);
    },
  };
  return container as HTMLElement;
}

test('companion-view UI: 2-slot learning card turns amber → green, shows raw readout, persists, flashes in test mode and learned buttons drive pages/Q&A dismiss', async () => {
  const storage = createMemoryStorage();
  const win = createFakeWindow(storage);
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  (globalThis as any).window = win;
  delete (globalThis as any).document;

  try {
    const container = createFakeDomContainer();
    const mockSessionManager = {
      status: 'disconnected',
      setCallbacks: () => {},
      setTranslationHook: () => {},
      destroy: () => {},
    } as unknown as SttSessionManager;
    const mockGemini = {
      preloadPresentationScript: () => {},
      setOnTranslationError: () => {},
      generatePresentationAnswer: async () => ({
        koreanMeaning: '핵심 이점은 무엇인가요?',
        recommendedAnswer: 'It reduces jitter.',
        isGrounded: true,
      }),
    } as unknown as GeminiApiClient;

    const handle = mountCompanionView(container, {
      sessionManager: mockSessionManager,
      geminiClient: mockGemini,
      glassesDisplay: new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 }),
    });

    const scriptSession = handle.getScriptSession()!;
    const qaManager = handle.getPresentationQaManager()!;
    const badgePrev = container.querySelector('#remoteSlotPrevBadge') as any;
    const badgeNext = container.querySelector('#remoteSlotNextBadge') as any;
    const signalNext = container.querySelector('#remoteSlotNextSignal') as any;
    const hintNext = container.querySelector('#remoteSlotNextHint') as any;
    const slotNext = container.querySelector('#remoteSlotNext') as any;
    const rawReadout = container.querySelector('#remoteRawReadout') as any;

    // Initial default state.
    assert.equal(badgeNext.textContent, '기본값');
    assert.ok(signalNext.textContent.includes('1번 클릭'));
    assert.equal(rawReadout.textContent, '(없음)');
    assert.ok(container.innerHTML.includes('리모컨 버튼 직접 연결 (2칸 학습)'));
    assert.ok(container.innerHTML.includes('방금 감지된 원본 신호'));
    assert.ok(container.innerHTML.includes('기본값으로 복원'));
    assert.ok(container.innerHTML.includes('테스트'));
    assert.ok(container.innerHTML.includes('이전 페이지'));
    assert.ok(container.innerHTML.includes('다음 페이지 &gt;'));

    // 1) Tap the next slot → amber `신호 기다리는 중`.
    slotNext.on_click();
    assert.equal(badgeNext.textContent, '신호 기다리는 중');
    assert.ok(slotNext.style.border.includes('f59e0b'));
    assert.equal(signalNext.textContent, '인식 대기중…');
    assert.ok(hintNext.textContent.includes('5초'));

    // 2) Press ArrowDown on the remote → captured & bound (`등록 완료`, `키: ArrowDown`).
    const dispatchKey = (key: string, extra: Record<string, unknown> = {}) => {
      win.dispatch('keydown', {
        key,
        code: key,
        keyCode: 40,
        repeat: false,
        target: { tagName: 'BODY' },
        preventDefault: () => {},
        ...extra,
      });
    };
    dispatchKey('ArrowDown');
    assert.equal(badgeNext.textContent, '등록 완료');
    assert.ok(slotNext.style.border.includes('34d399'));
    assert.equal(signalNext.textContent, '키: ArrowDown');
    assert.equal(rawReadout.textContent, 'key=ArrowDown | code=ArrowDown | keyCode=40');
    assert.ok(hintNext.textContent.includes('다시 탭하면 재설정'));
    assert.equal(JSON.parse(storage.dump.get('javis.remoteBindings.v1')!).next.key, 'ArrowDown');
    assert.equal(scriptSession.getCurrentPageIndex(), 0, 'capturing never turns a page');

    // 3) Learned button drives the real presentation page turn.
    dispatchKey('ArrowDown');
    assert.equal(scriptSession.getCurrentPageIndex(), 1);

    // 4) Test mode: pressing the remote flashes the matching slot green, no page turn.
    const btnTest = container.querySelector('#btnRemoteTest') as any;
    btnTest.on_click();
    assert.ok(btnTest.textContent.includes('테스트'));
    assert.ok(btnTest.textContent.includes('켜짐'));
    await wait(300);
    dispatchKey('ArrowDown');
    assert.equal(badgeNext.textContent, '테스트 일치');
    assert.equal(scriptSession.getCurrentPageIndex(), 1, 'test mode never turns the page');
    await wait(500);
    assert.equal(badgeNext.textContent, '등록 완료');
    btnTest.on_click(); // turn test mode off

    // 5) A learned remote button dismisses the Q&A overlay WITHOUT skipping the page.
    // v0.1.4: each page holds 4 complete sentences, so use a 9-sentence script to
    // have three pages and verify the one-page advance after dismiss.
    scriptSession.setScript(
      Array.from({ length: 9 }, (_, i) => `Remote test sentence number ${i + 1}.`).join(' ')
    );
    assert.equal(scriptSession.getTotalPages(), 3);
    assert.equal(scriptSession.getCurrentPageIndex(), 0);
    await qaManager.handleTranscript({ text: 'What are the main benefits?', isFinal: true });
    assert.equal(qaManager.isOverlayActive(), true);
    await wait(300);
    dispatchKey('ArrowDown');
    assert.equal(qaManager.isOverlayActive(), false);
    assert.equal(scriptSession.getCurrentPageIndex(), 0, 'dismiss must not also advance the page');
    await wait(300);
    dispatchKey('ArrowDown');
    assert.equal(scriptSession.getCurrentPageIndex(), 1);

    // 6) 기본값으로 복원 clears bindings from localStorage and UI returns to default.
    const btnReset = container.querySelector('#btnRemoteResetDefaults') as any;
    btnReset.on_click();
    assert.equal(badgeNext.textContent, '기본값');
    assert.equal(storage.dump.has('javis.remoteBindings.v1'), false);
    assert.equal(badgePrev.textContent, '기본값');

    // 7) Editable field events are still ignored by the learning card/controller.
    slotNext.on_click();
    dispatchKey('ArrowDown', { target: { tagName: 'TEXTAREA' } });
    assert.equal(badgeNext.textContent, '신호 기다리는 중', 'typing in a textarea never binds');
    // Leave learning armed or cancel via mode switch; dispose cleans up timers.
    handle.dispose();
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = prevDocument;
  }
});
