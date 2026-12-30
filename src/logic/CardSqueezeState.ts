import type { TableSnapshot } from '../core/types.js';

export type SqueezePhase = 'idle' | 'squeezing' | 'closing';
export type SqueezeEndReason = 'release' | 'open' | 'timeout' | 'abort';

export interface DecodedCard {
  readonly value: number;
  /** 0 = spade, 1 = heart, 2 = club, 3 = diamond */
  readonly suit: 0 | 1 | 2 | 3;
  readonly rank: string;
  readonly suitSymbol: '♠' | '♥' | '♣' | '♦';
  readonly colorClassic: string;
  readonly colorFour: string;
}

export const SQUEEZE_DURATION_MS = 5000;
export const SQUEEZE_REVEAL_THRESHOLD = 0.62;
export const SQUEEZE_EXIT_MS = 400;
export const SQUEEZE_HAND_REVEAL_MS = 60;
export const SQUEEZE_CONTROLS_START_MS = 140;

const SUIT_SYMBOLS = ['♠', '♥', '♣', '♦'] as const;
const CLASSIC_COLORS = ['#181B22', '#D92638', '#181B22', '#D92638'] as const;
const FOUR_COLORS = ['#181B22', '#D92638', '#1A8F4B', '#1D64D6'] as const;
const RANK_LABELS: Record<number, string> = {
  1: 'A',
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
};

export function decodeCardValue(value: number): DecodedCard | null {
  if (!Number.isInteger(value) || value <= 0) return null;
  const suitRaw = Math.floor(value / 15);
  const rankNum = value % 15;
  if (suitRaw < 0 || suitRaw > 3) return null;
  const rank = RANK_LABELS[rankNum];
  if (!rank) return null;
  const suit = suitRaw as 0 | 1 | 2 | 3;
  return {
    value,
    suit,
    rank,
    suitSymbol: SUIT_SYMBOLS[suit],
    colorClassic: CLASSIC_COLORS[suit],
    colorFour: FOUR_COLORS[suit],
  };
}

export interface SqueezeSyncResult {
  readonly phase: SqueezePhase;
  readonly started: boolean;
  readonly aborted: boolean;
  readonly cards: readonly number[];
  readonly context: string;
}

/**
 * Pure state machine for hole-card squeezing (搓手牌).
 *
 * Trigger rules:
 * - Only triggers for the local seated player when positive hole cards become visible
 *   for the first time in a hand (normal deal or delayed-look first turn).
 * - Reconnecting mid-hand (presentation === 'sync' when already acted or past preflop)
 *   does not force an unexpected squeeze.
 * - Hand end, fold, stand-up, or hand change aborts an active squeeze immediately.
 * - Clicking "打开手牌" after "盖住手牌" can explicitly reopen squeezing via `reopen()`.
 */
export class CardSqueezeState {
  phase: SqueezePhase = 'idle';
  cards: readonly number[] = [];
  progress = 0;
  tilt = 0;
  dragging = false;
  activePointerId: number | null = null;
  swallowPointerId: number | null = null;
  remainingMs = 0;

  private context = '';
  private seenVisibleCardsInContext = false;
  private hadPositiveCards = false;
  private startX = 0;
  private startY = 0;
  private dragSpan = 135;
  private dragProgress = 0;
  private dragTilt = 0;
  private horizontalAssist = 0.28;

  get canReleaseToOpen(): boolean {
    return this.phase === 'squeezing' && this.progress >= SQUEEZE_REVEAL_THRESHOLD;
  }

  get remainingSeconds(): number {
    return Math.max(0, Math.ceil(this.remainingMs / 1000));
  }

  sync(state: TableSnapshot, durationMs = SQUEEZE_DURATION_MS): SqueezeSyncResult {
    const player = state.mySeat
      ? state.players.find((p) => p.seat === state.mySeat)
      : undefined;
    const context = JSON.stringify([
      state.roomID,
      state.matchID,
      state.mySeat,
      player?.userRid ?? 0,
      state.handNum,
    ]);
    const positiveCards = player ? player.cards.filter((c) => c > 0) : [];
    const hasPositive =
      !!player &&
      player.cards.length >= 2 &&
      positiveCards.length === player.cards.length;
    const activeHand = !!state.mySeat && !!player && !player.folded && !state.handEnded;

    const changedContext = context !== this.context;
    const interrupted = changedContext && this.phase !== 'idle';
    if (changedContext) {
      this.context = context;
      this.seenVisibleCardsInContext = false;
      this.hadPositiveCards = false;
      if (interrupted) this.abortInternal();
    }

    if (!activeHand || !hasPositive) {
      this.hadPositiveCards = false;
      const aborted = this.phase !== 'idle';
      if (aborted) this.abortInternal();
      return {
        phase: this.phase,
        started: false,
        aborted: aborted || interrupted,
        cards: this.cards,
        context: this.context,
      };
    }

    const transitionedFromHidden = !this.hadPositiveCards;
    this.hadPositiveCards = true;

    if (this.phase === 'squeezing') {
      this.cards = [...player.cards];
      return {
        phase: this.phase,
        started: false,
        aborted: false,
        cards: this.cards,
        context: this.context,
      };
    }

    if (this.seenVisibleCardsInContext) {
      return {
        phase: this.phase,
        started: false,
        aborted: false,
        cards: this.cards,
        context: this.context,
      };
    }

    this.seenVisibleCardsInContext = true;

    const isMidHandReconnect =
      state.presentation === 'sync' &&
      (state.community.length > 0 || !!player.roundActioned);

    if (isMidHandReconnect || !transitionedFromHidden) {
      return {
        phase: this.phase,
        started: false,
        aborted: interrupted,
        cards: this.cards,
        context: this.context,
      };
    }

    this.beginSqueeze(player.cards, durationMs);
    return {
      phase: this.phase,
      started: true,
      aborted: false,
      cards: this.cards,
      context: this.context,
    };
  }

