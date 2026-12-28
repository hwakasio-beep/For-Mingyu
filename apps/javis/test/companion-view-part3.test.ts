import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { GeminiApiClient } from '../src/gemini/gemini-client.ts';
import { SttSessionManager } from '../src/stt/stt-session-manager.ts';

// Minimal DOM simulation for companion view mounting in Node environment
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
          click: () => {},
          addEventListener: (_event: string, cb: any) => {
            el[`on_${_event}`] = cb;
          },
        };
        elements.set(id, el);
      }
      return elements.get(id);
    },
  };

  return container as HTMLElement;
}

test('companion-view: mounts cleanly with Gemini client and managers', () => {
  const container = createFakeDomContainer();
  const mockGemini = new GeminiApiClient({ apiKey: 'mock-key' });

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
  });

  assert.ok(handle.getGeminiClient?.());
  assert.ok(handle.getConversationQaManager?.());
  assert.ok(handle.getPresentationQaManager?.());

  handle.dispose();
});

test('companion-view: switching to Deepgram configures Gemini translation hook on sessionManager', () => {
  const container = createFakeDomContainer();
  let translationHookSet = false;

  const mockSessionManager = {
    status: 'disconnected',
    setCallbacks: () => {},
    setTranslationHook: (hook?: unknown) => {
      translationHookSet = Boolean(hook);
    },
    destroy: () => {},
  } as unknown as SttSessionManager;

  const handle = mountCompanionView(container, {
    sessionManager: mockSessionManager,
  });

  const btnDeepgram = container.querySelector('#btnSttDeepgram') as any;
  btnDeepgram.on_click();

  assert.equal(handle.getSttEngine(), 'deepgram');
  assert.equal(translationHookSet, true);

  const btnSoniox = container.querySelector('#btnSttSoniox') as any;
  btnSoniox.on_click();
  assert.equal(handle.getSttEngine(), 'soniox');
  assert.equal(translationHookSet, false);

  handle.dispose();
});

test('companion-view: presentation question overlay is dismissed on remote "next" command', async () => {
  const container = createFakeDomContainer();

  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async () => ({
      koreanMeaning: '질문 테스트',
      recommendedAnswer: 'Clear answer.',
      isGrounded: true,
    }),
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
  });

  const presentationQaManager = handle.getPresentationQaManager?.()!;
  assert.ok(presentationQaManager);

  // Trigger English question in presentation mode
  await presentationQaManager.handleTranscript({
    text: 'What are the main benefits?',
    isFinal: true,
  });

  assert.ok(presentationQaManager.isOverlayActive());

  // Click Eyes-Free Next button
  const btnNext = container.querySelector('#btnEyesFreeNext') as any;
  btnNext.on_click();

  // Overlay is immediately dismissed
  assert.equal(presentationQaManager.isOverlayActive(), false);

  handle.dispose();
});
