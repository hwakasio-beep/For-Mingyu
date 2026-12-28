import type {
  SmallTalkCategoryId,
  SmallTalkExpression,
} from "../types/smalltalk.js";
import type {
  ByokHintConfig,
  SmallTalkHintProvider,
  SmallTalkHintSuggestion,
} from "../types/stt.js";

export interface WingmanHintItem {
  expression: string;
  koreanNuance: string;
  category: SmallTalkCategoryId;
  categoryLabelKo: string;
}

export interface WingmanHintSet {
  category: SmallTalkCategoryId;
  categoryLabelKo: string;
  items: [WingmanHintItem, WingmanHintItem];
  source: "local" | "byok";
}

interface KeywordRule {
  keywords: readonly string[];
  category: SmallTalkCategoryId;
  categoryLabelKo: string;
  priorityPairs: readonly [WingmanHintItem, WingmanHintItem][];
}

const KEYWORD_RULES: readonly KeywordRule[] = [
  {
    keywords: ["weekend", "saturday", "sunday", "holiday", "주말", "휴일"],
    category: "weekend-hobby",
    categoryLabelKo: "안부/주말",
    priorityPairs: [
      [
        {
          expression: "Pretty good, thanks! How about you?",
          koreanNuance: "좋았어요, 고마워요! 너는?",
          category: "weekend-hobby",
          categoryLabelKo: "안부/주말",
        },
        {
          expression: "It was nice and relaxing. Yours?",
          koreanNuance: "편안하게 보냈어요. 너는?",
          category: "weekend-hobby",
          categoryLabelKo: "안부/주말",
        },
      ],
      [
        {
          expression: "Kept it low-key—just rested up.",
          koreanNuance: "무리 없이 집에서 푹 쉬었어요.",
          category: "weekend-hobby",
          categoryLabelKo: "안부/주말",
        },
        {
          expression: "Get up to anything fun?",
          koreanNuance: "재밌는 거 했어요?",
          category: "weekend-hobby",
          categoryLabelKo: "안부/주말",
        },
      ],
    ],
  },
  {
    keywords: ["coffee", "cafe", "espresso", "tea", "latte", "커피", "카페"],
    category: "lunch-coffee",
    categoryLabelKo: "점심·커피",
    priorityPairs: [
      [
        {
          expression: "Count me in! Give me two minutes.",
          koreanNuance: "저도 갈래요! 2분만 주세요.",
          category: "lunch-coffee",
          categoryLabelKo: "점심·커피",
        },
        {
          expression: "Oh yes, I could really use a boost.",
          koreanNuance: "좋죠, 딱 카페인 필요했어요.",
          category: "lunch-coffee",
          categoryLabelKo: "점심·커피",
        },
      ],
    ],
  },
  {
    keywords: ["lunch", "eat", "food", "hungry", "restaurant", "점심", "식사"],
    category: "lunch-coffee",
    categoryLabelKo: "점심·커피",
    priorityPairs: [
      [
        {
          expression: "Nothing locked in yet. Any ideas?",
          koreanNuance: "아직 정한 거 없어요. 생각난 곳 있어요?",
          category: "lunch-coffee",
          categoryLabelKo: "점심·커피",
        },
        {
          expression: "I'm down for whatever sounds good.",
          koreanNuance: "맛있는 거면 뭐든 좋아요.",
          category: "lunch-coffee",
          categoryLabelKo: "점심·커피",
        },
      ],
    ],
  },
  {
    keywords: ["busy", "project", "deadline", "meeting", "work", "packed", "프로젝트", "바쁨", "회의"],
    category: "monday-checkin",
    categoryLabelKo: "월요일·안부",
    priorityPairs: [
      [
        {
          expression: "Yeah, it's been nonstop today!",
          koreanNuance: "네, 오늘 정신없이 바쁘네요!",
          category: "monday-checkin",
          categoryLabelKo: "월요일·안부",
        },
        {
          expression: "One step at a time—we'll get through.",
          koreanNuance: "하나씩 하다 보면 끝나겠죠.",
          category: "monday-checkin",
          categoryLabelKo: "월요일·안부",
        },
      ],
    ],
  },
  {
    keywords: ["weather", "cold", "chilly", "hot", "rain", "snow", "warm", "날씨", "추워"],
    category: "monday-checkin",
    categoryLabelKo: "월요일·안부",
    priorityPairs: [
      [
        {
          expression: "Right? Glad I grabbed an extra layer.",
          koreanNuance: "그러게요, 겉옷 챙겨 오길 잘했어요.",
          category: "monday-checkin",
          categoryLabelKo: "월요일·안부",
        },
        {
          expression: "Brisk one out there today, huh?",
          koreanNuance: "오늘 공기 꽤 쌀쌀하네요.",
          category: "monday-checkin",
          categoryLabelKo: "월요일·안부",
        },
      ],
    ],
  },
  {
    keywords: ["thanks", "thank", "appreciate", "presentation", "great", "good job", "고마", "감사", "발표"],
    category: "compliments-reactions",
    categoryLabelKo: "칭찬·리액션",
    priorityPairs: [
      [
        {
          expression: "Anytime—happy to help!",
          koreanNuance: "언제든요, 도움이 돼서 다행이에요!",
          category: "compliments-reactions",
          categoryLabelKo: "칭찬·리액션",
        },
        {
          expression: "Thanks! That means a lot.",
          koreanNuance: "고마워요, 그렇게 말해줘서 든든하네요.",
          category: "compliments-reactions",
          categoryLabelKo: "칭찬·리액션",
        },
      ],
    ],
  },
  {
    keywords: ["later", "bye", "call", "hop", "go now", "see you", "끝", "마무리", "이따"],
    category: "wrapping-up",
    categoryLabelKo: "대화 마무리",
    priorityPairs: [
      [
        {
          expression: "No worries—catch you later!",
          koreanNuance: "괜찮아요, 이따 다시 얘기해요!",
          category: "wrapping-up",
          categoryLabelKo: "대화 마무리",
        },
        {
          expression: "Always good catching up. Talk soon!",
          koreanNuance: "얘기 즐거웠어요, 곧 또 봐요!",
          category: "wrapping-up",
          categoryLabelKo: "대화 마무리",
        },
      ],
    ],
  },
];

