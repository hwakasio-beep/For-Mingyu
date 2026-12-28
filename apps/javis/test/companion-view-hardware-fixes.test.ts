import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { G2GlassesDisplay, type EvenAppGlassesBridgeLike } from '../src/display/g2-glasses-bridge.ts';
import { GeminiApiClient } from '../src/gemini/gemini-client.ts';
import type { SttSessionManager } from '../src/stt/stt-session-manager.ts';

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
          innerHTML: '',
          scrollTop: 0,
          scrollHeight: 0,
          click: () => {},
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

function createNullDisplay(): G2GlassesDisplay {
  return new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 });
}

class MockGlassesBridge implements EvenAppGlassesBridgeLike {
  public createCalls: unknown[] = [];
  public upgradeCalls: unknown[] = [];
  public rebuildCalls: unknown[] = [];

  public async createStartUpPageContainer(container: unknown): Promise<unknown> {
    this.createCalls.push(container);
    return 0;
  }

  public async textContainerUpgrade(container: unknown): Promise<unknown> {
    this.upgradeCalls.push(container);
    return true;
  }

  public async rebuildPageContainer(container: unknown): Promise<unknown> {
    this.rebuildCalls.push(container);
    return true;
  }
}

function toPlain(value: unknown): any {
  if (value && typeof (value as { toJson?: unknown }).toJson === 'function') {
    return (value as { toJson: () => unknown }).toJson();
  }
  return value;
}

const wait = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(condition: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) return;
    await wait(5);
  }
}

test('companion-view: dismissing Presentation Q&A with "next" stays on the exact same script page, then next advances', async () => {
  const container = createFakeDomContainer();
  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async () => ({
      koreanMeaning: '핵심 이점은 무엇인가요?',
      recommendedAnswer: 'It reduces jitter and keeps every page clear.',
      isGrounded: true,
    }),
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
    glassesDisplay: createNullDisplay(),
  });

  const presentationQaManager = handle.getPresentationQaManager?.()!;
  const scriptSession = handle.getScriptSession?.()!;
  assert.ok(presentationQaManager);
  assert.ok(scriptSession);
  assert.equal(scriptSession.getCurrentPageIndex(), 0);
  assert.ok(scriptSession.getTotalPages() >= 2);

  await presentationQaManager.handleTranscript({
    text: 'What are the main benefits?',
    isFinal: true,
  });
  assert.equal(presentationQaManager.isOverlayActive(), true);

  const btnNext = container.querySelector('#btnEyesFreeNext') as any;
  btnNext.on_click();

  // Regression: dismissing the overlay must NOT also advance the script page.
  assert.equal(presentationQaManager.isOverlayActive(), false);
  assert.equal(scriptSession.getCurrentPageIndex(), 0);

  // The subsequent next (after the 280ms debounce cooldown) advances exactly one page.
  await wait(300);
  btnNext.on_click();
  assert.equal(presentationQaManager.isOverlayActive(), false);
  assert.equal(scriptSession.getCurrentPageIndex(), 1);

  handle.dispose();
});

