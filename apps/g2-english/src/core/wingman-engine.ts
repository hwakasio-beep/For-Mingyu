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

const DEFAULT_CATEGORY_LABELS: Record<SmallTalkCategoryId, string> = {
  "monday-checkin": "월요일·안부",
  "lunch-coffee": "점심·커피",
  "weekend-hobby": "주말·취미",
  "compliments-reactions": "칭찬·리액션",
  "wrapping-up": "대화 마무리",
};

/**
 * Local-first Small-Talk Wingman engine.
 * 1) Matches heard utterances against keyword rules + 50-expression dataset (works offline, zero key).
 * 2) Optionally calls a user-supplied BYOK LLM endpoint when runtime config includes an apiKey;
 *    automatically falls back to local suggestions on failure or timeout.
 */
export class WingmanEngine implements SmallTalkHintProvider {
  private readonly expressions: readonly SmallTalkExpression[];

  constructor(expressions: readonly SmallTalkExpression[]) {
    this.expressions = expressions;
  }

  /** Fast synchronous local matching returning 1+ pairs (2 suggestions per screen). */
  public getLocalHintSets(partnerUtterance: string): WingmanHintSet[] {
    const normalized = partnerUtterance.toLowerCase();
    const sets: WingmanHintSet[] = [];

    const matchedRule = KEYWORD_RULES.find((rule) =>
      rule.keywords.some((kw) => normalized.includes(kw))
    );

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

    // Score the 50-expression dataset by keyword overlap + matched category preference.
    const queryTokens = normalized
      .replace(/[^a-z0-9가-힣\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = this.expressions.map((expr) => {
      const hay = `${expr.naturalExpression} ${expr.stiffExpression} ${expr.situation} ${expr.followUp}`.toLowerCase();
      let score = 0;
      if (matchedRule && expr.category === matchedRule.category) score += 3;
      for (const token of queryTokens) {
        if (hay.includes(token)) score += 2;
      }
      return { expr, score };
    });

    scored.sort((a, b) => b.score - a.score);

    const topItems = scored
      .slice(0, 4)
      .map<WingmanHintItem>(({ expr }) => ({
        expression: expr.naturalExpression,
        koreanNuance: expr.koreanNuance,
        category: expr.category,
        categoryLabelKo: expr.categoryLabelKo,
      }));

    if (topItems.length >= 2) {
      sets.push({
        category: topItems[0].category,
        categoryLabelKo: topItems[0].categoryLabelKo,
        items: [topItems[0], topItems[1]],
        source: "local",
      });
    }
    if (topItems.length >= 4) {
      sets.push({
        category: topItems[2].category,
        categoryLabelKo: topItems[2].categoryLabelKo,
        items: [topItems[2], topItems[3]],
        source: "local",
      });
    }

    if (sets.length === 0) {
      sets.push({
        category: "monday-checkin",
        categoryLabelKo: DEFAULT_CATEGORY_LABELS["monday-checkin"],
        items: [
          {
            expression: "Pretty steady so far. How about you?",
            koreanNuance: "꽤 무난해요. 그쪽은 어때요?",
            category: "monday-checkin",
            categoryLabelKo: "월요일·안부",
          },
          {
            expression: "Sounds good—tell me more!",
            koreanNuance: "좋네요, 조금 더 들려주세요!",
            category: "compliments-reactions",
            categoryLabelKo: "칭찬·리액션",
          },
        ],
        source: "local",
      });
    }

    return sets;
  }

  /**
   * Implements `SmallTalkHintProvider`.
   * Uses BYOK LLM only when `config.apiKey` and `config.endpointUrl` are supplied at runtime.
   * Always falls back cleanly to local matching.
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
    if (!config?.apiKey?.trim() || !config?.endpointUrl?.trim()) {
      return localSets;
    }

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      config.timeoutMs ?? 2500
    );

    try {
      const response = await fetch(config.endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: config.model,
          provider: config.provider,
          messages: [
            {
              role: "system",
              content:
                "Return JSON array of exactly 2 short, friendly workplace English replies with keys: expression, koreanNuance, category.",
            },
            { role: "user", content: partnerUtterance },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) return localSets;
      const raw = (await response.json()) as {
        suggestions?: WingmanHintItem[];
      };
      if (
        Array.isArray(raw.suggestions) &&
        raw.suggestions.length >= 2 &&
        raw.suggestions[0]?.expression &&
        raw.suggestions[1]?.expression
      ) {
        const first: WingmanHintItem = {
          expression: raw.suggestions[0].expression,
          koreanNuance: raw.suggestions[0].koreanNuance || "",
          category: raw.suggestions[0].category ?? localSets[0].category,
          categoryLabelKo:
            DEFAULT_CATEGORY_LABELS[raw.suggestions[0].category ?? localSets[0].category],
        };
        const second: WingmanHintItem = {
          expression: raw.suggestions[1].expression,
          koreanNuance: raw.suggestions[1].koreanNuance || "",
          category: raw.suggestions[1].category ?? first.category,
          categoryLabelKo:
            DEFAULT_CATEGORY_LABELS[raw.suggestions[1].category ?? first.category],
        };
        return [
          {
            category: first.category,
            categoryLabelKo: first.categoryLabelKo,
            items: [first, second],
            source: "byok",
          },
          ...localSets,
        ];
      }
      return localSets;
    } catch {
      return localSets;
    } finally {
      clearTimeout(timeout);
    }
  }
}
