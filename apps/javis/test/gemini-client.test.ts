import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GeminiApiClient,
  PRESENTATION_OFF_SCRIPT_FALLBACK,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_MALFORMED_RESPONSE_MESSAGE,
  DEFAULT_GEMINI_MODEL,
  TRANSLATION_ERROR_PREFIX,
  TRANSLATION_EMPTY_MESSAGE,
  buildThinkingConfig,
} from '../src/gemini/gemini-client.ts';

function createMockFetch(jsonResponse: unknown, status = 200, ok = true): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    return {
      status,
      ok,
      json: async () => jsonResponse,
      text: async () => JSON.stringify(jsonResponse),
    } as unknown as Response;
  }) as typeof fetch;
}

test('GeminiApiClient: throws "Gemini 키 필요" if key is empty', async () => {
  const client = new GeminiApiClient({ apiKey: '' });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute for direct test
      await client['executeGenerateContent']('test', {});
    },
    { message: 'Gemini 키 필요' }
  );
});

test('GeminiApiClient: conversation mode en returns 2 English lines', async () => {
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                line1: 'Yes, that sounds great.',
                line2: 'Let me double-check the schedule.',
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  const [line1, line2] = await client.generateConversationSuggestions('Can we meet tomorrow?', 'en');
  assert.equal(line1, 'Yes, that sounds great.');
  assert.equal(line2, 'Let me double-check the schedule.');
});

test('GeminiApiClient: conversation mode ja returns 2 Korean phonetic lines', async () => {
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                line1: '하잇, 다이죠부데스',
                line2: '스미마셍, 무리데스',
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  const [line1, line2] = await client.generateConversationSuggestions('大丈夫ですか？', 'ja');
  assert.equal(line1, '하잇, 다이죠부데스');
  assert.equal(line2, '스미마셍, 무리데스');
});

test('GeminiApiClient: conversation mode zh returns 2 Korean phonetic lines', async () => {
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                line1: '하오더, 메이원티',
                line2: '뿌하오이스, 부싱',
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  const [line1, line2] = await client.generateConversationSuggestions('这个可以吗？', 'zh');
  assert.equal(line1, '하오더, 메이원티');
  assert.equal(line2, '뿌하오이스, 부싱');
});

test('GeminiApiClient: conversation mode returns safe fallback ["", ""] on error', async () => {
  const failingFetch: typeof fetch = (async () => {
    throw new Error('Network error');
  }) as typeof fetch;

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: failingFetch,
  });

  const suggestions = await client.generateConversationSuggestions('Is it okay?', 'en');
  assert.deepEqual(suggestions, ['', '']);
});

test('GeminiApiClient: presentation mode with grounded question returns accurate English answer', async () => {
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                koreanMeaning: 'G2 디스플레이 해상도는?',
                isGrounded: true,
                recommendedAnswer: 'It is 576 by 288 monochrome OLED.',
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  client.preloadPresentationScript('The Even G2 display has 576x288 monochrome OLED resolution.');

  const result = await client.generatePresentationAnswer('What is the G2 resolution?');
  assert.equal(result.isGrounded, true);
  assert.equal(result.koreanMeaning, 'G2 디스플레이 해상도는?');
  assert.equal(result.recommendedAnswer, 'It is 576 by 288 monochrome OLED.');
});

test('GeminiApiClient: presentation mode off-script question enforces safe fallback (zero hallucination)', async () => {
  // Even if LLM attempted to hallucinate an answer, isGrounded: false forces safe fallback
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                koreanMeaning: '주가 전망은 어떤가요?',
                isGrounded: false,
                recommendedAnswer: 'Our stock will rise 200%.', // hallucinated answer
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  client.preloadPresentationScript('Today we demonstrate the JAVIS teleprompter application.');

  const result = await client.generatePresentationAnswer('What is your next quarter stock forecast?');
  assert.equal(result.isGrounded, false);
  assert.equal(result.koreanMeaning, '주가 전망은 어떤가요?');
  assert.equal(result.recommendedAnswer, PRESENTATION_OFF_SCRIPT_FALLBACK);
});

test('GeminiApiClient: presentation mode network failure safely falls back', async () => {
  const failingFetch: typeof fetch = (async () => {
    throw new Error('API down');
  }) as typeof fetch;

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: failingFetch,
  });

  const result = await client.generatePresentationAnswer('Any question');
  assert.equal(result.isGrounded, false);
  assert.equal(result.koreanMeaning, '질문 감지됨');
  assert.equal(result.recommendedAnswer, PRESENTATION_OFF_SCRIPT_FALLBACK);
});