test('companion-view: pushes presentation, Q&A overlay and conversation frames to the physical G2 display bridge', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const container = createFakeDomContainer();

  const mockGemini = {
    preloadPresentationScript: () => {},
    generatePresentationAnswer: async () => ({
      koreanMeaning: '해상도는 무엇인가요?',
      recommendedAnswer: 'It is 576 by 288.',
      isGrounded: true,
    }),
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, {
    geminiClient: mockGemini,
    glassesDisplay: display,
  });

  await waitUntil(() => bridge.createCalls.length === 1);
  assert.equal(bridge.createCalls.length, 1);
  const startup = toPlain(bridge.createCalls[0]);
  assert.equal(startup.containerTotalNum, 1);
  assert.equal(startup.textObject[0].width, 576);
  assert.equal(startup.textObject[0].height, 288);
  assert.ok(startup.textObject[0].content.includes('Good morning team and welcome'));
  // v0.1.4: page 1 holds the first 4 complete sentences of the 5-sentence sample
  // (sentence 5 starts page 2).
  assert.ok(startup.textObject[0].content.includes('crystal-clear waveguide readability.'));
  assert.equal(startup.textObject[0].content.includes('Thank you for joining'), false);
  assert.equal(bridge.upgradeCalls.length, 0);
  assert.equal(bridge.rebuildCalls.length, 0);

  // Q&A overlay switches to the v1.0.3 split layout (Q top container, A bottom container).
  await handle.getPresentationQaManager?.().handleTranscript({
    text: 'What is the resolution?',
    isFinal: true,
  });
  await waitUntil(() => bridge.rebuildCalls.length === 1);
  assert.equal(bridge.rebuildCalls.length, 1);
  const qaPage = toPlain(bridge.rebuildCalls[0]);
  assert.equal(qaPage.containerTotalNum, 2);
  assert.equal(qaPage.textObject[0].height, 120);
  assert.equal(qaPage.textObject[1].height, 168);
  const qaQuestion = qaPage.textObject[0].content as string;
  const qaAnswer = qaPage.textObject[1].content as string;
  assert.ok(qaQuestion.includes('Q. 해상도는 무엇인가요?'));
  assert.ok(qaAnswer.includes('A. It is 576 by 288.'));

  // Dismissing the overlay rebuilds the exact same 4-sentence script page on the lens.
  const btnNext = container.querySelector('#btnEyesFreeNext') as any;
  btnNext.on_click();
  await waitUntil(() => bridge.rebuildCalls.length === 2);
  assert.equal(bridge.rebuildCalls.length, 2);
  const restoredPage = toPlain(bridge.rebuildCalls[1]);
  assert.equal(restoredPage.containerTotalNum, 1);
  const restoredFrame = restoredPage.textObject[0].content as string;
  assert.ok(restoredFrame.includes('Good morning team and welcome'));
  assert.ok(restoredFrame.includes('crystal-clear waveguide readability.'));

  // Switching to conversation mode rebuilds as the two-container split (original top / Korean bottom).
  const btnConversation = container.querySelector('#btnModeConversation') as any;
  btnConversation.on_click();
  await waitUntil(() => bridge.rebuildCalls.length === 3);
  assert.equal(bridge.rebuildCalls.length, 3);
  const convPage = toPlain(bridge.rebuildCalls[2]);
  assert.equal(convPage.containerTotalNum, 2);
  const convFrame = convPage.textObject[0].content as string;
  assert.ok(convFrame.includes('Waiting for partner speech...'));

  handle.dispose();
});

test('companion-view: API keys auto-save on input/paste (debounced) and on change, keeping password masking', async () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };

  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: storage,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const container = createFakeDomContainer();
    const setKeyCalls: string[] = [];
    const mockGemini = {
      preloadPresentationScript: () => {},
      setApiKey: (value: string) => {
        setKeyCalls.push(value);
      },
      translateToKorean: async (text: string) => text,
    } as unknown as GeminiApiClient;

    const handle = mountCompanionView(container, {
      geminiClient: mockGemini,
      glassesDisplay: createNullDisplay(),
      apiKeyAutoSaveDebounceMs: 5,
    });

    // Masking preserved: all three key inputs remain password fields.
    assert.ok(container.innerHTML.includes('id="keySoniox" type="password"'));
    assert.ok(container.innerHTML.includes('id="keyDeepgram" type="password"'));
    assert.ok(container.innerHTML.includes('id="keyGemini" type="password"'));

    const keySoniox = container.querySelector('#keySoniox') as any;
    keySoniox.value = '  soniox-typed-key  ';
    keySoniox.on_input();
    assert.equal(store.get('javis_api_key_soniox'), undefined, 'debounced, not saved mid-typing');
    await wait(30);
    assert.equal(store.get('javis_api_key_soniox'), 'soniox-typed-key');

    const keyDeepgram = container.querySelector('#keyDeepgram') as any;
    keyDeepgram.value = 'dg-pasted-key';
    keyDeepgram.on_paste();
    await wait(40);
    assert.equal(store.get('javis_api_key_deepgram'), 'dg-pasted-key');

    const keyGemini = container.querySelector('#keyGemini') as any;
    keyGemini.value = ' gem-pasted-key ';
    keyGemini.on_paste();
    await wait(40);
    assert.equal(store.get('javis_api_key_gemini'), 'gem-pasted-key');
    assert.deepEqual(setKeyCalls, ['gem-pasted-key']);

    // The change event still commits immediately.
    keySoniox.value = 'soniox-changed-key';
    keySoniox.on_change();
    assert.equal(store.get('javis_api_key_soniox'), 'soniox-changed-key');

    handle.dispose();
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});

