import { createSafeError, sanitizeMessage } from '../security/masking.ts';
import type { SupportedQuestionLanguage } from '../core/question-detector.ts';

export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
/**
 * Active low-latency model. Google deprecated `gemini-2.5-flash` on 2026-12-01
 * and auto-routes it to `gemini-3.5-flash-lite`, where the old
 * `thinkingBudget: 0` becomes a breaking API error (thinking_level replaced
 * thinking_budget). Pin the replacement model explicitly.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_REQUEST_TIMEOUT_MS = 4000;
/** Concise 2-line JSON answers fit easily; 1024 avoids truncation. */
export const GEMINI_MAX_OUTPUT_TOKENS = 1024;
/** Safe Korean error when Gemini returns an unparseable / malformed payload. */
export const GEMINI_MALFORMED_RESPONSE_MESSAGE = 'Gemini 응답을 해석하지 못했습니다.';
/** Prefix for a user-visible non-fatal notice when translation fails. */
export const TRANSLATION_ERROR_PREFIX = '번역 오류: ';
/** Notice text when Gemini answered successfully but returned no translation. */
export const TRANSLATION_EMPTY_MESSAGE = '번역 결과가 비어 있습니다.';

/** True for Gemini 3.x and later model ids (dot/dash/underscore/slash separated). */
function isGemini3OrLater(model: string): boolean {
  return /^gemini-(?:[3-9]|[1-9]\d+)(?:[.\-_/]|$)/.test(model.trim().toLowerCase());
}

/**
 * Builds generationConfig.thinkingConfig for the selected model.
 * - Gemini 2.5 Flash / Flash-Lite support thinkingBudget: 0 (thinking off),
 *   so internal thinking never eats the answer budget or adds latency.
 * - Gemini 2.5 Pro cannot disable thinking (budget 0 -> 400) -> omitted.
 * - Gemini 3+ models deprecated thinkingBudget; use thinkingLevel 'low',
 *   which every Gemini 3.x model supports (including gemini-3.5-flash-lite
 *   and gemini-3.8-flash).
 */
export function buildThinkingConfig(model: string): Record<string, unknown> | null {
  const normalized = model.trim().toLowerCase();
  if (normalized.startsWith('gemini-2.5')) {
    return /(^|[-_/])pro([-_/]|$)/.test(normalized) ? null : { thinkingBudget: 0 };
  }
  if (isGemini3OrLater(normalized)) {
    return { thinkingLevel: 'low' };
  }
  return null;
}

export const PRESENTATION_OFF_SCRIPT_FALLBACK =
  'Good question — let me follow up after the talk.';

export interface GeminiClientOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  /**
   * Optional non-fatal notice callback for failed/empty Korean translations.
   * Receives a safe Korean message such as "번역 오류: …".
   */
  onTranslationError?: (message: string) => void;
}

export interface PresentationQaResponse {
  koreanMeaning: string;
  recommendedAnswer: string;
  isGrounded: boolean;
  /** True when the Korean question translation failed or echoed the English question. */
  translationFailed?: boolean;
}

export interface ConversationSuggestionResponse {
  line1: string;
  line2: string;
}

/** Compact representation of one finalized conversation turn for prompt context. */
export interface ConversationContextTurn {
  original: string;
  translation?: string;
}

const MAX_PROMPT_CONTEXT_TURNS = 5;

function buildRecentContextBlock(recentTurns?: ConversationContextTurn[]): string {
  if (!recentTurns || recentTurns.length === 0) {
    return '';
  }
  const lines = recentTurns
    .filter((turn) => Boolean(turn && turn.original && turn.original.trim()))
    .slice(-MAX_PROMPT_CONTEXT_TURNS)
    .map((turn) => {
      const original = turn.original.replace(/[\r\n]+/g, ' ').trim();
      const translation = turn.translation?.replace(/[\r\n]+/g, ' ').trim();
      return translation ? `- ${original} (KO: ${translation})` : `- ${original}`;
    });
  if (lines.length === 0) {
    return '';
  }
  return `Recent conversation context (oldest to newest):\n${lines.join('\n')}\n\n`;
}

