import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PageProMaxRemoteController,
  RemoteSignalMonitor,
  REMOTE_SIGNAL_IDLE_TEXT,
  cursorThresholdForSensitivity,
  formatRemoteCursorSignal,
  formatRemoteKeySignal,
  formatRemotePointerSignal,
  formatRemoteWheelSignal,
  isScrollableTarget,
  shouldLockWheelScroll,
} from '../src/remote/remote-controller.ts';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { G2GlassesDisplay } from '../src/display/g2-glasses-bridge.ts';
import type { RemoteActionPayload, RemoteCursorSignalPayload } from '../src/types/remote.ts';
import type { SttSessionManager } from '../src/stt/stt-session-manager.ts';
import type { GeminiApiClient } from '../src/gemini/gemini-client.ts';

function createNullDisplay(): G2GlassesDisplay {
  return new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 });
}

type FakeListener = { type: string; fn: (event: any) => void; options?: any };

function createFakeWindow() {
  const listeners: FakeListener[] = [];
  const win: any = {
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    listeners,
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
    find: (type: string) => listeners.filter((l) => l.type === type),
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

test('remote signal format: key line matches the exact diagnostic format', () => {
  assert.equal(
    formatRemoteKeySignal({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }),
    '최근 입력: key="ArrowRight" code="ArrowRight" keyCode=39'
  );
  // Quotes inside the key are JSON-escaped so the line always stays one line.
  assert.equal(
    formatRemoteKeySignal({ key: '"', code: 'Quote', keyCode: 222 }),
    '최근 입력: key="\\"" code="Quote" keyCode=222'
  );
  assert.equal(
    formatRemoteKeySignal({}),
    '최근 입력: key="" code="" keyCode=0'
  );
});

test('remote signal format: wheel, pointerup and cursor lines', () => {
  assert.equal(formatRemoteWheelSignal({ deltaY: 100 }), '최근 입력: wheel deltaY=100');
  assert.equal(
    formatRemoteWheelSignal({ deltaY: -120, deltaX: 5 }),
    '최근 입력: wheel deltaY=-120 deltaX=5'
  );
  assert.equal(
    formatRemotePointerSignal({ clientX: 180, clientY: 420 }),
    '최근 입력: pointerup x=180 y=420'
  );
  assert.equal(
    formatRemotePointerSignal({ clientX: 180.4, clientY: 419.6 }),
    '최근 입력: pointerup x=180 y=420'
  );
  assert.equal(
    formatRemoteCursorSignal({ direction: 1, amount: 45, clientY: 420 }),
    '최근 입력: pointermove y=420 deltaY=+45'
  );
  assert.equal(
    formatRemoteCursorSignal({ direction: -1, amount: -70, clientY: 180 }),
    '최근 입력: pointermove y=180 deltaY=-70'
  );
});

test('RemoteSignalMonitor: never records typing inside INPUT/TEXTAREA/SELECT/contentEditable', () => {
  const lines: string[] = [];
  const monitor = new RemoteSignalMonitor({ onSignal: (line) => lines.push(line) });

  const editableTargets = [
    { tagName: 'TEXTAREA', isContentEditable: false },
    { tagName: 'INPUT', isContentEditable: false },
    { tagName: 'SELECT', isContentEditable: false },
    { tagName: 'DIV', isContentEditable: true },
    { tagName: 'SPAN', closest: (selector: string) => (selector.includes('textarea') ? {} : null) },
  ];

  for (const target of editableTargets) {
    assert.equal(
      monitor.handleKey({
        key: 's',
        code: 'KeyS',
        keyCode: 83,
        target: target as unknown as EventTarget,
      }),
      false
    );
    assert.equal(
      monitor.handleWheel({ deltaY: 100, target: target as unknown as EventTarget }),
      false
    );
    assert.equal(
      monitor.handlePointerUp({
        clientX: 1,
        clientY: 2,
        pointerType: 'mouse',
        target: target as unknown as EventTarget,
      }),
      false
    );
  }

  assert.equal(lines.length, 0, 'no signal may be recorded from an editable field');
  assert.equal(monitor.getLastSignal(), null);

  // activeElement fallback also protects focused fields (e.g. API key input).
  assert.equal(
    monitor.handleKey({
      key: 'k',
      code: 'KeyK',
      keyCode: 75,
      activeElement: { tagName: 'INPUT', isContentEditable: false } as unknown as EventTarget,
    }),
    false
  );
  assert.equal(monitor.getLastSignal(), null);
});

test('RemoteSignalMonitor: records unmapped keys, wheel and mouse pointerup in real time', () => {
  const lines: string[] = [];
  const monitor = new RemoteSignalMonitor({ onSignal: (line) => lines.push(line) });
  const body = { tagName: 'BODY' } as unknown as EventTarget;

  assert.equal(
    monitor.handleKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, target: body }),
    true
  );
  // Unmapped key is still captured for Page Pro Max key-code discovery.
  assert.equal(
    monitor.handleKey({ key: 'MediaTrackNext', code: 'MediaTrackNext', keyCode: 176, target: body }),
    true
  );
  assert.equal(monitor.handleWheel({ deltaY: 100, target: body }), true);
  assert.equal(
    monitor.handlePointerUp({ clientX: 180, clientY: 420, pointerType: 'mouse', target: body }),
    true
  );
  // Finger taps on the phone UI are not remote signals.
  assert.equal(
    monitor.handlePointerUp({ clientX: 10, clientY: 20, pointerType: 'touch', target: body }),
    false
  );

  assert.deepEqual(lines, [
    '최근 입력: key="ArrowRight" code="ArrowRight" keyCode=39',
    '최근 입력: key="MediaTrackNext" code="MediaTrackNext" keyCode=176',
    '최근 입력: wheel deltaY=100',
    '최근 입력: pointerup x=180 y=420',
  ]);
});

