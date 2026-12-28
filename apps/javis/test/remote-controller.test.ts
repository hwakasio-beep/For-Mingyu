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