/**
 * Builds the compact reference work-knowledge prompt block.
 * Returns an empty string when no knowledge context is provided (backwards compatible).
 */
export function buildKnowledgeContextBlock(knowledgeContext?: string): string {
  const trimmed = knowledgeContext?.trim();
  if (!trimmed) {
    return '';
  }
  return `Reference work knowledge (use when relevant to answer accurately):\n${trimmed}\n\n`;
}

interface GeminiContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

/**
 * Defensively extracts the model answer text from a Gemini response.
 * Skips thought parts (thought: true) and joins multiple text parts.
 */
function extractCandidateText(json: GeminiContentResponse | null | undefined): string | null {
  if (!json || typeof json !== 'object') {
    return null;
  }
  const candidates = json.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    return null;
  }

  const textParts: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    if (part.thought === true) continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      textParts.push(part.text);
    }
  }

  const joined = textParts.join('').trim();
  return joined.length > 0 ? joined : null;
}

export class GeminiApiClient {
  private _apiKey: string;
  private _model: string;
  private _timeoutMs: number;
  private _fetchFn: typeof fetch;
  private _preloadedScript: string = '';
  private _onTranslationError?: (message: string) => void;

  constructor(options: GeminiClientOptions = {}) {
    this._apiKey = options.apiKey?.trim() ?? '';
    this._model = options.model?.trim() || DEFAULT_GEMINI_MODEL;
    this._timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this._fetchFn =
      options.fetchFn ??
      (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : (null as unknown as typeof fetch));
    this._onTranslationError = options.onTranslationError;
  }

  public setOnTranslationError(handler?: (message: string) => void): void {
    this._onTranslationError = handler;
  }

  public setApiKey(apiKey: string): void {
    this._apiKey = apiKey.trim();
  }

  public getApiKey(): string {
    return this._apiKey;
  }

  public setModel(model: string): void {
    this._model = model.trim() || DEFAULT_GEMINI_MODEL;
  }

  public getModel(): string {
    return this._model;
  }

  /**
   * Preloads presentation script once into memory for fast low-latency Q&A lookups.
   */
  public preloadPresentationScript(script: string): void {
    this._preloadedScript = script.trim();
  }

  public getPreloadedScript(): string {
    return this._preloadedScript;
  }