test('RemoteSignalMonitor: only records while active (Presentation Mode)', () => {
  let active = false;
  const lines: string[] = [];
  const monitor = new RemoteSignalMonitor({
    onSignal: (line) => lines.push(line),
    isActive: () => active,
  });

  assert.equal(monitor.handleKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }), false);
  assert.equal(monitor.handleWheel({ deltaY: 100 }), false);
  assert.equal(lines.length, 0);

  active = true;
  assert.equal(monitor.handleKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }), true);
  assert.equal(lines.length, 1);
});

test('shouldLockWheelScroll: locks in Presentation Mode only and exempts editable/scrollable containers', () => {
  const body = { tagName: 'BODY' } as unknown as EventTarget;

  assert.equal(shouldLockWheelScroll({ target: body }, true), true);
  assert.equal(shouldLockWheelScroll({ target: body }, false), false);

  assert.equal(
    shouldLockWheelScroll({ target: { tagName: 'INPUT' } as unknown as EventTarget }, true),
    false
  );
  assert.equal(
    shouldLockWheelScroll({ target: { tagName: 'TEXTAREA' } as unknown as EventTarget }, true),
    false
  );
  assert.equal(
    shouldLockWheelScroll({ target: { tagName: 'SELECT' } as unknown as EventTarget }, true),
    false
  );
  assert.equal(
    shouldLockWheelScroll(
      { target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget },
      true
    ),
    false
  );

  const scrollable = {
    tagName: 'DIV',
    style: { overflowY: 'auto' },
    scrollHeight: 400,
    clientHeight: 180,
  };
  assert.equal(isScrollableTarget(scrollable), true);
  assert.equal(
    shouldLockWheelScroll({ target: scrollable as unknown as EventTarget }, true),
    false
  );

  // An element inside the scrollable container is also exempt.
  const child = { tagName: 'P', parentElement: scrollable };
  assert.equal(
    shouldLockWheelScroll({ target: child as unknown as EventTarget }, true),
    false
  );

  // The conversation log is always treated as scrollable.
  assert.equal(
    shouldLockWheelScroll(
      { target: { tagName: 'DIV', id: 'conversationLogList' } as unknown as EventTarget },
      true
    ),
    false
  );

  // Focused editable field (activeElement fallback) is exempt too.
  assert.equal(
    shouldLockWheelScroll(
      {
        target: body,
        activeElement: { tagName: 'TEXTAREA' } as unknown as EventTarget,
      },
      true
    ),
    false
  );
});