const ALLOWED_CATEGORIES: readonly SmallTalkCategoryId[] = [
  "monday-checkin",
  "lunch-coffee",
  "weekend-hobby",
  "compliments-reactions",
  "wrapping-up",
];

const DEFAULT_CATEGORY_LABELS: Record<SmallTalkCategoryId, string> = {
  "monday-checkin": "월요일·안부",
  "lunch-coffee": "점심·커피",
  "weekend-hobby": "주말·취미",
  "compliments-reactions": "칭찬·리액션",
  "wrapping-up": "대화 마무리",
};

const CATEGORY_SCORE_BONUS = 3;
const TOKEN_SCORE = 2;
/** Minimum dataset score required before a category can produce a local hint set. */
export const MIN_LOCAL_SCORE = 3;
const MAX_BYOK_EXPRESSION_CHARS = 60;
const MAX_BYOK_NUANCE_CHARS = 50;

export const BYOK_TIMEOUT_BOUNDS = {
  minMs: 1000,
  maxMs: 15000,
  defaultMs: 2500,
} as const;

/**
 * Minimal negation guard: when the partner utterance declines/refuses
 * ("I don't want coffee", "no thanks", "not interested"), positive reply pairs
 * such as "Count me in!" must not be recommended. We skip the rule match and
 * fall through to dataset scoring / safe fallback instead.
 */
const NEGATION_PATTERN =
  /\b(?:don(?:'|’)?t|do not|doesn(?:'|’)?t|does not|didn(?:'|’)?t|did not)\s+(?:want|need|like|feel like)\b|\bnot\s+interested\b|\bno\s+(?:thanks|thank you)\b/i;

/** Common English words ignored during dataset token scoring. */
const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "am", "was", "were", "be", "been", "being",
  "to", "of", "and", "or", "in", "on", "at", "for", "with", "it", "its",
  "this", "that", "these", "those", "i", "me", "my", "you", "your", "we",
  "our", "they", "their", "he", "she", "him", "her", "do", "does", "did",
  "have", "has", "had", "will", "would", "can", "could", "should", "just",
  "so", "but", "if", "then", "than", "as", "by", "from", "about", "not",
  "no", "yeah", "oh", "ok", "okay", "really", "very", "too", "much", "any",
  "some", "what", "how", "when", "where", "who", "why", "up", "out", "get",
  "got", "go", "going", "gonna", "want", "wanna", "lets", "let", "im", "ive",
  "youre", "dont", "cant", "didnt", "doesnt", "isnt", "wasnt", "werent",
  "havent", "hasnt", "hadnt", "wouldnt", "couldnt", "shouldnt", "won",
  "t", "s", "d", "ll", "re", "ve", "m", "don", "doesn", "didn", "isn",
  "aren", "wasn", "weren",
]);