  /** Re-enter squeezing when the player taps "打开手牌" after covering cards. */
  reopen(state: TableSnapshot | null, durationMs = SQUEEZE_DURATION_MS): boolean {
    if (!state || !state.mySeat || state.handEnded) return false;
    const player = state.players.find((p) => p.seat === state.mySeat);
    if (!player || player.folded || player.cards.length < 2 || !player.cards.every((c) => c > 0)) {
      return false;
    }
    this.beginSqueeze(player.cards, durationMs);
    return true;
  }

  pointerDown(pointerId: number, x: number, y: number, dragSpan: number, horizontalAssist = 0.28): boolean {
    if (this.phase !== 'squeezing' || this.activePointerId !== null) return false;
    this.activePointerId = pointerId;
    this.dragging = true;
    this.startX = x;
    this.startY = y;
    this.dragSpan = Math.max(1, dragSpan);
    this.dragProgress = this.progress;
    this.dragTilt = this.tilt;
    this.horizontalAssist = horizontalAssist;
    return true;
  }

  pointerMove(pointerId: number, x: number, y: number): boolean {
    if (this.phase !== 'squeezing' || this.activePointerId !== pointerId) return false;
    const dy = this.startY - y;
    const dx = x - this.startX;
    // Allow upward or slightly diagonal up-right/up-left peel gesture.
    const effective = dy + Math.max(0, dx * this.horizontalAssist);
    this.progress = Math.max(0, Math.min(1, this.dragProgress + effective / this.dragSpan));
    this.tilt = this.horizontalAssist === 0
      ? 0
      : Math.max(-1, Math.min(1, this.dragTilt + dx / (this.dragSpan * 1.15)));
    return true;
  }

  pointerUp(pointerId: number): 'complete' | 'fallback' | 'swallowed' | 'ignore' {
    if (this.swallowPointerId === pointerId) {
      this.swallowPointerId = null;
      return 'swallowed';
    }
    if (this.activePointerId !== pointerId) return 'ignore';
    this.activePointerId = null;
    this.dragging = false;
    if (this.phase !== 'squeezing') return 'ignore';
    if (this.progress >= SQUEEZE_REVEAL_THRESHOLD) {
      this.finish('release');
      return 'complete';
    }
    return 'fallback';
  }

  pointerCancel(pointerId: number): boolean {
    if (this.swallowPointerId === pointerId) {
      this.swallowPointerId = null;
      return true;
    }
    if (this.activePointerId !== pointerId) return false;
    this.activePointerId = null;
    this.dragging = false;
    return true;
  }

  tick(deltaMs: number): boolean {
    if (this.phase !== 'squeezing') return false;
    this.remainingMs = Math.max(0, this.remainingMs - Math.max(0, deltaMs));
    if (this.remainingMs <= 0) {
      this.finish('timeout');
      return true;
    }
    return false;
  }

  finish(reason: SqueezeEndReason): boolean {
    if (this.phase !== 'squeezing') return false;
    if (reason === 'timeout' && this.activePointerId !== null) {
      // Prevent lifting a still-held finger from tapping an underlying bet button.
      this.swallowPointerId = this.activePointerId;
    }
    this.activePointerId = null;
    this.dragging = false;
    this.remainingMs = 0;
    this.phase = reason === 'abort' ? 'idle' : 'closing';
    if (reason === 'abort') {
      this.progress = 0;
      this.tilt = 0;
      this.cards = [];
    }
    return true;
  }

  markClosed(): void {
    if (this.phase !== 'closing') return;
    this.phase = 'idle';
    this.progress = 0;
    this.tilt = 0;
    this.cards = [];
  }

  reset(): void {
    this.abortInternal();
    this.context = '';
    this.seenVisibleCardsInContext = false;
    this.hadPositiveCards = false;
    this.swallowPointerId = null;
  }

  private beginSqueeze(cards: readonly number[], durationMs: number): void {
    this.phase = 'squeezing';
    this.cards = [...cards];
    this.progress = 0;
    this.tilt = 0;
    this.dragging = false;
    this.activePointerId = null;
    this.remainingMs = durationMs;
  }

  private abortInternal(): void {
    if (this.activePointerId !== null) {
      this.swallowPointerId = this.activePointerId;
    }
    this.phase = 'idle';
    this.cards = [];
    this.progress = 0;
    this.tilt = 0;
    this.dragging = false;
    this.activePointerId = null;
    this.remainingMs = 0;
  }
}