test('PageProMaxRemoteController: wheel listener registers passive:false and prevents page scroll in Presentation Mode even during cooldown', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });
  const win = createFakeWindow();
  controller.attachDomListeners(win as unknown as Window);

  const wheelRegs = win.find('wheel');
  assert.equal(wheelRegs.length, 1);
  assert.deepEqual(wheelRegs[0].options, { passive: false });

  let preventedCount = 0;
  const makeWheel = (target: any = { tagName: 'BODY' }) => {
    const event: any = { deltaY: 100, target };
    event.preventDefault = () => {
      preventedCount += 1;
      event.defaultPrevented = true;
    };
    return event;
  };

  win.dispatch('wheel', makeWheel());
  assert.equal(preventedCount, 1, 'first wheel is locked and advances one page');
  assert.equal(actions.length, 1);

  // Cooldown suppresses the command, but the page scroll stays locked.
  win.dispatch('wheel', makeWheel());
  assert.equal(preventedCount, 2);
  assert.equal(actions.length, 1);

  // Wheel inside a textarea is not locked and not handled.
  win.dispatch('wheel', makeWheel({ tagName: 'TEXTAREA' }));
  assert.equal(preventedCount, 2);
  assert.equal(actions.length, 1);

  // Conversation mode (disabled): no scroll lock.
  controller.setEnabled(false);
  win.dispatch('wheel', makeWheel());
  assert.equal(preventedCount, 2);

  controller.destroy();
  assert.equal(win.find('wheel').length, 0);
});

test('PageProMaxRemoteController: Page Pro Max wheel as cursor movement moves pages and ignores touch (v1.0.3 pattern)', () => {
  let now = 10_000;
  const actions: RemoteActionPayload[] = [];
  const cursorSignals: RemoteCursorSignalPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    nowFn: () => now,
    onAction: (payload) => actions.push(payload),
    onCursorSignal: (payload) => cursorSignals.push(payload),
  });

  assert.equal(controller.getCursorThresholdPx(), 85);
  assert.equal(cursorThresholdForSensitivity(180), 60);
  assert.equal(cursorThresholdForSensitivity(420), 120);

  const body = { tagName: 'BODY' } as unknown as EventTarget;

  // Touch movement and button-held drags never advance the script.
  assert.equal(
    controller.handlePointerMove(
      { clientY: 120, movementY: 60, pointerType: 'touch', buttons: 0, target: body },
      'pointermove'
    ),
    false
  );
  assert.equal(
    controller.handlePointerMove(
      { clientY: 120, movementY: 60, pointerType: 'mouse', buttons: 1, target: body },
      'pointermove'
    ),
    false
  );

  // Vertical cursor movement accumulates; >= 30px reports a diagnostic signal.
  assert.equal(
    controller.handlePointerMove(
      { clientY: 100, movementY: 40, pointerType: 'mouse', buttons: 0, target: body },
      'pointermove'
    ),
    false
  );
  assert.equal(actions.length, 0);
  assert.equal(cursorSignals.length, 1);
  assert.equal(cursorSignals[0].direction, 1);
  assert.equal(cursorSignals[0].amount, 40);

  // Duplicate mousemove from the same physical movement is ignored.
  assert.equal(
    controller.handlePointerMove({ clientY: 150, movementY: 50 }, 'mousemove'),
    false
  );

  // Crossing the 85px threshold fires exactly one `next` page.
  let movePrevented = false;
  assert.equal(
    controller.handlePointerMove(
      {
        clientY: 150,
        movementY: 50,
        pointerType: 'mouse',
        buttons: 0,
        target: body,
        preventDefault: () => {
          movePrevented = true;
        },
      },
      'pointermove'
    ),
    true
  );
  assert.equal(movePrevented, true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');
  assert.equal(actions[0].source, 'wheel');

  // Cursor cooldown (500ms) blocks immediate further rolls.
  now += 100;
  assert.equal(
    controller.handlePointerMove(
      { clientY: 300, movementY: 100, pointerType: 'mouse', buttons: 0, target: body },
      'pointermove'
    ),
    false
  );
  assert.equal(actions.length, 1);

  // After cooldown, upward movement fires `prev`.
  now += 500;
  assert.equal(
    controller.handlePointerMove(
      { clientY: 250, movementY: -50, pointerType: 'mouse', buttons: 0, target: body },
      'pointermove'
    ),
    false
  );
  assert.equal(
    controller.handlePointerMove(
      {
        clientY: 180,
        movementY: -70,
        pointerType: 'mouse',
        buttons: 0,
        target: body,
        preventDefault: () => {},
      },
      'pointermove'
    ),
    true
  );
  assert.equal(actions.length, 2);
  assert.equal(actions[1].command, 'prev');

  controller.destroy();
});