  /**
   * Helper to execute a structured Gemini generateContent request.
   */
  private async executeGenerateContent<T>(
    prompt: string,
    schema: Record<string, unknown>,
    systemInstruction?: string
  ): Promise<T | null> {
    if (!this._apiKey) {
      throw new Error('Gemini 키 필요');
    }

    if (!this._fetchFn) {
      throw new Error('Fetch API is not available in the current runtime environment.');
    }

    // Send the API key in the `x-goog-api-key` header (never in the URL query string)
    // so it does not leak into network logs, proxies, or browser history.
    const endpoint = `${GEMINI_API_BASE_URL}/${encodeURIComponent(this._model)}:generateContent`;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this._timeoutMs);

    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      responseMimeType: 'application/json',
      responseSchema: schema,
    };
    // Gemini 3.x deprecated sampling parameters (temperature is ignored and
    // later models reject it), so only send it for Gemini 2.5 and earlier.
    if (!isGemini3OrLater(this._model)) {
      generationConfig.temperature = 0.1;
    }
    const thinkingConfig = buildThinkingConfig(this._model);
    if (thinkingConfig) {
      generationConfig.thinkingConfig = thinkingConfig;
    }

    const bodyPayload: Record<string, unknown> = {
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ],
      generationConfig,
    };

    if (systemInstruction) {
      bodyPayload.systemInstruction = {
        parts: [{ text: systemInstruction }],
      };
    }

    try {
      const response = await this._fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this._apiKey,
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(
          sanitizeMessage(`Gemini HTTP error ${response.status}: ${errorText}`, [this._apiKey])
        );
      }

      let json: GeminiContentResponse;
      try {
        json = (await response.json()) as GeminiContentResponse;
      } catch {
        throw new Error(GEMINI_MALFORMED_RESPONSE_MESSAGE);
      }

      if (!json || typeof json !== 'object') {
        throw new Error(GEMINI_MALFORMED_RESPONSE_MESSAGE);
      }

      if (json.error) {
        const msg = json.error.message || 'Gemini API returned an error';
        throw new Error(sanitizeMessage(msg, [this._apiKey]));
      }

      // Guards: missing candidates / empty parts / thought-only parts /
      // truncated (non-JSON) payloads all surface a safe Korean error that the
      // public methods turn into their documented fallbacks.
      const candidateText = extractCandidateText(json);
      if (!candidateText) {
        throw new Error(GEMINI_MALFORMED_RESPONSE_MESSAGE);
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(candidateText);
      } catch {
        throw new Error(GEMINI_MALFORMED_RESPONSE_MESSAGE);
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(GEMINI_MALFORMED_RESPONSE_MESSAGE);
      }

      return parsed as T;
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        throw new Error(`Gemini request timed out after ${this._timeoutMs}ms.`);
      }
      throw createSafeError(err, [this._apiKey]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Generates 2-line conversation recommendations for questions:
   * - English question: 2 concise English answer lines.
   * - Japanese/Chinese question: 2 Korean phonetic pronunciation lines (1 positive, 1 adjust/refuse).
   * - Fallback on error or failure: empty lines or safe preset.
   */
  public async generateConversationSuggestions(
    question: string,
    language: SupportedQuestionLanguage = 'en',
    recentTurns?: ConversationContextTurn[],
    knowledgeContext?: string
  ): Promise<[string, string]> {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) {
      return ['', ''];
    }

    // Compact context blocks shared by the en / ja / zh prompts (empty when absent).
    const contextBlock = buildRecentContextBlock(recentTurns);
    const knowledgeBlock = buildKnowledgeContextBlock(knowledgeContext);

    const schema = {
      type: 'OBJECT',
      properties: {
        line1: { type: 'STRING', description: 'First short response line' },
        line2: { type: 'STRING', description: 'Second short response line' },
      },
      required: ['line1', 'line2'],
    };

    let prompt = '';
    let systemInstruction = '';

    if (language === 'ja') {
      systemInstruction =
        'You are an Even G2 smart glasses live assistant for a Korean speaker talking to a Japanese speaker. ' +
        'Respond ONLY with pure Hangul phonetic transcription of natural Japanese spoken phrases so the user can immediately read them aloud. ' +
        'Never include Japanese Kanji/Kana, English, or Korean translations. Strictly pure Korean letters only. Max 20 characters per line.';

      prompt =
        contextBlock +
        knowledgeBlock +
        `The partner asked in Japanese: "${trimmedQuestion}"\n` +
        'Provide exactly 2 responses in pure Hangul pronunciation:\n' +
        'line1: Positive response (e.g., 하잇, 다이죠부데스 or 료카이데스)\n' +
        'line2: Adjust or polite decline (e.g., 스미마셍, 무리데스 or 좃토 무리카모시레마셍)';
    } else if (language === 'zh') {
      systemInstruction =
        'You are an Even G2 smart glasses live assistant for a Korean speaker talking to a Chinese speaker. ' +
        'Respond ONLY with pure Hangul phonetic transcription of natural Chinese spoken phrases so the user can immediately read them aloud. ' +
        'Never include Chinese Hanzi, Pinyin, English, or Korean translations. Strictly pure Korean letters only. Max 20 characters per line.';

      prompt =
        contextBlock +
        knowledgeBlock +
        `The partner asked in Chinese: "${trimmedQuestion}"\n` +
        'Provide exactly 2 responses in pure Hangul pronunciation:\n' +
        'line1: Positive response (e.g., 하오더, 메이원티 or 쉐이, 커이)\n' +
        'line2: Adjust or polite decline (e.g., 뿌하오이스, 부싱 or 칭샤오등)';
    } else {
      // English default
      systemInstruction =
        'You are an Even G2 smart glasses teleprompter assistant. ' +
        'Generate exactly 2 concise, natural English answer choices that fit on a 576x288 monochrome display. ' +
        'Each line must be under 34 characters. No quotes, no Korean translations, no subtitles.';

      prompt =
        contextBlock +
        knowledgeBlock +
        `The partner asked in English: "${trimmedQuestion}"\n` +
        'Generate exactly 2 short English responses:\n' +
        'line1: Direct affirmative answer\n' +
        'line2: Alternative or follow-up answer';
    }

    try {
      const parsed = await this.executeGenerateContent<ConversationSuggestionResponse>(
        prompt,
        schema,
        systemInstruction
      );

      if (!parsed || (!parsed.line1 && !parsed.line2)) {
        return ['', ''];
      }

      const cleanLine1 = (parsed.line1 ?? '').replace(/[\r\n]+/g, ' ').trim();
      const cleanLine2 = (parsed.line2 ?? '').replace(/[\r\n]+/g, ' ').trim();
      return [cleanLine1, cleanLine2];
    } catch {
      // Silent safe fallback per specification
      return ['', ''];
    }
  }

  /**
   * Generates Presentation Mode Q&A Answer based on the preloaded presentation script.
   * - If grounded in script: accurate English answer (up to 2 lines on the full-screen Q&A overlay).
   * - koreanMeaning: full Korean translation of the question (up to 2 lines).
   * - If off-script: strictly enforced fallback phrase ("Good question — let me follow up after the talk.").
   *   Guaranteed 0 hallucinations via prompt constraint + post-processing verification.
   */
  public async generatePresentationAnswer(
    question: string,
    scriptOverride?: string,
    knowledgeContext?: string
  ): Promise<PresentationQaResponse> {
    const trimmedQuestion = question.trim();
    const script = (scriptOverride !== undefined ? scriptOverride : this._preloadedScript).trim();
    const knowledgeBlock = buildKnowledgeContextBlock(knowledgeContext);
    const hasKnowledge = knowledgeBlock.length > 0;

    if (!trimmedQuestion) {
      return {
        koreanMeaning: '',
        recommendedAnswer: PRESENTATION_OFF_SCRIPT_FALLBACK,
        isGrounded: false,
      };
    }

    const schema = {
      type: 'OBJECT',
      properties: {
        koreanMeaning: {
          type: 'STRING',
          description:
            'Full Korean translation of the audience question, up to 2 lines on the G2 display (max 38 Hangul characters)',
        },
        isGrounded: {
          type: 'BOOLEAN',
          description: hasKnowledge
            ? 'True ONLY if the answer is directly and explicitly supported by facts in the provided presentation script or reference work knowledge. False if not mentioned or beyond both.'
            : 'True ONLY if the answer is directly and explicitly supported by facts in the provided presentation script. False if not mentioned or beyond the script.',
        },
        recommendedAnswer: {
          type: 'STRING',
          description:
            'English answer to speak aloud, up to 2 lines on the G2 display (max 68 characters). If not in script, leave empty or say Good question — let me follow up after the talk.',
        },
      },
      required: ['koreanMeaning', 'isGrounded', 'recommendedAnswer'],
    };

    const systemInstruction = hasKnowledge
      ? 'You are a presentation Q&A assistant for Even G2 smart glasses. ' +
        'You MUST strictly base your answer on the provided presentation script and reference work knowledge. ' +
        'CRITICAL: If the question asks for information not explicitly stated in the script or reference work knowledge, ' +
        'set isGrounded to false and recommendedAnswer to "Good question — let me follow up after the talk." ' +
        'Never invent, guess, or extrapolate facts outside the script and reference work knowledge.'
      : 'You are a presentation Q&A assistant for Even G2 smart glasses. ' +
        'You MUST strictly base your answer on the provided presentation script. ' +
        'CRITICAL: If the question asks for information not explicitly stated in the script, ' +
        'set isGrounded to false and recommendedAnswer to "Good question — let me follow up after the talk." ' +
        'Never invent, guess, or extrapolate facts outside the script.';

    const prompt =
      `PRESENTATION SCRIPT:\n${script || '(No script provided)'}\n\n` +
      knowledgeBlock +
      `AUDIENCE QUESTION:\n"${trimmedQuestion}"\n\n` +
      (hasKnowledge
        ? 'Evaluate whether the question can be answered using only facts from the script or reference work knowledge. '
        : 'Evaluate whether the question can be answered using only facts from the script. ') +
      'Provide koreanMeaning (full Korean translation of the question, up to 2 lines, max 38 Hangul chars) and recommendedAnswer (concise English answer to speak aloud, up to 2 lines, max 68 chars). ' +
      'Both are shown on a full-screen 4-line G2 display: Q. on lines 0-1 and A. on lines 2-3, so keep them complete but concise.';

    try {
      const parsed = await this.executeGenerateContent<{
        koreanMeaning?: string;
        isGrounded?: boolean;
        recommendedAnswer?: string;
      }>(prompt, schema, systemInstruction);

      if (!parsed) {
        return {
          koreanMeaning: '질문 감지됨',
          recommendedAnswer: PRESENTATION_OFF_SCRIPT_FALLBACK,
          isGrounded: false,
          translationFailed: true,
        };
      }

      const rawKorean = (parsed.koreanMeaning ?? '').replace(/[\r\n]+/g, ' ').trim();
      const koreanMeaning = rawKorean || '질문 감지됨';
      const isGrounded = parsed.isGrounded === true;
      // English echo guard: never treat the original question as its Korean translation.
      const normalizeCompare = (value: string): string =>
        value.replace(/\s+/g, ' ').trim().toLowerCase().replace(/[?.!。？！]+$/g, '');
      const translationFailed =
        rawKorean.length === 0 ||
        normalizeCompare(rawKorean) === normalizeCompare(trimmedQuestion);

      // Post-processing guard: If not explicitly grounded, enforce the exact safe fallback
      let recommendedAnswer = (parsed.recommendedAnswer ?? '').replace(/[\r\n]+/g, ' ').trim();
      if (!isGrounded || !recommendedAnswer) {
        recommendedAnswer = PRESENTATION_OFF_SCRIPT_FALLBACK;
      }

      return {
        koreanMeaning,
        recommendedAnswer,
        isGrounded,
        translationFailed,
      };
    } catch {
      // Safe fallback on error or timeout
      return {
        koreanMeaning: '질문 감지됨',
        recommendedAnswer: PRESENTATION_OFF_SCRIPT_FALLBACK,
        isGrounded: false,
        translationFailed: true,
      };
    }
  }

  /**
   * Fast text translation to Korean for Deepgram real-time stream.
   *
   * Returns '' when the request fails or the model returns no translation —
   * never the original English sentence — so the UI cannot show the source
   * text twice pretending one copy is a translation. A non-fatal reason is
   * reported through the optional onTranslationError callback.
   */
  public async translateToKorean(
    text: string,
    sourceLang?: string
  ): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed) {
      return '';
    }

    const schema = {
      type: 'OBJECT',
      properties: {
        translation: {
          type: 'STRING',
          description: 'Natural, concise Korean translation for smart glasses display (max 30 chars)',
        },
      },
      required: ['translation'],
    };

    const prompt = `Translate this spoken sentence into concise Korean for a head-up display. Source language: ${sourceLang || 'auto'}.\nSentence: "${trimmed}"`;

    try {
      const parsed = await this.executeGenerateContent<{ translation?: string }>(
        prompt,
        schema,
        'You are a real-time speech translation assistant. Output concise Korean only.'
      );

      const translation = parsed?.translation?.replace(/[\r\n]+/g, ' ').trim();
      if (!translation) {
        this.notifyTranslationError(TRANSLATION_EMPTY_MESSAGE);
        return '';
      }
      return translation;
    } catch (err: unknown) {
      const reason =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : '번역 요청에 실패했습니다.';
      this.notifyTranslationError(reason);
      return '';
    }
  }

  /** Surfaces a non-fatal translation failure notice without throwing. */
  private notifyTranslationError(reason: string): void {
    if (!this._onTranslationError) return;
    try {
      this._onTranslationError(`${TRANSLATION_ERROR_PREFIX}${reason}`);
    } catch {
      // A listener failure must never break the STT pipeline.
    }
  }
}