test('GeminiApiClient: translateToKorean translates text and returns empty string (never the original) on error', async () => {
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                translation: '로드맵이 승인되었습니다.',
              }),
            },
          ],
        },
      },
    ],
  };

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch(mockResponse),
  });

  const translation = await client.translateToKorean('The roadmap has been approved.');
  assert.equal(translation, '로드맵이 승인되었습니다.');

  // Error: must return '' (not the original English text) and report a safe notice.
  const notices: string[] = [];
  const failingClient = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    onTranslationError: (message) => notices.push(message),
    fetchFn: ((async () => {
      throw new Error('Translation failed');
    }) as typeof fetch),
  });

  const fallbackResult = await failingClient.translateToKorean('Original English text');
  assert.equal(fallbackResult, '');
  assert.notEqual(fallbackResult, 'Original English text');
  assert.equal(notices.length, 1);
  assert.ok(notices[0].startsWith(TRANSLATION_ERROR_PREFIX));
  assert.ok(notices[0].includes('Translation failed'));

  // Empty response from the model also returns '' and reports a notice.
  const emptyNotices: string[] = [];
  const emptyClient = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    onTranslationError: (message) => emptyNotices.push(message),
    fetchFn: createMockFetch({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ translation: '   ' }) }] } }],
    }),
  });
  assert.equal(await emptyClient.translateToKorean('Hello there'), '');
  assert.equal(emptyNotices.length, 1);
  assert.equal(emptyNotices[0], `${TRANSLATION_ERROR_PREFIX}${TRANSLATION_EMPTY_MESSAGE}`);
});

test('GeminiApiClient: default model is the active gemini-3.5-flash-lite with thinkingLevel low', async () => {
  assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.deepEqual(buildThinkingConfig(DEFAULT_GEMINI_MODEL), { thinkingLevel: 'low' });
  assert.equal('thinkingBudget' in (buildThinkingConfig(DEFAULT_GEMINI_MODEL) ?? {}), false);

  let capturedUrl = '';
  let capturedBody: any = null;
  const mockResponse = {
    candidates: [
      { content: { parts: [{ text: JSON.stringify({ line1: 'Yes.', line2: 'No.' }) }] } },
    ],
  };
  const spyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedBody = JSON.parse(String(init?.body));
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  assert.equal(client.getModel(), 'gemini-3.5-flash-lite');
  await client.generateConversationSuggestions('Ready?', 'en');

  assert.ok(capturedUrl.includes('/models/gemini-3.5-flash-lite:generateContent'));
  assert.deepEqual(capturedBody.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal('thinkingBudget' in capturedBody.generationConfig.thinkingConfig, false);
  // Gemini 3.x deprecated sampling parameters -> temperature is omitted there.
  assert.equal('temperature' in capturedBody.generationConfig, false);

  // Gemini 2.5 models still receive their supported thinkingBudget + temperature.
  let body25: any = null;
  const spy25 = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    body25 = JSON.parse(String(init?.body));
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;
  const client25 = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    model: 'gemini-2.5-flash',
    fetchFn: spy25,
  });
  await client25.generateConversationSuggestions('Ready?', 'en');
  assert.deepEqual(body25.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.equal(body25.generationConfig.temperature, 0.1);
});

test('GeminiApiClient: sends API key via x-goog-api-key header and never in URL query', async () => {
  const secret = 'secret_gemini_key_123';
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({ line1: 'Yes.', line2: 'No.' }),
            },
          ],
        },
      },
    ],
  };
  const spyFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: secret, fetchFn: spyFetch });
  await client.generateConversationSuggestions('Can we start?', 'en');

  assert.ok(
    capturedUrl.startsWith(
      `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}`
    )
  );
  assert.ok(capturedUrl.endsWith(':generateContent'));
  assert.equal(capturedUrl.includes('?key='), false);
  assert.equal(capturedUrl.includes('key='), false);
  assert.equal(capturedUrl.includes(secret), false);
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers['x-goog-api-key'], secret);
  assert.equal(headers['Content-Type'], 'application/json');
});