test('PageProMaxRemoteController: a real wheel event suppresses cursor accumulation for 600ms', () => {
  let now = 50_000;
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    nowFn: () => now,
    onAction: (payload) => actions.push(payload),
  });

  controller.handleWheel({ deltaY: 100, preventDefault: () => {} });
  assert.equal(actions.length, 1);

  now += 100; // inside the 600ms suppression window
  assert.equal(
    controller.handlePointerMove(
      { clientY: 200, movementY: 100, pointerType: 'mouse', buttons: 0 },
      'pointermove'
    ),
    false
  );
  assert.equal(actions.length, 1);

  now += 600; // suppression ended, cursor cooldown not active
  assert.equal(
    controller.handlePointerMove(
      {
        clientY: 300,
        movementY: 100,
        pointerType: 'mouse',
        buttons: 0,
        preventDefault: () => {},
      },
      'pointermove'
    ),
    true
  );
  assert.equal(actions.length, 2);
  assert.equal(actions[1].command, 'next');

  controller.destroy();
});

test('PageProMaxRemoteController: v1.0.3 key map adds 1/2 and leaves Space/Enter on a focused button to the button', () => {
  const actions: RemoteActionPayload[] = [];

  const nextController = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });
  assert.equal(
    nextController.handleKeyDown({ key: '1', repeat: false, preventDefault: () => {} }),
    true
  );
  assert.equal(actions[0].command, 'next');
  nextController.destroy();

  const prevController = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });
  assert.equal(
    prevController.handleKeyDown({ key: '2', repeat: false, preventDefault: () => {} }),
    true
  );
  assert.equal(actions[1].command, 'prev');
  prevController.destroy();

  const buttonController = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });
  const buttonTarget = {
    tagName: 'BUTTON',
    closest: (selector: string) => (selector.includes('button') ? {} : null),
  };
  for (const key of [' ', 'Enter']) {
    let prevented = false;
    assert.equal(
      buttonController.handleKeyDown({
        key,
        repeat: false,
        target: buttonTarget as unknown as EventTarget,
        preventDefault: () => {
          prevented = true;
        },
      }),
      false,
      `"${key}" on a focused button must be left to the button`
    );
    assert.equal(prevented, false);
  }
  assert.equal(actions.length, 2, 'no page change from Space/Enter on a button');
  buttonController.destroy();
});

