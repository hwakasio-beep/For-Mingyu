export type SupportedQuestionLanguage = 'en' | 'ja' | 'zh' | 'ko' | 'unknown';

export interface QuestionDetectionResult {
  isQuestion: boolean;
  detectedLanguage: SupportedQuestionLanguage;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

const HIRAGANA_KATAKANA_REGEX = /[\u3040-\u309F\u30A0-\u30FF]/;
const HANGUL_REGEX = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const CJK_IDEOGRAPH_REGEX = /[\u4E00-\u9FFF]/;
const LATIN_REGEX = /[a-zA-Z]/;

/**
 * Detects the predominant language of the utterance among en, ja, zh, ko.
 */
export function detectLanguage(text: string): SupportedQuestionLanguage {
  const trimmed = text.trim();
  if (!trimmed) {
    return 'unknown';
  }

  // Japanese has Hiragana/Katakana (even if it also contains Kanji)
  if (HIRAGANA_KATAKANA_REGEX.test(trimmed)) {
    return 'ja';
  }

  // Korean has Hangul syllables or jamo
  if (HANGUL_REGEX.test(trimmed)) {
    return 'ko';
  }

  // Chinese has CJK ideographs without Japanese kana or Korean Hangul
  if (CJK_IDEOGRAPH_REGEX.test(trimmed)) {
    return 'zh';
  }

  // English / Latin
  if (LATIN_REGEX.test(trimmed)) {
    return 'en';
  }

  return 'unknown';
}

// English question indicators
const EN_WH_START_REGEX =
  /^(what|where|when|why|how|who|whom|whose|which)(\s|$)/i;

const EN_AUX_START_REGEX =
  /^(is|are|am|was|were|do|does|did|can|could|will|would|shall|should|may|might|must|have|has|had)(\s+(you|we|they|i|he|she|it|anyone|anybody|someone|somebody|everyone|everybody|the|this|that|these|those|there|all|any|our|your|my|their|his|her)\b)/i;

const EN_AUX_PLAIN_START_REGEX =
  /^(is|are|am|was|were|do|does|did|can|could|will|would|shall|should|may|might|must)\b/i;

const EN_TAG_QUESTION_REGEX =
  /(,\s*(right|is\s+it\s+not|isn't\s+it|aren't\s+you|don't\s+you|won't\s+you|can\s+you)\s*[.?]?$)/i;

// Japanese question particles and endings
const JA_QUESTION_END_REGEX =
  /(か|かい|ですか|ますか|でしょうか|のか|かしら|ないか|ませんか|っけ)[。？！?!]*$/;

const JA_QUESTION_WORDS_REGEX =
  /(何|なに|なん|誰|だれ|どこ|いつ|どうして|いかが|なぜ|なんで|どれ|どの)/;

// Chinese question markers and endings
const ZH_QUESTION_END_REGEX =
  /(吗|嗎|呢|吧|没有|有沒有|好不好|行不行|是不是|对不对|對不對|可以吗|可以嗎)[。？！?!]*$/;

const ZH_QUESTION_WORDS_REGEX =
  /(什么|甚麼|什麼|谁|誰|哪|哪里|哪裡|哪个|哪個|怎么|怎麼|怎样|怎樣|为什么|為什麼|几|幾|多少)/;

const ZH_A_NOT_A_REGEX =
  /(是不是|能不能|可不可以|好不好|行不行|有没有|有沒有|会不会|會不會|对不对|對不對)/;

// Korean question markers and endings
const KO_QUESTION_END_REGEX =
  /(까|까요|나요|니|냐|을까|ㄹ까|는지|은가요|는가요|는가|은가)[.?!]*$/;

const KO_QUESTION_WORDS_REGEX =
  /(뭐|무엇|어디|언제|왜|어떻게|누구|몇|얼마)/;

/**
 * Checks if a given utterance is a question using rule-based analysis:
 * 1. Punctuation checks (`?` or `？`).
 * 2. Language-specific interrogative syntax (WH-words, auxiliary verb inversion, sentence-final question particles).
 *
 * @param text The utterance text to evaluate.
 * @param hintLanguage Optional language hint (e.g. from STT client).
 */
export function isQuestion(
  text: string,
  hintLanguage?: string
): boolean {
  return detectQuestion(text, hintLanguage).isQuestion;
}

/**
 * Detailed question detector returning rationale and detected language.
 */
export function detectQuestion(
  text: string,
  hintLanguage?: string
): QuestionDetectionResult {
  const cleaned = text.trim();
  if (!cleaned) {
    return {
      isQuestion: false,
      detectedLanguage: 'unknown',
      confidence: 'high',
      reason: 'Empty text',
    };
  }

  const lang: SupportedQuestionLanguage =
    hintLanguage && hintLanguage !== 'multi' && hintLanguage !== 'unknown'
      ? (hintLanguage.toLowerCase().slice(0, 2) as SupportedQuestionLanguage)
      : detectLanguage(cleaned);

  // 1. Explicit question mark is a universal high-confidence indicator
  if (/[?？¿]/.test(cleaned)) {
    return {
      isQuestion: true,
      detectedLanguage: lang,
      confidence: 'high',
      reason: 'Punctuation question mark',
    };
  }

  // 2. Language-specific heuristics
  switch (lang) {
    case 'en': {
      if (EN_WH_START_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'en',
          confidence: 'high',
          reason: 'English WH question word',
        };
      }
      if (EN_AUX_START_REGEX.test(cleaned) || EN_AUX_PLAIN_START_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'en',
          confidence: 'high',
          reason: 'English auxiliary verb inversion',
        };
      }
      if (EN_TAG_QUESTION_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'en',
          confidence: 'medium',
          reason: 'English tag question pattern',
        };
      }
      break;
    }

    case 'ja': {
      if (JA_QUESTION_END_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'ja',
          confidence: 'high',
          reason: 'Japanese question particle ending',
        };
      }
      if (JA_QUESTION_WORDS_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'ja',
          confidence: 'medium',
          reason: 'Japanese interrogative word',
        };
      }
      break;
    }

    case 'zh': {
      if (ZH_QUESTION_END_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'zh',
          confidence: 'high',
          reason: 'Chinese question particle ending',
        };
      }
      if (ZH_QUESTION_WORDS_REGEX.test(cleaned) || ZH_A_NOT_A_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'zh',
          confidence: 'medium',
          reason: 'Chinese interrogative word or A-not-A construction',
        };
      }
      break;
    }

    case 'ko': {
      if (KO_QUESTION_END_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'ko',
          confidence: 'high',
          reason: 'Korean interrogative ending',
        };
      }
      if (KO_QUESTION_WORDS_REGEX.test(cleaned)) {
        return {
          isQuestion: true,
          detectedLanguage: 'ko',
          confidence: 'medium',
          reason: 'Korean interrogative word',
        };
      }
      break;
    }

    default:
      break;
  }

  return {
    isQuestion: false,
    detectedLanguage: lang,
    confidence: 'medium',
    reason: 'No question indicator matched (plain statement)',
  };
}
