export type SmallTalkCategoryId =
  | "monday-checkin"
  | "lunch-coffee"
  | "weekend-hobby"
  | "compliments-reactions"
  | "wrapping-up";

export interface CategoryMeta {
  id: SmallTalkCategoryId;
  labelKo: string;
  labelEn: string;
  description: string;
}

export interface SmallTalkExpression {
  id: string;
  category: SmallTalkCategoryId;
  categoryLabelKo: string;
  /** Textbook / stiff phrasing intermediate learners commonly say */
  stiffExpression: string;
  /** Natural, friendly workplace phrasing */
  naturalExpression: string;
  /** Short Korean nuance note optimized for 576x288 G2 display */
  koreanNuance: string;
  /** Brief usage context */
  situation: string;
  /** Quick follow-up reply to keep the conversation flowing */
  followUp: string;
  /** CEFR-like level tag (focused on intermediate users) */
  level: "B1" | "B2";
}

export interface SmallTalkDataset {
  schemaVersion: string;
  title: string;
  updatedAt: string;
  categories: CategoryMeta[];
  expressions: SmallTalkExpression[];
}

export type CardDisplayMode = "natural" | "compare";

export interface FlashcardState {
  categoryFilter: SmallTalkCategoryId | "all";
  currentIndex: number;
  isClosed: boolean;
  showNuance: boolean;
  displayMode: CardDisplayMode;
}