test('PageProMaxRemoteController: mouse press (v0.1.3) — pointerup single click next, double click prev (400ms), contextmenu prev, touch/controls ignored', async () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });
  assert.equal(controller.getDoubleClickWindowMs(), 400);
  const body = { tagName: 'BODY' } as unknown as EventTarget;

  // Finger tap: pointerdown is touch, synthesized mousedown/click are ignored.
  assert.equal(
    controller.handlePress({ pointerType: 'touch', target: body }, 'pointerdown'),
    false
  );
  assert.equal(controller.handlePress({ target: body }, 'mousedown'), false);
  assert.equal(controller.handlePress({ target: body }, 'click'), false);
  // Touch-synthesized click (no preceding pointerdown) is also ignored.
  assert.equal(
    controller.handlePress(
      { target: body, sourceCapabilities: { firesTouchEvents: true } },
      'click'
    ),
    false
  );
  assert.equal(actions.length, 0);

  // Clicks on interactive controls are never hijacked.
  const buttonTarget = {
    tagName: 'BUTTON',
    closest: (selector: string) => (selector.includes('button') ? {} : null),
  };
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', target: buttonTarget as unknown as EventTarget }, 'pointerdown'),
    false
  );

  // Single Page Pro Max mouse click: down -> up (slight jitter tolerated) = 1 click.
  // Duplicate pointerup/click/dblclick for the same physical press are suppressed.
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: body }, 'pointerdown'),
    true
  );
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 103, clientY: 104, target: body }, 'pointerup'),
    true
  );
  // Duplicates right after pointerup.
  assert.equal(controller.handlePress({ pointerType: 'mouse', clientX: 103, clientY: 104, target: body }, 'pointerup'), false);
  assert.equal(controller.handlePress({ target: body }, 'mousedown'), false);
  assert.equal(controller.handlePress({ clientX: 103, clientY: 104, target: body }, 'click'), false);
  assert.equal(controller.handlePress({ target: body }, 'dblclick'), false);
  assert.equal(actions.length, 0, 'single click waits for the 400ms double-click window');
  await new Promise((resolve) => setTimeout(resolve, 440));
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');
  assert.equal(actions[0].source, 'click');

  // Double click (two pointerdown+pointerup within 400ms) => exactly one `prev`.
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 100, target: body }, 'pointerdown'),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 101, clientY: 100, target: body }, 'pointerup'),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 101, target: body }, 'pointerdown'),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(
    controller.handlePress({ pointerType: 'mouse', clientX: 100, clientY: 102, target: body }, 'pointerup'),
    true
  );
  // Native click/dblclick that follow the second up are suppressed.
  assert.equal(controller.handlePress({ target: body }, 'click'), false);
  assert.equal(controller.handlePress({ target: body }, 'dblclick'), false);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(actions.length, 2);
  assert.equal(actions[1].command, 'prev');

  // Right click (contextmenu) => `prev` immediately and suppresses the menu.
  await new Promise((resolve) => setTimeout(resolve, 220));
  let prevented = false;
  assert.equal(
    controller.handlePress(
      {
        target: body,
        preventDefault: () => {
          prevented = true;
        },
      },
      'contextmenu'
    ),
    true
  );
  assert.equal(prevented, true);
  assert.equal(actions.length, 3);
  assert.equal(actions[2].command, 'prev');

  controller.destroy();
});