const FALLBACK_SET: WingmanHintSet = {
  category: "monday-checkin",
  categoryLabelKo: DEFAULT_CATEGORY_LABELS["monday-checkin"],
  items: [
    {
      expression: "Pretty steady so far. How about you?",
      koreanNuance: "꽤 무난해요. 그쪽은 어때요?",
      category: "monday-checkin",
      categoryLabelKo: DEFAULT_CATEGORY_LABELS["monday-checkin"],
    },
    {
      expression: "Not bad at all—how's your day going?",
      koreanNuance: "나쁘지 않아요, 오늘 하루는 어때요?",
      category: "monday-checkin",
      categoryLabelKo: DEFAULT_CATEGORY_LABELS["monday-checkin"],
    },
  ],
  source: "local",
};

const KEYWORD_REGEX_CACHE = new Map<string, RegExp>();

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches ASCII keywords/phrases on word boundaries (`\b...\b`) so `great`
 * never matches `eat`, `team` never matches `tea`, `photo` never matches `hot`,
 * and `recall` never matches `call`. Korean keywords are matched as
 * syllable-bounded substrings because Hangul is agglutinative.
 */
function keywordMatches(textLower: string, keyword: string): boolean {
  const kw = keyword.toLowerCase();
  if (/^[a-z0-9\s]+$/.test(kw)) {
    let regex = KEYWORD_REGEX_CACHE.get(kw);
    if (!regex) {
      regex = new RegExp(`\\b${escapeRegExp(kw)}\\b`, "i");
      KEYWORD_REGEX_CACHE.set(kw, regex);
    }
    return regex.test(textLower);
  }
  return textLower.includes(kw);
}

function findMatchedRule(textLower: string): KeywordRule | null {
  let bestRule: KeywordRule | null = null;
  let bestHits = 0;
  for (const rule of KEYWORD_RULES) {
    let hits = 0;
    for (const keyword of rule.keywords) {
      if (keywordMatches(textLower, keyword)) hits += 1;
    }
    if (hits > bestHits) {
      bestRule = rule;
      bestHits = hits;
    }
  }
  return bestRule;
}

function queryTokens(normalized: string): string[] {
  return normalized
    .replace(/[^a-z0-9가-힣\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

function isSmallTalkCategoryId(value: unknown): value is SmallTalkCategoryId {
  return (
    typeof value === "string" &&
    (ALLOWED_CATEGORIES as readonly string[]).includes(value)
  );
}

export function clampByokTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return BYOK_TIMEOUT_BOUNDS.defaultMs;
  }
  return Math.min(
    BYOK_TIMEOUT_BOUNDS.maxMs,
    Math.max(BYOK_TIMEOUT_BOUNDS.minMs, Math.round(timeoutMs))
  );
}

/**
 * Validates the BYOK endpoint: only `https:` URLs are allowed, and when
 * `allowedHosts` is supplied the hostname must match one of those entries
 * exactly (case-insensitive). Returns null for anything rejected.
 */
export function resolveAllowedByokEndpoint(
  endpointUrl: string | undefined,
  allowedHosts?: readonly string[]
): URL | null {
  const candidate = endpointUrl?.trim();
  if (!candidate) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (allowedHosts && allowedHosts.length > 0) {
    const hostname = url.hostname.toLowerCase();
    const allowed = allowedHosts.some(
      (entry) => entry.trim().toLowerCase() === hostname
    );
    if (!allowed) return null;
  }
  return url;
}

interface CandidateHint {
  expression?: unknown;
  koreanNuance?: unknown;
  category?: unknown;
}

function parseJsonLoose(content: string): unknown | null {
  const trimmed = content.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) candidates.push(fenced[1].trim());
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function collectHintArray(container: unknown): unknown[] | null {
  if (Array.isArray(container)) return container;
  if (container && typeof container === "object") {
    const record = container as Record<string, unknown>;
    if (Array.isArray(record.hints)) return record.hints;
    if (Array.isArray(record.suggestions)) return record.suggestions;
  }
  return null;
}

/**
 * Accepts both the direct format (`{ hints: [...] }` / legacy `{ suggestions: [...] }`)
 * and OpenAI-compatible chat completion responses where the JSON lives as a
 * string in `choices[0].message.content`.
 */
function extractHintCandidates(responseBody: unknown): unknown[] | null {
  const direct = collectHintArray(responseBody);
  if (direct) return direct;

  if (responseBody && typeof responseBody === "object") {
    const choices = (responseBody as { choices?: unknown }).choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const first = choices[0] as { message?: { content?: unknown } } | null;
      const content = first?.message?.content;
      if (typeof content === "string") {
        const parsed = parseJsonLoose(content);
        if (parsed !== null) return collectHintArray(parsed);
      }
    }
  }
  return null;
}