test('GeminiApiClient: includes recent conversation context block in en/ja/zh prompts', async () => {
  const prompts: string[] = [];
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({ line1: '네.', line2: '아니요.' }),
            },
          ],
        },
      },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    prompts.push(body.contents[0].parts[0].text);
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  const recentTurns = [
    { original: 'We should launch on Friday.', translation: '우리는 금요일에 출시해야 해요.' },
    { original: 'Do you agree?', translation: '동의하세요?' },
  ];

  await client.generateConversationSuggestions('Yeah, that works?', 'en', recentTurns);
  await client.generateConversationSuggestions('大丈夫？', 'ja', recentTurns);
  await client.generateConversationSuggestions('可以吗？', 'zh', recentTurns);

  assert.equal(prompts.length, 3);
  for (const prompt of prompts) {
    assert.ok(prompt.includes('Recent conversation context (oldest to newest):'));
    assert.ok(prompt.includes('- We should launch on Friday. (KO: 우리는 금요일에 출시해야 해요.)'));
    assert.ok(prompt.includes('- Do you agree? (KO: 동의하세요?)'));
    assert.ok(
      prompt.indexOf('Recent conversation context (oldest to newest):') <
        prompt.indexOf('The partner asked in')
    );
  }
  assert.ok(prompts[0].includes('The partner asked in English: "Yeah, that works?"'));
  assert.ok(prompts[1].includes('The partner asked in Japanese: "大丈夫？"'));
  assert.ok(prompts[2].includes('The partner asked in Chinese: "可以吗？"'));

  // Even if more than 5 turns are passed, only the last 5 are included.
  prompts.length = 0;
  const sixTurns = Array.from({ length: 6 }, (_, i) => ({ original: `Turn ${i + 1}` }));
  await client.generateConversationSuggestions('Latest?', 'en', sixTurns);
  assert.equal(prompts[0].includes('- Turn 1\n'), false);
  assert.ok(prompts[0].includes('- Turn 2\n'));
  assert.ok(prompts[0].includes('- Turn 6\n'));
});

test('GeminiApiClient: omits context block when no recent turns are passed (backward compatible)', async () => {
  let capturedPrompt = '';
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [{ text: JSON.stringify({ line1: 'Yes.', line2: 'No.' }) }],
        },
      },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedPrompt = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  const [line1, line2] = await client.generateConversationSuggestions('Is it ready?', 'en');

  assert.equal(line1, 'Yes.');
  assert.equal(line2, 'No.');
  assert.equal(capturedPrompt.includes('Recent conversation context'), false);
  assert.ok(capturedPrompt.includes('The partner asked in English: "Is it ready?"'));
});

test('GeminiApiClient: error messages scrub the API key', async () => {
  const secret = 'AIzaSySecretApiKey999';
  const failingFetch: typeof fetch = (async () => {
    return {
      status: 403,
      ok: false,
      text: async () => `Forbidden request with key ${secret}`,
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({
    apiKey: secret,
    fetchFn: failingFetch,
  });

  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await client['executeGenerateContent']('test', {});
    },
    (err: Error) => {
      assert.ok(!err.message.includes(secret), 'Secret key must be scrubbed from error');
      assert.ok(err.message.includes('[REDACTED]'), 'Redacted replacement should be present');
      return true;
    }
  );
});

test('GeminiApiClient: injects knowledge context block into conversation prompts (en/ja/zh)', async () => {
  const capturedBodies: Array<{ prompt: string; system: string }> = [];
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [{ text: JSON.stringify({ line1: '네.', line2: '아니요.' }) }],
        },
      },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    capturedBodies.push({
      prompt: body.contents[0].parts[0].text,
      system: body.systemInstruction?.parts?.[0]?.text ?? '',
    });
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  const knowledge = '=== budget.md ===\nThe 2027 budget for the Cheongju plant is 4.2 billion won.';

  await client.generateConversationSuggestions('What is the plant budget?', 'en', [], knowledge);
  await client.generateConversationSuggestions('予算は？', 'ja', [], knowledge);
  await client.generateConversationSuggestions('预算是多少？', 'zh', [], knowledge);

  assert.equal(capturedBodies.length, 3);
  for (const { prompt, system } of capturedBodies) {
    assert.ok(prompt.includes('Reference work knowledge (use when relevant to answer accurately):'));
    assert.ok(prompt.includes('=== budget.md ==='));
    assert.ok(prompt.includes('4.2 billion won'));
    assert.ok(
      prompt.indexOf('Reference work knowledge') < prompt.indexOf('The partner asked in')
    );
    // Existing system instructions stay intact.
    assert.ok(system.length > 0);
  }
  assert.ok(capturedBodies[0].prompt.includes('The partner asked in English: "What is the plant budget?"'));
  assert.ok(capturedBodies[1].prompt.includes('The partner asked in Japanese: "予算は？"'));
  assert.ok(capturedBodies[2].prompt.includes('The partner asked in Chinese: "预算是多少？"'));
});

