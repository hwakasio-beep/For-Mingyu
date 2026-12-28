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

  // The outdated Part 2/3·3/3 placeholder is replaced with an accurate status line.
  assert.equal(container.innerHTML.includes('Part 2/3'), false);
  assert.ok(container.innerHTML.includes('최근 5문장 문맥 반영'));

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

test('companion-view: conversation mode keeps an in-memory scrollable log of finalized turns (cap 50) and clears it', async () => {
  const container = createFakeDomContainer();
  let callbacks: any = null;

  const mockSessionManager = {
    status: 'disconnected',
    setCallbacks: (cb: any) => {
      callbacks = cb;
    },
    setTranslationHook: () => {},
    start: async () => ({ success: true }),
    stop: async () => {},
    destroy: () => {},
  } as unknown as SttSessionManager;

  const mockGemini = {
    preloadPresentationScript: () => {},
    setApiKey: () => {},
    generateConversationSuggestions: async () => ['Yes.', 'Not sure.'] as [string, string],
    translateToKorean: async (text: string) => `[번역] ${text}`,
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, {
    sessionManager: mockSessionManager,
    geminiClient: mockGemini,
  });

  const btnConversation = container.querySelector('#btnModeConversation') as any;
  btnConversation.on_click();

  const logList = container.querySelector('#conversationLogList') as any;
  assert.ok(logList);

  // Interim utterances are not added to the history log.
  callbacks.onTranscript({
    text: 'Hello inter',
    isFinal: false,
    timestampMs: 1,
    source: 'soniox',
  });
  assert.equal(logList.innerHTML.includes('Hello inter'), false);

  // Finalized turns are recorded with original + translation, oldest to newest.
  callbacks.onTranscript({
    text: 'Hello there.',
    translation: '안녕하세요.',
    isFinal: true,
    timestampMs: 2,
    source: 'soniox',
  });
  callbacks.onTranscript({
    text: 'How are you?',
    translation: '어떻게 지내세요?',
    isFinal: true,
    timestampMs: 3,
    source: 'soniox',
  });

  assert.ok(logList.innerHTML.includes('Hello there.'));
  assert.ok(logList.innerHTML.includes('안녕하세요.'));
  assert.ok(logList.innerHTML.includes('How are you?'));
  assert.ok(logList.innerHTML.includes('어떻게 지내세요?'));
  assert.ok(logList.innerHTML.indexOf('Hello there.') < logList.innerHTML.indexOf('How are you?'));

  // Edge-of-history escaping: raw HTML from STT is escaped.
  callbacks.onTranscript({
    text: '<img src=x onerror=boom>.',
    isFinal: true,
    timestampMs: 4,
    source: 'soniox',
  });
  assert.equal(logList.innerHTML.includes('<img src=x'), false);
  assert.ok(logList.innerHTML.includes('&lt;img src=x'));

  // The 지우기 button clears the log.
  const btnClear = container.querySelector('#btnClearConversationLog') as any;
  btnClear.on_click();
  assert.equal(logList.innerHTML.includes('How are you?'), false);
  assert.ok(logList.innerHTML.includes('아직 기록된 대화가 없습니다'));

  // History is capped at 50 entries (oldest dropped). Each finalized sentence
  // ends with punctuation so v0.1.3 sentence accumulation keeps one turn per item.
  for (let i = 1; i <= 55; i++) {
    callbacks.onTranscript({
      text: `Msg ${String(i).padStart(3, '0')}.`,
      isFinal: true,
      timestampMs: 10 + i,
      source: 'soniox',
    });
  }
  assert.equal(logList.innerHTML.includes('Msg 005.'), false);
  assert.ok(logList.innerHTML.includes('Msg 006.'));
  assert.ok(logList.innerHTML.includes('Msg 055.'));

  // Starting and then stopping the live session clears the conversation log.
  const btnStart = container.querySelector('#btnStartRealtime') as any;
  await btnStart.on_click();
  callbacks.onTranscript({
    text: 'Bye for now.',
    isFinal: true,
    timestampMs: 100,
    source: 'soniox',
  });
  assert.ok(logList.innerHTML.includes('Bye for now.'));
  await btnStart.on_click();
  assert.equal(logList.innerHTML.includes('Bye for now.'), false);

  handle.dispose();
});