function parseValidatedByokPair(
  candidates: unknown[] | null
): [WingmanHintItem, WingmanHintItem] | null {
  if (!candidates || candidates.length < 2) return null;
  const parsed: WingmanHintItem[] = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") return null;
    const item = candidate as CandidateHint;
    if (typeof item.expression !== "string" || typeof item.koreanNuance !== "string") {
      return null;
    }
    if (!isSmallTalkCategoryId(item.category)) return null;
    const expression = item.expression.trim();
    const koreanNuance = item.koreanNuance.trim();
    if (!expression || expression.length > MAX_BYOK_EXPRESSION_CHARS) return null;
    if (koreanNuance.length > MAX_BYOK_NUANCE_CHARS) return null;
    parsed.push({
      expression,
      koreanNuance,
      category: item.category,
      categoryLabelKo: DEFAULT_CATEGORY_LABELS[item.category],
    });
    if (parsed.length === 2) break;
  }
  if (parsed.length < 2) return null;
  // Both hints on one screen must share the same category/label.
  if (parsed[0].category !== parsed[1].category) return null;
  return [parsed[0], parsed[1]];
}

/**
 * Local-first Small-Talk Wingman engine.
 * 1) Matches heard utterances against keyword rules + 50-expression dataset
 *    using word-boundary matching, a negation guard, and a minimum score
 *    threshold (unrelated utterances fall back to a safe neutral set).
 *    Works offline with zero keys.
 * 2) Optionally calls a user-supplied BYOK LLM endpoint (https: only) when runtime
 *    config includes an apiKey; validates the response schema and automatically
 *    falls back to local suggestions on any validation, network, or timeout error.
 *    Never logs API keys or raw transcripts.
 */
export class WingmanEngine implements SmallTalkHintProvider {
  private readonly expressions: readonly SmallTalkExpression[];

  constructor(expressions: readonly SmallTalkExpression[]) {
    this.expressions = expressions;
  }

