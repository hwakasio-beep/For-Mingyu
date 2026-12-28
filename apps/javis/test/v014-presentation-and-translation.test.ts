import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk';
import { JAVIS_VERSION } from '../src/version.ts';
import { mountCompanionView } from '../src/ui/companion-view.ts';
import { PresentationScriptSession } from '../src/remote/remote-controller.ts';
import { renderDisplay, renderPresentationQa, renderConversation } from '../src/core/display-model.ts';
import { renderG2DisplayHtml } from '../src/ui/g2-preview-view.ts';
import {
  G2GlassesDisplay,
  G2_GLASSES_LOWER_CONTAINER_ID,
  G2_GLASSES_LOWER_TEXT_BRIGHTNESS,
  G2_GLASSES_SPLIT_LOWER_HEIGHT,
  G2_GLASSES_SPLIT_UPPER_HEIGHT,
  G2_GLASSES_TEXT_BRIGHTNESS,
  G2_GLASSES_UPPER_CONTAINER_ID,
  buildG2StartUpPage,
  buildGlassesFrame,
  type EvenAppGlassesBridgeLike,
} from '../src/display/g2-glasses-bridge.ts';
import type { SttSessionManager } from '../src/stt/stt-session-manager.ts';
import type { GeminiApiClient } from '../src/gemini/gemini-client.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, '..');

function squash(text: string): string {
  return text.replace(/\s+/g, '');
}

function toPlain(value: unknown): any {
  if (value && typeof (value as { toJson?: unknown }).toJson === 'function') {
    return (value as { toJson: () => unknown }).toJson();
  }
  return value;
}

const wait = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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

test('v0.1.4 version: manifests and JAVIS_VERSION agree, and the phone header shows v0.1.4', async () => {
  const appJson = JSON.parse(readFileSync(join(APP_ROOT, 'app.json'), 'utf8'));
  const packageJson = JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8'));
  const packageLock = JSON.parse(readFileSync(join(APP_ROOT, 'package-lock.json'), 'utf8'));

  assert.equal(JAVIS_VERSION, '0.1.4');
  assert.equal(appJson.version, '0.1.4');
  assert.equal(packageJson.version, '0.1.4');
  assert.equal(packageLock.version, '0.1.4');
  assert.equal(packageLock.packages[''].version, '0.1.4');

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
    glassesDisplay: new G2GlassesDisplay({ bridgeResolver: async () => null, minUpdateIntervalMs: 0 }),
  });

  // Visible in the top header chip, not buried in settings.
  assert.ok(container.innerHTML.includes('id="appVersionBadge"'));
  assert.ok(container.innerHTML.includes('v0.1.4'));
  // The badge chip is in the top <header> (visible on first screen).
  const headerStart = container.innerHTML.indexOf('<header');
  const headerEnd = container.innerHTML.indexOf('</header>');
  const badgeAt = container.innerHTML.indexOf('id="appVersionBadge"');
  assert.ok(headerStart >= 0 && badgeAt > headerStart && badgeAt < headerEnd);

  handle.dispose();
});

test('v0.1.4 presentation: page 1 = sentences 1–4, page 2 = 5–8, last page = rest — all shown whole on preview and glasses', () => {
  const sentences = Array.from(
    { length: 10 },
    (_, i) => `Presentation sentence number ${i + 1} explains one complete point for the audience.`
  );
  const session = new PresentationScriptSession(sentences.join(' '));
  assert.equal(session.getTotalPages(), 3);

  // Page 1: sentences 1–4.
  const state1 = session.getDisplayState('connected');
  const vm1 = renderDisplay({ ...state1, qaOverlay: null });
  assert.equal(vm1.type, 'presentation-normal');
  if (vm1.type === 'presentation-normal') {
    assert.equal(vm1.currentLines.length, 4);
    assert.deepEqual(vm1.currentLines.map((l) => l.text), sentences.slice(0, 4));
    assert.equal(vm1.previewLine, null);
    assert.equal(vm1.pageNumber, 1);
    assert.equal(vm1.totalPages, 3);
  }

  // Phone preview shows all 4 complete sentences, scrollable, with zero clipping rules.
  const html = renderG2DisplayHtml(vm1);
  for (const sentence of sentences.slice(0, 4)) {
    assert.ok(html.includes(sentence), `phone preview missing: ${sentence}`);
  }
  assert.ok(html.includes('4문장 전체'));
  assert.ok(html.includes('overflow-y:auto'));
  assert.equal(html.includes('overflow:hidden'), false);
  assert.equal(html.includes('text-overflow:ellipsis'), false);
  assert.equal(html.includes('white-space:nowrap'), false);
  assert.equal(html.includes('…'), false);

  // Glasses frame: full-screen container content carries all 4 sentences whole (no slicing).
  const frame1 = buildGlassesFrame(vm1);
  assert.equal(frame1.layout, 'full');
  assert.equal(frame1.upper.includes('…'), false);
  assert.equal(squash(frame1.upper), squash(sentences.slice(0, 4).join(' ')));
  const page = buildG2StartUpPage(vm1);
  assert.equal(page.containerTotalNum, 1);
  assert.equal(page.textObject[0].height, 288);
  assert.equal(squash(page.textObject[0].content), squash(sentences.slice(0, 4).join(' ')));
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });
  // 3 pages × nothing dropped: every sentence appears in exactly one page.
  assert.equal(squash(sentences.join(' ')), squash(frame1.upper + ' ' + sentences.slice(4).join(' ')));

  // Page 2: sentences 5–8; page 3: remaining 9–10.
  assert.equal(session.nextPage(), true);
  const vm2 = renderDisplay({ ...session.getDisplayState('connected'), qaOverlay: null });
  assert.equal(vm2.type, 'presentation-normal');
  if (vm2.type === 'presentation-normal') {
    assert.deepEqual(vm2.currentLines.map((l) => l.text), sentences.slice(4, 8));
  }
  assert.equal(session.nextPage(), true);
  const vm3 = renderDisplay({ ...session.getDisplayState('connected'), qaOverlay: null });
  assert.equal(vm3.type, 'presentation-normal');
  if (vm3.type === 'presentation-normal') {
    assert.deepEqual(vm3.currentLines.map((l) => l.text), sentences.slice(8));
  }
  assert.equal(session.nextPage(), false);
});