test('GeminiApiClient: injects knowledge context block into presentation prompt and allows grounded answers from it', async () => {
  let capturedPrompt = '';
  let capturedSystem = '';
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                koreanMeaning: '예산은 얼마인가요?',
                isGrounded: true,
                recommendedAnswer: 'The Cheongju plant budget is 4.2 billion won.',
              }),
            },
          ],
        },
      },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    capturedPrompt = body.contents[0].parts[0].text;
    capturedSystem = body.systemInstruction?.parts?.[0]?.text ?? '';
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  client.preloadPresentationScript('Welcome to our JAVIS demo.');
  const knowledge = '=== budget.md ===\nThe 2027 budget for the Cheongju plant is 4.2 billion won.';

  const result = await client.generatePresentationAnswer('What is the plant budget?', undefined, knowledge);

  assert.equal(result.isGrounded, true);
  assert.equal(result.recommendedAnswer, 'The Cheongju plant budget is 4.2 billion won.');
  assert.ok(capturedPrompt.includes('PRESENTATION SCRIPT:'));
  assert.ok(capturedPrompt.includes('Welcome to our JAVIS demo.'));
  assert.ok(capturedPrompt.includes('Reference work knowledge (use when relevant to answer accurately):'));
  assert.ok(capturedPrompt.includes('4.2 billion won'));
  assert.ok(
    capturedPrompt.indexOf('Reference work knowledge') < capturedPrompt.indexOf('AUDIENCE QUESTION:')
  );
  assert.ok(capturedSystem.includes('reference work knowledge'));
});

test('GeminiApiClient: omits knowledge block and keeps script-only grounding when knowledgeContext is absent (backward compatible)', async () => {
  let capturedPrompt = '';
  let capturedSystem = '';
  const mockResponse = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                koreanMeaning: '질문',
                isGrounded: false,
                recommendedAnswer: 'Should be ignored',
              }),
            },
          ],
        },
      },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    capturedPrompt = body.contents[0].parts[0].text;
    capturedSystem = body.systemInstruction?.parts?.[0]?.text ?? '';
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({ apiKey: 'secret_gemini_key_123', fetchFn: spyFetch });
  client.preloadPresentationScript('Script only facts.');

  const result = await client.generatePresentationAnswer('Anything else?');

  assert.equal(result.isGrounded, false);
  assert.equal(result.recommendedAnswer, PRESENTATION_OFF_SCRIPT_FALLBACK);
  assert.equal(capturedPrompt.includes('Reference work knowledge'), false);
  assert.ok(capturedSystem.includes('provided presentation script.'));
  assert.equal(capturedSystem.includes('reference work knowledge'), false);
});

test('GeminiApiClient: sends 1024 maxOutputTokens and thinkingBudget 0 for explicit gemini-2.5-flash', async () => {
  let capturedBody: any = null;
  const mockResponse = {
    candidates: [
      { content: { parts: [{ text: JSON.stringify({ line1: 'Yes.', line2: 'No.' }) }] } },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body));
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    model: 'gemini-2.5-flash',
    fetchFn: spyFetch,
  });
  await client.generateConversationSuggestions('Can we start?', 'en');

  assert.equal(GEMINI_MAX_OUTPUT_TOKENS, 1024);
  assert.equal(capturedBody.generationConfig.maxOutputTokens, 1024);
  assert.deepEqual(capturedBody.generationConfig.thinkingConfig, { thinkingBudget: 0 });
});