  /** Fast synchronous local matching returning 1+ pairs (2 suggestions per screen). */
  public getLocalHintSets(partnerUtterance: string): WingmanHintSet[] {
    const normalized = partnerUtterance.toLowerCase();
    const negated = NEGATION_PATTERN.test(normalized);
    const matchedRule = negated ? null : findMatchedRule(normalized);
    const sets: WingmanHintSet[] = [];

    if (matchedRule) {
      for (const pair of matchedRule.priorityPairs) {
        sets.push({
          category: matchedRule.category,
          categoryLabelKo: matchedRule.categoryLabelKo,
          items: pair,
          source: "local",
        });
      }
    }

    // Score the 50-expression dataset by word-boundary token overlap plus a
    // matched-category preference, keeping only items above the threshold.
    const tokens = queryTokens(normalized);
    const scored = this.expressions
      .map((expr) => {
        const hay =
          `${expr.naturalExpression} ${expr.stiffExpression} ${expr.situation} ${expr.followUp}`.toLowerCase();
        let score = 0;
        if (matchedRule && expr.category === matchedRule.category) {
          score += CATEGORY_SCORE_BONUS;
        }
        for (const token of tokens) {
          if (keywordMatches(hay, token)) score += TOKEN_SCORE;
        }
        return { expr, score };
      })
      .filter((entry) => entry.score >= MIN_LOCAL_SCORE);

    // Group by category so both items of any hint pair always share the same
    // category id and label (never mix categories under one label).
    const groups = new Map<SmallTalkCategoryId, { expr: SmallTalkExpression; score: number }[]>();
    for (const entry of scored) {
      const bucket = groups.get(entry.expr.category);
      if (bucket) {
        bucket.push(entry);
      } else {
        groups.set(entry.expr.category, [entry]);
      }
    }

    let bestGroup: { expr: SmallTalkExpression; score: number }[] | null = null;
    let bestTop = 0;
    let bestSecond = 0;
    for (const bucket of groups.values()) {
      if (bucket.length < 2) continue;
      bucket.sort((a, b) => b.score - a.score);
      const top = bucket[0].score;
      const second = bucket[1].score;
      if (
        bestGroup === null ||
        top > bestTop ||
        (top === bestTop && second > bestSecond)
      ) {
        bestGroup = bucket;
        bestTop = top;
        bestSecond = second;
      }
    }

    if (bestGroup) {
      const [first, second] = bestGroup;
      sets.push({
        category: first.expr.category,
        categoryLabelKo: first.expr.categoryLabelKo,
        items: [
          {
            expression: first.expr.naturalExpression,
            koreanNuance: first.expr.koreanNuance,
            category: first.expr.category,
            categoryLabelKo: first.expr.categoryLabelKo,
          },
          {
            expression: second.expr.naturalExpression,
            koreanNuance: second.expr.koreanNuance,
            category: second.expr.category,
            categoryLabelKo: second.expr.categoryLabelKo,
          },
        ],
        source: "local",
      });
    }

    if (sets.length === 0) {
      sets.push({
        ...FALLBACK_SET,
        items: [{ ...FALLBACK_SET.items[0] }, { ...FALLBACK_SET.items[1] }],
      });
    }

    return sets;
  }

  /**
   * Implements `SmallTalkHintProvider`.
   * Uses BYOK LLM only when `config.apiKey` and an allowed https `config.endpointUrl`
   * are supplied at runtime. Always falls back cleanly to local matching.
   */
  public async suggestReplies(
    partnerUtterance: string,
    config?: ByokHintConfig
  ): Promise<SmallTalkHintSuggestion[]> {
    const sets = await this.getHintSets(partnerUtterance, config);
    return sets[0]?.items ?? [];
  }

  public async getHintSets(
    partnerUtterance: string,
    config?: ByokHintConfig
  ): Promise<WingmanHintSet[]> {
    const localSets = this.getLocalHintSets(partnerUtterance);
    const apiKey = config?.apiKey?.trim();
    const endpoint = resolveAllowedByokEndpoint(
      config?.endpointUrl,
      config?.allowedHosts
    );
    if (!config || !apiKey || !endpoint) {
      return localSets;
    }

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      clampByokTimeoutMs(config.timeoutMs)
    );

    try {
      const response = await fetch(endpoint.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          provider: config.provider,
          messages: [
            {
              role: "system",
              content:
                'You are a workplace small-talk assistant. Return ONLY JSON shaped as {"hints":[{"expression":"...","koreanNuance":"...","category":"..."}]} with exactly 2 short friendly English replies (each <= 60 characters) and a short Korean nuance (<= 50 characters). Both hints must use the same category from: monday-checkin, lunch-coffee, weekend-hobby, compliments-reactions, wrapping-up.',
            },
            { role: "user", content: partnerUtterance },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) return localSets;
      const raw: unknown = await response.json();
      const pair = parseValidatedByokPair(extractHintCandidates(raw));
      if (!pair) return localSets;
      const [first, second] = pair;
      const byokSet: WingmanHintSet = {
        category: first.category,
        categoryLabelKo: first.categoryLabelKo,
        items: [first, second],
        source: "byok",
      };
      return [byokSet, ...localSets];
    } catch {
      return localSets;
    } finally {
      clearTimeout(timeout);
    }
  }
}