test('v0.1.4 conversation: v1.0.3 two-container split fixes TOP original / BOTTOM Korean translation on real G2', () => {
  const vm = renderConversation({
    mode: 'conversation',
    originalLine: 'Could you explain the latency numbers in more detail?',
    translationLine: '지연 시간 수치를 더 자세히 설명해 주실 수 있나요?',
    translationStatus: 'ready',
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  assert.equal(vm.type, 'conversation');

  const frame = buildGlassesFrame(vm);
  assert.equal(frame.layout, 'split');
  assert.equal(frame.upper, 'Could you explain the latency numbers in more detail?');
  assert.equal(frame.lower, '지연 시간 수치를 더 자세히 설명해 주실 수 있나요?');
  assert.equal(/[가-힣]/.test(frame.upper), false);
  assert.equal(/[A-Za-z]/.test(frame.lower), false);

  // Exact v1.0.3 container configuration (120 / 168, brightness 4 / 3, bordered lower).
  const page = buildG2StartUpPage(vm);
  assert.equal(page.containerTotalNum, 2);
  const [upper, lower] = page.textObject;
  assert.equal(upper.height, G2_GLASSES_SPLIT_UPPER_HEIGHT);
  assert.equal(upper.height, 120);
  assert.equal(upper.yPosition, 0);
  assert.equal(upper.textColor, G2_GLASSES_TEXT_BRIGHTNESS);
  assert.equal(upper.borderWidth, 0);
  assert.equal(upper.paddingLength, 6);
  assert.equal(upper.isEventCapture, 1);
  assert.equal(lower.height, G2_GLASSES_SPLIT_LOWER_HEIGHT);
  assert.equal(lower.height, 168);
  assert.equal(lower.yPosition, 120);
  assert.equal(lower.yPosition + lower.height, 288);
  assert.equal(lower.textColor, G2_GLASSES_LOWER_TEXT_BRIGHTNESS);
  assert.equal(lower.textColor, 3);
  assert.equal(lower.borderWidth, 1);
  assert.equal(lower.borderColor, 8);
  assert.equal(lower.borderRadius, 4);
  assert.equal(lower.paddingLength, 6);
  assert.equal(lower.isEventCapture, 0);
  assert.deepEqual(validateEvenHubPageContainer(page), { valid: true });
});

test('v0.1.4 conversation: phone preview mirrors the two blocks (original top, framed Korean translation below)', () => {
  const vm = renderConversation({
    mode: 'conversation',
    originalLine: 'Did you finish the review yesterday?',
    translationLine: '어제 리뷰 끝냈어요?',
    translationStatus: 'ready',
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  const html = renderG2DisplayHtml(vm);
  assert.ok(html.indexOf('ORIGINAL') >= 0);
  assert.ok(html.indexOf('ORIGINAL') < html.indexOf('번역 · KOREAN'));
  assert.ok(html.indexOf('Did you finish the review yesterday?') < html.indexOf('어제 리뷰 끝냈어요?'));
  // Lower (translation) block is visually framed like the G2 lower container.
  assert.ok(html.includes('border:1px solid'));
  assert.equal(html.includes('overflow:hidden'), false);
});

test('v0.1.4 Q&A: Q. goes to the TOP container, A. to the BOTTOM container, and dismiss restores the same 4-sentence page', async () => {
  const koreanQuestion = '지연 시간 수치를 더 명확히 설명해 주실 수 있나요?';
  const englishAnswer = 'Yes, end-to-end latency is under 800ms.';
  const qaVm = renderPresentationQa({
    mode: 'presentation',
    scriptLines: ['Script one.', 'Script two.', 'Script three.', 'Script four.'],
    currentLineIndex: 0,
    pageLines: ['Script one.', 'Script two.', 'Script three.', 'Script four.'],
    pageNumber: 1,
    totalPages: 2,
    connectionStatus: 'connected',
    qaOverlay: {
      questionText: 'Can you clarify the latency numbers?',
      koreanMeaning: koreanQuestion,
      recommendedAnswer: englishAnswer,
    },
  });

  const qaFrame = buildGlassesFrame(qaVm);
  assert.equal(qaFrame.layout, 'split');
  assert.equal(qaFrame.upper, `Q. ${koreanQuestion}`);
  assert.equal(qaFrame.lower, `A. ${englishAnswer}`);
  const qaPage = buildG2StartUpPage(qaVm);
  assert.equal(qaPage.containerTotalNum, 2);
  assert.equal(qaPage.textObject[0].content, `Q. ${koreanQuestion}`);
  assert.equal(qaPage.textObject[1].content, `A. ${englishAnswer}`);
  assert.deepEqual(validateEvenHubPageContainer(qaPage), { valid: true });

  // End-to-end bridge: full page -> Q&A split -> same full page again.
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const pageVm = renderDisplay({
    mode: 'presentation',
    scriptLines: ['Script one.', 'Script two.', 'Script three.', 'Script four.'],
    currentLineIndex: 0,
    pageLines: ['Script one.', 'Script two.', 'Script three.', 'Script four.'],
    pageNumber: 1,
    totalPages: 2,
    connectionStatus: 'connected',
    qaOverlay: null,
  });

  await display.ensureStartupPage(pageVm);
  const before = toPlain(bridge.createCalls[0]).textObject[0].content;
  assert.equal(before, 'Script one. Script two. Script three. Script four.');

  display.update(qaVm);
  await wait();
  assert.equal(bridge.rebuildCalls.length, 1);
  const rebuiltQa = toPlain(bridge.rebuildCalls[0]);
  assert.equal(rebuiltQa.containerTotalNum, 2);
  assert.equal(rebuiltQa.textObject[0].content, `Q. ${koreanQuestion}`);
  assert.equal(rebuiltQa.textObject[1].content, `A. ${englishAnswer}`);

  display.update(pageVm);
  await wait();
  assert.equal(bridge.rebuildCalls.length, 2);
  const restored = toPlain(bridge.rebuildCalls[1]);
  assert.equal(restored.containerTotalNum, 1);
  assert.equal(restored.textObject[0].content, before, 'exact same 4-sentence page returns');

  display.dispose();
});

test('v0.1.4 conversation end-to-end: split rebuild then lower-first upgrades with v1.0.3 text colors', async () => {
  const bridge = new MockGlassesBridge();
  const display = new G2GlassesDisplay({ bridge, minUpdateIntervalMs: 0 });
  const presentationVm = renderDisplay({
    mode: 'presentation',
    scriptLines: ['Alpha.', 'Beta.', 'Gamma.', 'Delta.'],
    currentLineIndex: 0,
    connectionStatus: 'connected',
    qaOverlay: null,
  });
  await display.ensureStartupPage(presentationVm);

  const first = renderConversation({
    mode: 'conversation',
    originalLine: 'Are you ready?',
    translationLine: '준비되셨나요?',
    translationStatus: 'ready',
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  display.update(first);
  await wait();
  assert.equal(bridge.rebuildCalls.length, 1);
  const rebuilt = toPlain(bridge.rebuildCalls[0]);
  assert.equal(rebuilt.containerTotalNum, 2);
  assert.equal(rebuilt.textObject[0].content, 'Are you ready?');
  assert.equal(rebuilt.textObject[1].content, '준비되셨나요?');

  const second = renderConversation({
    mode: 'conversation',
    originalLine: 'What time is the meeting?',
    translationLine: '회의는 몇 시인가요?',
    translationStatus: 'ready',
    answerSlots: ['', ''],
    connectionStatus: 'connected',
  });
  display.update(second);
  await wait();
  assert.equal(bridge.upgradeCalls.length, 2);
  const [lowerUpgrade, upperUpgrade] = bridge.upgradeCalls.map(toPlain);
  // v1.0.3 flush order: lower (translation) first, then upper (original).
  assert.equal(lowerUpgrade.containerID, G2_GLASSES_LOWER_CONTAINER_ID);
  assert.equal(lowerUpgrade.content, '회의는 몇 시인가요?');
  assert.equal(lowerUpgrade.textColor, G2_GLASSES_LOWER_TEXT_BRIGHTNESS);
  assert.equal(upperUpgrade.containerID, G2_GLASSES_UPPER_CONTAINER_ID);
  assert.equal(upperUpgrade.content, 'What time is the meeting?');
  assert.equal(upperUpgrade.textColor, G2_GLASSES_TEXT_BRIGHTNESS);

  display.dispose();
});
