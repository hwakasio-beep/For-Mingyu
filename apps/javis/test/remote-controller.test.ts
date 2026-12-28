import test from 'node:test';
import assert from 'node:assert/strict';
import { PageProMaxRemoteController, PresentationScriptSession } from '../src/remote/remote-controller.ts';
import type { RemoteActionPayload } from '../src/types/remote.ts';

test('RemoteController: 1 tick = 1 page with 280ms default debounce cooldown', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  // First trigger should succeed
  const r1 = controller.triggerCommand('next', 'touch');
  assert.equal(r1, true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');

  // Rapid second trigger immediately after should be ignored (cooldown)
  const r2 = controller.triggerCommand('next', 'touch');
  assert.equal(r2, false);
  assert.equal(actions.length, 1);

  controller.destroy();
});

test('RemoteController: sensitivity presets (180ms / 420ms)', async () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 180,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  assert.equal(controller.getSensitivity(), 180);

  // Trigger once
  assert.equal(controller.triggerCommand('next', 'keyboard'), true);
  assert.equal(actions.length, 1);

  // Wait 200ms (> 180ms)
  await new Promise((resolve) => setTimeout(resolve, 200));

  // Should succeed now
  assert.equal(controller.triggerCommand('next', 'keyboard'), true);
  assert.equal(actions.length, 2);

  // Switch to conservative 420ms preset
  controller.setSensitivity(420);
  assert.equal(controller.getSensitivity(), 420);

  // Immediate attempt fails
  assert.equal(controller.triggerCommand('next', 'keyboard'), false);
  assert.equal(actions.length, 2);

  // Wait 200ms (< 420ms) - should still fail
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(controller.triggerCommand('next', 'keyboard'), false);
  assert.equal(actions.length, 2);

  // Wait remaining 250ms (> 420ms total)
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(controller.triggerCommand('next', 'keyboard'), true);
  assert.equal(actions.length, 3);

  controller.destroy();
});

test('RemoteController: ignores e.repeat events strictly', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  // Key event with repeat: true must be ignored
  const handledRepeat = controller.handleKeyDown({
    key: 'PageDown',
    repeat: true,
    preventDefault: () => {},
  });

  assert.equal(handledRepeat, false);
  assert.equal(actions.length, 0);

  // Key event with repeat: false must be handled
  const handledNormal = controller.handleKeyDown({
    key: 'PageDown',
    repeat: false,
    preventDefault: () => {},
  });

  assert.equal(handledNormal, true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');

  controller.destroy();
});

test('RemoteController: mode boundary - conversation mode disables all remote inputs', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: false, // Disabled in conversation mode
    onAction: (payload) => actions.push(payload),
  });

  // Keyboard
  assert.equal(
    controller.handleKeyDown({ key: 'PageDown', repeat: false, preventDefault: () => {} }),
    false
  );
  // Wheel
  assert.equal(
    controller.handleWheel({ deltaY: 100, preventDefault: () => {} }),
    false
  );
  // Direct trigger
  assert.equal(controller.triggerCommand('next', 'touch'), false);

  assert.equal(actions.length, 0, 'No actions dispatched when disabled');

  // Re-enable for presentation mode
  controller.setEnabled(true);
  assert.equal(controller.triggerCommand('next', 'touch'), true);
  assert.equal(actions.length, 1);

  controller.destroy();
});

test('RemoteController: best-effort volume keys hook', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  const handledDown = controller.handleKeyDown({
    key: 'VolumeDown',
    repeat: false,
    preventDefault: () => {},
  });
  assert.equal(handledDown, true);
  assert.equal(actions[0].command, 'next');
  assert.equal(actions[0].source, 'volume');

  controller.destroy();
});

test('PresentationScriptSession: manages script pagination in-memory', () => {
  const script = [
    'Line one of our introduction.',
    'Line two explaining the problem.',
    'Line three detailing the approach.',
    'Line four showing the results.',
    'Line five concluding the talk.',
  ].join('\n');

  const session = new PresentationScriptSession(script);
  assert.equal(session.getTotalPages(), 2);
  assert.equal(session.getCurrentPageIndex(), 0);

  // Next page
  const advanced = session.nextPage();
  assert.equal(advanced, true);
  assert.equal(session.getCurrentPageIndex(), 1);

  // Beyond last page
  assert.equal(session.nextPage(), false);
  assert.equal(session.getCurrentPageIndex(), 1);

  // Prev page
  assert.equal(session.prevPage(), true);
  assert.equal(session.getCurrentPageIndex(), 0);

  // Display state
  const state = session.getDisplayState('connected');
  assert.equal(state.mode, 'presentation');
  assert.equal(state.currentLineIndex, 0);
  assert.equal(state.connectionStatus, 'connected');
});