test('companion-view: switching STT engine refreshes the start button label immediately', () => {
  const container = createFakeDomContainer();
  const mockSessionManager = {
    status: 'disconnected',
    setCallbacks: () => {},
    setTranslationHook: () => {},
    destroy: () => {},
  } as unknown as SttSessionManager;

  const handle = mountCompanionView(container, {
    sessionManager: mockSessionManager,
    glassesDisplay: createNullDisplay(),
  });

  const btnStart = container.querySelector('#btnStartRealtime') as any;
  assert.ok(btnStart.textContent.includes('SONIOX'));

  (container.querySelector('#btnSttDeepgram') as any).on_click();
  assert.equal(handle.getSttEngine(), 'deepgram');
  assert.ok(btnStart.textContent.includes('DEEPGRAM'));
  assert.equal(btnStart.textContent.includes('SONIOX'), false);

  (container.querySelector('#btnSttSoniox') as any).on_click();
  assert.equal(handle.getSttEngine(), 'soniox');
  assert.ok(btnStart.textContent.includes('SONIOX'));

  handle.dispose();
});

test('companion-view: Deepgram translation failure shows a 번역 오류 banner and never duplicates the original sentence', async () => {
  const container = createFakeDomContainer();
  let callbacks: any = null;
  let translationHook: ((text: string, src?: string) => Promise<string>) | null = null;

  const mockSessionManager = {
    status: 'disconnected',
    setCallbacks: (cb: any) => {
      callbacks = cb;
    },
    setTranslationHook: (hook?: any) => {
      translationHook = hook ?? null;
    },
    start: async () => ({ success: true }),
    stop: async () => {},
    destroy: () => {},
  } as unknown as SttSessionManager;

  const failingGemini = new GeminiApiClient({
    apiKey: 'gemini-key',
    fetchFn: (async () => {
      throw new Error('Gemini network down');
    }) as typeof fetch,
  });

  const handle = mountCompanionView(container, {
    sessionManager: mockSessionManager,
    geminiClient: failingGemini,
    glassesDisplay: createNullDisplay(),
  });

  (container.querySelector('#btnModeConversation') as any).on_click();
  (container.querySelector('#btnSttDeepgram') as any).on_click();
  assert.ok(translationHook);

  const result = await translationHook!('The roadmap has been approved.', 'en');
  assert.equal(result, '');
  const banner = container.querySelector('#companionGuidanceStatus') as any;
  assert.ok(banner.textContent.startsWith('번역 오류:'));
  assert.ok(banner.textContent.includes('Gemini network down'));

  // Deepgram emits the finalized original without a translation, then its
  // non-fatal translation_failed notice.
  callbacks.onTranscript({
    text: 'The roadmap has been approved.',
    isFinal: true,
    translation: undefined,
    timestampMs: 1,
    source: 'deepgram',
  });
  callbacks.onNotice('번역 오류: 번역 결과를 받지 못했습니다.');

  const preview = (container.querySelector('#g2PreviewMount') as any).innerHTML;
  const occurrences = preview.split('The roadmap has been approved.').length - 1;
  assert.equal(occurrences, 1, 'original must appear once, not duplicated as a translation');
  // The specific Gemini reason is kept over the generic notice.
  assert.ok(banner.textContent.includes('Gemini network down'));

  handle.dispose();
});