test('companion-view: Presentation Mode shows the 1-line signal indicator, locks wheel scroll, and never logs typed keys', () => {
  const win = createFakeWindow();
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
    } as unknown as GeminiApiClient;

    const handle = mountCompanionView(container, {
      sessionManager: mockSessionManager,
      geminiClient: mockGemini,
      glassesDisplay: createNullDisplay(),
    });

    const panel = container.querySelector('#remoteSignalPanel') as any;
    const indicator = container.querySelector('#remoteSignalIndicator') as any;
    const toggle = container.querySelector('#btnToggleRemoteSignal') as any;

    assert.equal(panel.style.display, 'flex');
    assert.equal(indicator.textContent, REMOTE_SIGNAL_IDLE_TEXT);
    assert.ok(
      container.innerHTML.includes('리모컨 신호 보기'),
      'toggle button labelled 리모컨 신호 보기 is present'
    );

    // The scroll-lock wheel listener is registered with { passive: false }.
    const wheelListeners = win.find('wheel');
    const lockListener = wheelListeners.find((l: FakeListener) => l.options && l.options.passive === false);
    assert.ok(lockListener, 'wheel listener with { passive: false } must be registered');

    let prevented = false;
    const wheelEvent: any = { deltaY: 100, target: { tagName: 'BODY' } };
    wheelEvent.preventDefault = () => {
      prevented = true;
      wheelEvent.defaultPrevented = true;
    };
    win.dispatch('wheel', wheelEvent);
    assert.equal(prevented, true, 'Presentation Mode wheel must prevent phone page scroll');
    assert.equal(indicator.textContent, '최근 입력: wheel deltaY=100');

    // Unmapped keydown reaches the WebView and is shown in real time.
    win.dispatch('keydown', {
      key: 'K',
      code: 'KeyK',
      keyCode: 75,
      repeat: false,
      target: { tagName: 'BODY' },
      preventDefault: () => {},
    });
    assert.equal(indicator.textContent, '최근 입력: key="K" code="KeyK" keyCode=75');

    // keyup is also captured.
    win.dispatch('keyup', {
      key: 'K',
      code: 'KeyK',
      keyCode: 75,
      target: { tagName: 'BODY' },
    });
    assert.equal(indicator.textContent, '최근 입력: key="K" code="KeyK" keyCode=75');

    // Mouse pointerup from the remote is captured.
    win.dispatch('pointerup', {
      clientX: 180.4,
      clientY: 420.2,
      pointerType: 'mouse',
      target: { tagName: 'BODY' },
    });
    assert.equal(indicator.textContent, '최근 입력: pointerup x=180 y=420');

    // Typing inside a TEXTAREA must NEVER be recorded (API keys / script private).
    const beforeTyping = indicator.textContent;
    win.dispatch('keydown', {
      key: 's',
      code: 'KeyS',
      keyCode: 83,
      repeat: false,
      target: { tagName: 'TEXTAREA' },
      preventDefault: () => {},
    });
    win.dispatch('keyup', {
      key: 's',
      code: 'KeyS',
      keyCode: 83,
      target: { tagName: 'TEXTAREA' },
    });
    assert.equal(indicator.textContent, beforeTyping);
    assert.equal(container.innerHTML.includes('key="s"'), false);

    // Toggle button hides and shows the 1-line strip.
    toggle.on_click();
    assert.equal(indicator.style.display, 'none');
    toggle.on_click();
    assert.equal(indicator.style.display, 'block');

    // Wheel over a textarea is not locked.
    let textareaPrevented = false;
    const textareaWheel: any = { deltaY: 100, target: { tagName: 'TEXTAREA' } };
    textareaWheel.preventDefault = () => {
      textareaPrevented = true;
      textareaWheel.defaultPrevented = true;
    };
    win.dispatch('wheel', textareaWheel);
    assert.equal(textareaPrevented, false);

    // Conversation Mode: panel hidden, wheel not locked, keys not recorded.
    (container.querySelector('#btnModeConversation') as any).on_click();
    assert.equal(panel.style.display, 'none');
    const beforeConversation = indicator.textContent;
    let conversationPrevented = false;
    const conversationWheel: any = { deltaY: 100, target: { tagName: 'BODY' } };
    conversationWheel.preventDefault = () => {
      conversationPrevented = true;
      conversationWheel.defaultPrevented = true;
    };
    win.dispatch('wheel', conversationWheel);
    assert.equal(conversationPrevented, false);
    win.dispatch('keydown', {
      key: 'J',
      code: 'KeyJ',
      keyCode: 74,
      repeat: false,
      target: { tagName: 'BODY' },
      preventDefault: () => {},
    });
    assert.equal(indicator.textContent, beforeConversation);

    handle.dispose();
    assert.equal(win.find('wheel').length, 0, 'all wheel listeners are removed on dispose');
    assert.equal(win.find('keydown').length, 0, 'all keydown listeners are removed on dispose');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as any).document;
    } else {
      (globalThis as any).document = prevDocument;
    }
  }
});