test('companion-view: shared work knowledge card loads multiple files (.txt/.md), removes one, clears all, and feeds Q&A', async () => {
  const container = createFakeDomContainer();
  const knowledgeArgs: Array<string | undefined> = [];

  const mockGemini = {
    preloadPresentationScript: () => {},
    setApiKey: () => {},
    generateConversationSuggestions: async () => ['Yes.', 'No.'] as [string, string],
    generatePresentationAnswer: async (_q: string, _s?: string, knowledge?: string) => {
      knowledgeArgs.push(knowledge);
      return {
        koreanMeaning: '예산은?',
        recommendedAnswer: 'It is 4.2 billion won.',
        isGrounded: true,
      };
    },
  } as unknown as GeminiApiClient;

  const handle = mountCompanionView(container, { geminiClient: mockGemini });
  const store = handle.getKnowledgeStore?.()!;
  assert.ok(store);

  // One shared card rendered once, visible in both presentation and conversation modes.
  assert.ok(container.innerHTML.includes('📚 업무 지식 (.txt / .md)'));
  assert.ok(container.innerHTML.includes('📄 파일 불러오기 (여러 개)'));
  assert.ok(container.innerHTML.includes('전체 지우기'));
  assert.ok(container.innerHTML.includes('accept=".txt,.md,text/plain"'));
  assert.ok(container.innerHTML.includes('multiple'));
  assert.ok(
    container.innerHTML.includes(
      '※ 안경엔 안 보이고, 발표·대화 Q&A 답변 근거로만 활용 (메모리 보관)'
    )
  );

  const fileInput = container.querySelector('#knowledgeFileInput') as any;
  const knowledgeList = container.querySelector('#knowledgeFileList') as any;
  const knowledgeStatus = container.querySelector('#knowledgeFileStatus') as any;

  const makeFile = (name: string, content: string, type = 'text/plain') => ({
    name,
    type,
    size: content.length,
    text: async () => content,
  });

  // Selecting 2 files adds both.
  fileInput.files = [
    makeFile('budget.txt', 'The 2027 budget for the Cheongju plant is 4.2 billion won.'),
    makeFile('notes.md', '# Notes\n\nSecond document.'),
  ];
  fileInput.value = 'C:\\fakepath\\budget.txt';
  fileInput.on_change();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(store.listFiles().length, 2);
  assert.ok(knowledgeList.innerHTML.includes('budget.txt'));
  assert.ok(knowledgeList.innerHTML.includes('notes.md'));
  assert.ok(knowledgeList.innerHTML.includes('×'));
  assert.ok(knowledgeStatus.textContent.startsWith('불러옴: 2개 파일 추가 (총 2개 · '));
  assert.equal(knowledgeStatus.style.color, '#b9f5b0');
  assert.equal(fileInput.value, ''); // cleared so re-selecting the same files triggers change

  // Loaded knowledge reaches the Presentation Q&A manager.
  await handle.getPresentationQaManager?.().handleTranscript({
    text: 'What is the plant budget?',
    isFinal: true,
  });
  assert.equal(knowledgeArgs.length, 1);
  assert.ok(knowledgeArgs[0]?.includes('=== budget.txt ==='));
  assert.ok(knowledgeArgs[0]?.includes('4.2 billion won'));

  // Removing a single file via the row × button (delegated click).
  knowledgeList.on_click({ target: { dataset: { knowledgeRemove: 'budget.txt' } } });
  assert.deepEqual(
    store.listFiles().map((file) => file.name),
    ['notes.md']
  );
  assert.equal(knowledgeList.innerHTML.includes('budget.txt'), false);
  assert.ok(knowledgeStatus.textContent.includes('삭제: budget.txt'));

  // Unsupported file mixed with a valid one: valid added, pdf excluded with a Korean reason.
  fileInput.files = [
    makeFile('deck.pdf', '%PDF-1.7 fake', 'application/pdf'),
    makeFile('extra.txt', 'Extra knowledge.'),
  ];
  fileInput.on_change();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    store.listFiles().map((file) => file.name),
    ['notes.md', 'extra.txt']
  );
  assert.ok(knowledgeStatus.textContent.includes('제외 1건'));
  assert.ok(knowledgeStatus.textContent.includes('지원하지 않는 파일 형식'));

  // Pure failure shows the Korean error message in red.
  fileInput.files = [makeFile('empty.txt', '   \n  ')];
  fileInput.on_change();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(knowledgeStatus.textContent.includes('비어 있습니다'));
  assert.equal(knowledgeStatus.style.color, '#fca5a5');

  // 전체 지우기 clears all files and updates the list.
  const btnClearKnowledge = container.querySelector('#btnClearKnowledgeFiles') as any;
  btnClearKnowledge.on_click();
  assert.equal(store.listFiles().length, 0);
  assert.ok(knowledgeList.innerHTML.includes('불러온 업무 지식 파일이 없습니다'));
  assert.ok(knowledgeStatus.textContent.includes('전체 지움'));

  handle.dispose();
});
