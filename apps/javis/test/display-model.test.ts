import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderConversation,
  renderDisplay,
  renderPresentationNormal,
  renderPresentationQa,
  resolveStatusDot,
} from '../src/core/display-model.ts';
import type {
  ConversationDisplayState,
  PresentationDisplayState,
} from '../src/types/display.ts';

test('resolveStatusDot: single dot logic (● connected / ! disconnected)', () => {
  assert.equal(resolveStatusDot('connected'), '●');
  assert.equal(resolveStatusDot('disconnected'), '!');
});

test('renderPresentationNormal: renders 3 current (final) + 1 preview (interim) = 4 lines', () => {
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: [
      'Line 1: Good morning everyone.',
      'Line 2: Today we present JAVIS.',
      'Line 3: An AI assistant on Even G2.',
      'Line 4: This is the preview line.',
      'Line 5: Later in the presentation.',
    ],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: null,
  };

  const vm = renderPresentationNormal(state);
  assert.equal(vm.type, 'presentation-normal');
  assert.equal(vm.statusDot, '●');

  // Exactly 3 current lines
  assert.equal(vm.currentLines.length, 3);
  assert.equal(vm.currentLines[0].text, 'Line 1: Good morning everyone.');
  assert.equal(vm.currentLines[0].tone, 'final');
  assert.equal(vm.currentLines[1].tone, 'final');
  assert.equal(vm.currentLines[2].tone, 'final');

  // 1 preview line
  assert.ok(vm.previewLine !== null);
  assert.equal(vm.previewLine?.text, 'Line 4: This is the preview line.');
  assert.equal(vm.previewLine?.tone, 'interim');

  // Total lines flattened for rendering = exactly 4
  assert.equal(vm.totalLines.length, 4);
  assert.equal(vm.pageNumber, 1);
  assert.equal(vm.totalPages, 2);
});

test('renderPresentationNormal: handles short scripts gracefully by padding empty lines', () => {
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Only one short line.'],
    currentLineIndex: 0,
    connectionStatus: 'disconnected',
    qaOverlay: null,
  };

  const vm = renderPresentationNormal(state);
  assert.equal(vm.statusDot, '!');
  assert.equal(vm.currentLines.length, 3);
  assert.equal(vm.currentLines[0].text, 'Only one short line.');
  assert.equal(vm.currentLines[1].text, '');
  assert.equal(vm.currentLines[2].text, '');
  assert.equal(vm.previewLine, null);
  assert.equal(vm.totalLines.length, 4);
});

test('renderPresentationQa: reserved overlay layout (2 script + 1 Korean + 1 English answer = 4 lines)', () => {
  const state: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: [
      'Current script line being presented.',
      'Context line for the presentation.',
    ],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Can you clarify the latency numbers?',
      koreanMeaning: '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?',
      recommendedAnswer: 'Yes, end-to-end latency is under 800ms.',
    },
  };

  const vm = renderPresentationQa(state);
  assert.equal(vm.type, 'presentation-qa');
  assert.equal(vm.statusDot, '●');

  // Exactly 2 script lines
  assert.equal(vm.scriptLines.length, 2);
  assert.equal(vm.scriptLines[0].tone, 'muted');

  // 1 Korean meaning line (muted)
  assert.equal(
    vm.koreanMeaning.text,
    '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?'
  );
  assert.equal(vm.koreanMeaning.tone, 'muted');

  // 1 English recommended answer line (accent)
  assert.equal(
    vm.recommendedAnswer.text,
    'Yes, end-to-end latency is under 800ms.'
  );
  assert.equal(vm.recommendedAnswer.tone, 'accent');

  // Total lines = exactly 4
  assert.equal(vm.totalLines.length, 4);
});

test('renderConversation: renders 2 rolling lines + 2 answer slots = 4 lines', () => {
  const state: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [
      { text: 'Interim speech recognition...', tone: 'interim' },
      { text: 'Did you finish the review yesterday?', tone: 'final' },
    ],
    answerSlots: [
      'Yes, I submitted the feedback this morning.',
      'Still wrapping it up, will send it by noon.',
    ],
    connectionStatus: 'connected',
  };

  const vm = renderConversation(state);
  assert.equal(vm.type, 'conversation');
  assert.equal(vm.statusDot, '●');

  // 2 rolling lines
  assert.equal(vm.rollingLines.length, 2);
  assert.equal(vm.rollingLines[0].tone, 'interim');
  assert.equal(vm.rollingLines[1].tone, 'final');

  // 2 answer slots
  assert.equal(vm.answerSlots.length, 2);
  assert.equal(vm.answerSlots[0].text, 'Yes, I submitted the feedback this morning.');
  assert.equal(vm.answerSlots[0].tone, 'accent');
  assert.equal(vm.answerSlots[1].tone, 'primary');

  // Total lines = exactly 4
  assert.equal(vm.totalLines.length, 4);
});

test('renderDisplay: dispatches correctly by mode and overlay presence', () => {
  const normalState: PresentationDisplayState = {
    mode: 'presentation',
    scriptLines: ['Test line'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
  };
  assert.equal(renderDisplay(normalState).type, 'presentation-normal');

  const qaState: PresentationDisplayState = {
    ...normalState,
    qaOverlay: {
      questionText: 'Q',
      koreanMeaning: '뜻',
      recommendedAnswer: 'A',
    },
  };
  assert.equal(renderDisplay(qaState).type, 'presentation-qa');

  const convState: ConversationDisplayState = {
    mode: 'conversation',
    rollingLines: [],
    answerSlots: [],
    connectionStatus: 'disconnected',
  };
  assert.equal(renderDisplay(convState).type, 'conversation');
});
