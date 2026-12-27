import type {
  CardDisplayMode,
  FlashcardState,
  SmallTalkCategoryId,
  SmallTalkExpression,
} from "../types/smalltalk.js";

export type StateListener = (
  state: Readonly<FlashcardState>,
  currentCard: SmallTalkExpression | null,
  filteredCount: number
) => void;

/**
 * Pure state machine for Even G2 flashcard interactions.
 * - Single tap: advance to the next card
 * - Double tap: close / dismiss (or reopen when tapped from standby)
 *
 * Gesture timing lives in the view: a single tap is debounced (~280ms) so a
 * double tap cancels it and only toggles the display instead of advancing first.
 */
export class FlashcardController {
  private readonly expressions: readonly SmallTalkExpression[];
  private state: FlashcardState;
  private readonly listeners = new Set<StateListener>();

  constructor(expressions: readonly SmallTalkExpression[]) {
    this.expressions = expressions;
    this.state = {
      categoryFilter: "all",
      currentIndex: 0,
      isClosed: false,
      showNuance: true,
      displayMode: "natural",
    };
  }

  public getFilteredExpressions(): SmallTalkExpression[] {
    if (this.state.categoryFilter === "all") {
      return [...this.expressions];
    }
    return this.expressions.filter(
      (item) => item.category === this.state.categoryFilter
    );
  }

  public getCurrentCard(): SmallTalkExpression | null {
    const list = this.getFilteredExpressions();
    if (list.length === 0) return null;
    const safeIndex = Math.max(0, Math.min(this.state.currentIndex, list.length - 1));
    return list[safeIndex];
  }

  public getState(): Readonly<FlashcardState> {
    return { ...this.state };
  }

  /** Even G2 single-tap gesture: move to next card (or wake if closed). */
  public handleSingleTap(): void {
    if (this.state.isClosed) {
      this.state.isClosed = false;
      this.emit();
      return;
    }
    this.nextCard();
  }

  /** Even G2 double-tap gesture: close/dismiss display or reopen. */
  public handleDoubleTap(): void {
    this.state.isClosed = !this.state.isClosed;
    this.emit();
  }

  public nextCard(): void {
    const list = this.getFilteredExpressions();
    if (list.length === 0) return;
    this.state.currentIndex = (this.state.currentIndex + 1) % list.length;
    this.state.isClosed = false;
    this.emit();
  }

  public prevCard(): void {
    const list = this.getFilteredExpressions();
    if (list.length === 0) return;
    this.state.currentIndex =
      (this.state.currentIndex - 1 + list.length) % list.length;
    this.state.isClosed = false;
    this.emit();
  }

  public setCategory(category: SmallTalkCategoryId | "all"): void {
    this.state.categoryFilter = category;
    this.state.currentIndex = 0;
    this.state.isClosed = false;
    this.emit();
  }

  public toggleNuance(): void {
    this.state.showNuance = !this.state.showNuance;
    this.emit();
  }

  public setDisplayMode(mode: CardDisplayMode): void {
    this.state.displayMode = mode;
    this.emit();
  }

  public toggleDisplayMode(): void {
    this.state.displayMode =
      this.state.displayMode === "natural" ? "compare" : "natural";
    this.emit();
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(
      this.getState(),
      this.getCurrentCard(),
      this.getFilteredExpressions().length
    );
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const filtered = this.getFilteredExpressions();
    const card = this.getCurrentCard();
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot, card, filtered.length);
    }
  }
}