test('GeminiApiClient: thinkingConfig matches model support (2.5 Flash budget 0, 2.5 Pro omitted, default 3.5 Flash-Lite thinkingLevel low)', async () => {
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash'), { thinkingBudget: 0 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash-lite'), { thinkingBudget: 0 });
  assert.equal(buildThinkingConfig('gemini-2.5-pro'), null);
  assert.deepEqual(buildThinkingConfig('gemini-3.5-flash-lite'), { thinkingLevel: 'low' });
  assert.deepEqual(buildThinkingConfig('gemini-3.8-flash'), { thinkingLevel: 'low' });
  assert.equal('thinkingBudget' in (buildThinkingConfig('gemini-3.8-flash') ?? {}), false);
  assert.deepEqual(buildThinkingConfig('gemini-3.1-pro-preview'), { thinkingLevel: 'low' });
  assert.equal(buildThinkingConfig('unknown-model'), null);

  const bodies: any[] = [];
  const mockResponse = {
    candidates: [
      { content: { parts: [{ text: JSON.stringify({ line1: 'Yes.', line2: 'No.' }) }] } },
    ],
  };
  const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return {
      status: 200,
      ok: true,
      json: async () => mockResponse,
      text: async () => JSON.stringify(mockResponse),
    } as unknown as Response;
  }) as typeof fetch;

  const proClient = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    model: 'gemini-2.5-pro',
    fetchFn: spyFetch,
  });
  await proClient.generateConversationSuggestions('Ready?', 'en');
  assert.equal(bodies[0].generationConfig.maxOutputTokens, 1024);
  assert.equal('thinkingConfig' in bodies[0].generationConfig, false);

  const g3Client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    model: 'gemini-3.8-flash',
    fetchFn: spyFetch,
  });
  await g3Client.generateConversationSuggestions('Ready?', 'en');
  assert.deepEqual(bodies[1].generationConfig.thinkingConfig, { thinkingLevel: 'low' });
});

test('GeminiApiClient: malformed responses (missing candidates, empty parts, truncated/non-JSON) are guarded with safe Korean error', async () => {
  const malformedMessage = (err: Error): boolean => {
    assert.equal(err.message, GEMINI_MALFORMED_RESPONSE_MESSAGE);
    assert.equal(err.message.includes('secret_gemini_key_123'), false);
    return true;
  };

  // 1) Missing candidates field
  let client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch({}),
  });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await client['executeGenerateContent']('x', {});
    },
    malformedMessage
  );
  assert.deepEqual(await client.generateConversationSuggestions('Is it ready?', 'en'), ['', '']);
  const presMissing = await client.generatePresentationAnswer('Is it ready?');
  assert.equal(presMissing.koreanMeaning, '질문 감지됨');
  assert.equal(presMissing.recommendedAnswer, PRESENTATION_OFF_SCRIPT_FALLBACK);
  assert.equal(presMissing.isGrounded, false);
  assert.equal(await client.translateToKorean('Hello there'), '');

  // 2) Empty parts
  client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch({ candidates: [{ content: { parts: [] } }] }),
  });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await client['executeGenerateContent']('x', {});
    },
    malformedMessage
  );
  assert.deepEqual(await client.generateConversationSuggestions('Ready?', 'en'), ['', '']);

  // 3) Truncated / non-JSON text payload
  client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch({
      candidates: [{ content: { parts: [{ text: '{"line1":"Yes' }] } }],
    }),
  });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await client['executeGenerateContent']('x', {});
    },
    malformedMessage
  );
  assert.deepEqual(await client.generateConversationSuggestions('Ready?', 'en'), ['', '']);
  assert.equal(await client.translateToKorean('Original text'), '');

  // 4) Valid JSON but not an object (schema mismatch)
  client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch({
      candidates: [{ content: { parts: [{ text: '"just a string"' }] } }],
    }),
  });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await client['executeGenerateContent']('x', {});
    },
    malformedMessage
  );

  // 5) Non-JSON HTTP body (e.g. gateway HTML page)
  const badBodyFetch = (async () => {
    return {
      status: 200,
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
      text: async () => '<html>bad gateway</html>',
    } as unknown as Response;
  }) as typeof fetch;
  const badBodyClient = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: badBodyFetch,
  });
  await assert.rejects(
    async () => {
      // @ts-expect-error accessing private execute
      await badBodyClient['executeGenerateContent']('x', {});
    },
    malformedMessage
  );
  assert.deepEqual(await badBodyClient.generateConversationSuggestions('Ready?', 'en'), ['', '']);

  // 6) Thought parts are skipped and multiple text parts are joined
  client = new GeminiApiClient({
    apiKey: 'secret_gemini_key_123',
    fetchFn: createMockFetch({
      candidates: [
        {
          content: {
            parts: [
              { text: 'internal reasoning that must be ignored', thought: true },
              { text: '{"line1":' },
              { text: '"Sure.","line2":"Later."}' },
            ],
          },
        },
      ],
    }),
  });
  assert.deepEqual(await client.generateConversationSuggestions('Ready?', 'en'), ['Sure.', 'Later.']);
});