test('RemoteController: handleKeyDown ignores typing keys inside editable targets', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  const editableTargets = [
    { tagName: 'TEXTAREA', isContentEditable: false },
    { tagName: 'INPUT', isContentEditable: false },
    { tagName: 'SELECT', isContentEditable: false },
    { tagName: 'DIV', isContentEditable: true },
  ];

  for (const target of editableTargets) {
    for (const key of [' ', 'Enter', 'ArrowDown']) {
      let prevented = false;
      const handled = controller.handleKeyDown({
        key,
        repeat: false,
        target: target as unknown as EventTarget,
        preventDefault: () => {
          prevented = true;
        },
      });
      assert.equal(handled, false, `key "${key}" on ${target.tagName} must be ignored`);
      assert.equal(
        prevented,
        false,
        `key "${key}" on ${target.tagName} must not call preventDefault`
      );
    }
  }

  // activeElement fallback (optional) also protects focused editable fields
  let preventedActive = false;
  const handledActive = controller.handleKeyDown({
    key: ' ',
    repeat: false,
    activeElement: { tagName: 'TEXTAREA', isContentEditable: false } as unknown as EventTarget,
    preventDefault: () => {
      preventedActive = true;
    },
  });
  assert.equal(handledActive, false);
  assert.equal(preventedActive, false);

  assert.equal(actions.length, 0, 'No page advance while typing in editable elements');

  // Non-editable target still fires normally
  let preventedBody = false;
  const handledBody = controller.handleKeyDown({
    key: ' ',
    repeat: false,
    target: { tagName: 'BODY', isContentEditable: false } as unknown as EventTarget,
    preventDefault: () => {
      preventedBody = true;
    },
  });
  assert.equal(handledBody, true);
  assert.equal(preventedBody, true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');

  controller.destroy();
});

test('RemoteController: handleWheel ignores zero delta and editable targets without preventDefault', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  // deltaY === 0 must be ignored without preventDefault
  let preventedZero = false;
  assert.equal(
    controller.handleWheel({
      deltaY: 0,
      preventDefault: () => {
        preventedZero = true;
      },
    }),
    false
  );
  assert.equal(preventedZero, false);

  // Editable targets must be ignored without preventDefault
  for (const tagName of ['TEXTAREA', 'INPUT', 'SELECT']) {
    let prevented = false;
    assert.equal(
      controller.handleWheel({
        deltaY: 120,
        target: { tagName } as unknown as EventTarget,
        preventDefault: () => {
          prevented = true;
        },
      }),
      false,
      `wheel on ${tagName} must be ignored`
    );
    assert.equal(prevented, false, `wheel on ${tagName} must not call preventDefault`);
  }

  assert.equal(actions.length, 0);

  // Non-editable target fires and calls preventDefault
  let preventedFire = false;
  assert.equal(
    controller.handleWheel({
      deltaY: 120,
      target: { tagName: 'DIV' } as unknown as EventTarget,
      preventDefault: () => {
        preventedFire = true;
      },
    }),
    true
  );
  assert.equal(preventedFire, true);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].command, 'next');
  assert.equal(actions[0].source, 'wheel');

  controller.destroy();
});

test('RemoteController: cooldown-suppressed key and wheel events do not call preventDefault', () => {
  const actions: RemoteActionPayload[] = [];
  const controller = new PageProMaxRemoteController({
    sensitivityMs: 280,
    isEnabled: true,
    onAction: (payload) => actions.push(payload),
  });

  // First key fires and calls preventDefault
  let preventedFirst = false;
  assert.equal(
    controller.handleKeyDown({
      key: ' ',
      repeat: false,
      preventDefault: () => {
        preventedFirst = true;
      },
    }),
    true
  );
  assert.equal(preventedFirst, true);

  // Immediately repeated key is suppressed by cooldown -> no preventDefault
  let preventedSecond = false;
  assert.equal(
    controller.handleKeyDown({
      key: ' ',
      repeat: false,
      preventDefault: () => {
        preventedSecond = true;
      },
    }),
    false
  );
  assert.equal(preventedSecond, false);

  // Wheel inside the same cooldown window -> no preventDefault
  let preventedWheel = false;
  assert.equal(
    controller.handleWheel({
      deltaY: 100,
      preventDefault: () => {
        preventedWheel = true;
      },
    }),
    false
  );
  assert.equal(preventedWheel, false);

  assert.equal(actions.length, 1);

  controller.destroy();
});
