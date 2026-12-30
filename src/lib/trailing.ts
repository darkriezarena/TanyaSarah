/**
 * Trailing & exit alert SOP (manual MT4/MT5).
 *
 * The PWA is an "alert assistant": it suggests, the trader decides. Every stage
 * offers explicit choices (A/B/C/D), every suggestion shows an exact price and a
 * short reason, and every decision is written to the Journal.
 *
 *   Stage 0  after entry (record entry, SL, TP1, TP2, lot)
 *   Stage 1  1R reached            A keep SL · B partial exit · C protected BE · D close all
 *   Stage 2  1.2R reached          A protected BE · B keep · C BE + 10 pip
 *   Stage 3  1.5R + new swing      A structure SL · B keep · C tighter 0.1×ATR · D looser 0.5×ATR
 *   Stage 4  invalidation          A exit early · B keep SL · C reduce 50%
 *   Stage 5  time stop 24 hours    A close trade · B keep trade · C reduce 50%
 *
 * Pure functions only (no DOM, no timers) so they can be unit-tested in Node.
 */
import { atr, ema, findPivots, PIP_SIZE, sma } from './indicators';
import type {
  ActiveTrade,
  Bias,
  Candle,
  Direction,
  JournalEntry,
  PartialExit,
  Quote,
  Settings,
  Signal,
  SetupKind,
  SwingPoint,
  TradingMode,
  TrailingConfig,
  TradeStage
} from './types';

export const STAGE_LABELS: Record<TradeStage, string> = {
  0: 'Selepas Entry',
  1: '1R dicapai',
  2: 'Protected BE',
  3: 'Structure Trail',
  4: 'Invalidation',
  5: 'Time stop 24 jam'
};

/** Live time stop: 24 hours after the entry time (same rule as the backtest). */
export const TIME_STOP_MS = 24 * 3600_000;

export function trailingConfigFromSettings(s: Settings): TrailingConfig {
  return {
    r1: s.trailR1,
    r2: s.trailR2,
    r3: s.trailR3,
    protectedBePips: s.protectedBePips,
    protectedBeAtrMult: 0.05,
    structureTrailAtr: s.structureTrailAtr,
    partialExitPct: s.partialExitPct,
    swingTf: s.swingTf,
    spreadLimitPips: s.spreadLimitPips,
    brokerSpreadPips: s.brokerSpreadPips,
    spreadWideMinutes: s.spreadWideMinutes
  };
}

function signOf(direction: Direction): number {
  return direction === 'buy' ? 1 : -1;
}

function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

function baseTrade(partial: {
  id: string;
  createdAt: number;
  mode: TradingMode;
  direction: Direction;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  lot: number;
  pipValue: number;
  setupKind: SetupKind;
  h4BiasAtEntry?: Bias;
  breakoutLevel?: number;
  breakoutBuffer?: number;
  sourceSignalId?: string;
}): ActiveTrade {
  const riskPips = Math.abs(partial.entry - partial.sl) / PIP_SIZE;
  return {
    id: partial.id,
    createdAt: partial.createdAt,
    mode: partial.mode,
    sourceSignalId: partial.sourceSignalId,
    direction: partial.direction,
    entry: round5(partial.entry),
    initialSl: round5(partial.sl),
    sl: round5(partial.sl),
    tp1: round5(partial.tp1),
    tp2: round5(partial.tp2),
    lot: partial.lot,
    pipValue: partial.pipValue,
    riskPips,
    setupKind: partial.setupKind,
    breakoutLevel: partial.breakoutLevel,
    breakoutBuffer: partial.breakoutBuffer,
    h4BiasAtEntry: partial.h4BiasAtEntry,
    status: 'open',
    reached: { s1: false, s2: false, s3: false, s4: false, s5: false },
    decisions: {},
    partials: [],
    slHistory: [{ at: partial.createdAt, sl: round5(partial.sl), reason: 'SL asal' }],
    swings: [],
    spreadWideSince: null,
    log: []
  };
}

/** Stage 0: user pressed "I Entered" on a valid signal. */
export function createTradeFromSignal(signal: Signal, settings: Settings, now = Date.now()): ActiveTrade {
  return baseTrade({
    id: `t-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    mode: signal.mode,
    sourceSignalId: signal.id,
    direction: signal.direction,
    entry: signal.entry,
    sl: signal.SL,
    tp1: signal.TP1,
    // Single TP: the trailing SOP target is the same single TP price.
    tp2: signal.TP1,
    lot: signal.lot,
    pipValue: settings.pipValuePerLot,
    setupKind: signal.setup_kind,
    breakoutLevel: signal.breakout_level,
    h4BiasAtEntry: signal.bias_H4
  });
}

export interface ManualTradeInput {
  direction: Direction;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  lot: number;
  mode: TradingMode;
  setupKind: SetupKind;
  breakoutLevel?: number;
  pipValue: number;
  now?: number;
}

/** Manual trade created from a signal entered on MT4/MT5 by hand. */
export function createManualTrade(input: ManualTradeInput): ActiveTrade {
  const now = input.now ?? Date.now();
  return baseTrade({
    id: `t-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    mode: input.mode,
    direction: input.direction,
    entry: input.entry,
    sl: input.sl,
    tp1: input.tp1,
    tp2: input.tp2,
    lot: input.lot,
    pipValue: input.pipValue,
    setupKind: input.setupKind,
    breakoutLevel: input.breakoutLevel,
    h4BiasAtEntry: input.direction === 'buy' ? 'bullish' : 'bearish'
  });
}

/* ------------------------------ Price helpers ------------------------------ */

/** Price move in pips, positive in the trade direction. */
export function priceMovePips(trade: ActiveTrade, price: number): number {
  return ((price - trade.entry) * signOf(trade.direction)) / PIP_SIZE;
}

export function priceToR(trade: ActiveTrade, price: number): number {
  return trade.riskPips > 0 ? priceMovePips(trade, price) / trade.riskPips : 0;
}

/** Price at which the trade reaches r × R. */
export function rPrice(trade: ActiveTrade, r: number): number {
  return trade.entry + signOf(trade.direction) * r * trade.riskPips * PIP_SIZE;
}

/** Realised PnL from partial exits (USD, before costs). */
export function realizedFromPartials(trade: ActiveTrade): number {
  return trade.partials.reduce((sum, p) => sum + (trade.lot * p.pct) / 100 * priceMovePips(trade, p.price) * trade.pipValue, 0);
}

export function closedPct(trade: ActiveTrade): number {
  return trade.partials.reduce((sum, p) => sum + p.pct, 0);
}

/** Estimated PnL (USD) if the remaining position were closed at `price`. */
export function tradePnl(trade: ActiveTrade, price: number): number {
  if (trade.status === 'closed') return trade.realizedPnl ?? realizedFromPartials(trade);
  const remainingPct = Math.max(0, 100 - closedPct(trade));
  const open = (trade.lot * remainingPct) / 100 * priceMovePips(trade, price) * trade.pipValue;
  return realizedFromPartials(trade) + open;
}

/** Protected BE = entry + max(buffer pips, 0.05 × ATR H1) — never exact entry. */
export function protectedBePrice(trade: ActiveTrade, atrH1: number | null, cfg: TrailingConfig): number {
  const buffer = Math.max(cfg.protectedBePips * PIP_SIZE, cfg.protectedBeAtrMult * (atrH1 ?? 0));
  return round5(trade.entry + signOf(trade.direction) * buffer);
}

export function bePlusPipsPrice(trade: ActiveTrade, pips: number): number {
  return round5(trade.entry + signOf(trade.direction) * pips * PIP_SIZE);
}

/** Structure trailing SL: BUY swing low − m×ATR, SELL swing high + m×ATR (M15 ATR). */
export function structureSlPrice(trade: ActiveTrade, swing: SwingPoint, atrM15: number, mult: number): number {
  return round5(swing.price - signOf(trade.direction) * mult * atrM15);
}

/** Only allow SL moves that reduce risk (BUY: higher, SELL: lower). */
function saferSl(trade: ActiveTrade, candidate: number): number {
  if (trade.direction === 'buy') return round5(Math.max(trade.sl, candidate));
  return round5(Math.min(trade.sl, candidate));
}

/* ------------------------------ Market context ------------------------------ */

export interface TrailingMarket {
  /** Current executable price (bid for closing a buy, ask for closing a sell; mid is fine for alerts). */
  price: number;
  now: number;
  quote: Quote | null;
  m5: Candle[];
  m15: Candle[];
  h1: Candle[];
  /** Candles for the configured swing timeframe (default M15). */
  swingCandles?: Candle[];
  config: TrailingConfig;
}

export interface PendingOption {
  id: string;
  label: string;
  hint?: string;
}

export interface PendingStage {
  stage: TradeStage;
  title: string;
  message: string;
  /** Stage 1 & 4 are loud; Stage 2 & 3 are soft. */
  loud: boolean;
  options: PendingOption[];
  note?: string;
  alertKey: string;
  meta?: { newSl?: number; ifKeepSl?: number; swing?: SwingPoint; bePrice?: number; reasons?: string[] };
}

export interface InvalidationReason {
  code: string;
  text: string;
}

export interface TradeEvaluation {
  pending: PendingStage[];
  invalidation: InvalidationReason[];
  invalidationKey: string;
  priceR: number;
  reached: ActiveTrade['reached'];
  /** Latest confirmed swing in the trade direction after entry (Stage 3). */
  latestSwing: SwingPoint | null;
  /** Progress to the next R target. */
  nextTarget: { stage: 1 | 2 | 3; price: number; pips: number } | null;
  atrM15: number | null;
  atrH1: number | null;
  /** True when Stage 3 was reached again less than 5 minutes after the previous swing decision. */
  stage3Noisy: boolean;
}

function last<T>(arr: T[]): T | null {
  return arr.length > 0 ? arr[arr.length - 1] : null;
}

function computeSwing(trade: ActiveTrade, market: TrailingMarket): SwingPoint | null {
  const candles = market.swingCandles ?? market.m15;
  if (candles.length < 6) return null;
  const pivots = findPivots(candles, 2, 2);
  const list = trade.direction === 'buy' ? pivots.lows : pivots.highs;
  // findPivots only returns pivots that are already confirmed (right bars present),
  // so there is no lookahead here.
  const piv = last(list);
  if (!piv) return null;
  const at = piv.time * 1000;
  if (at <= trade.createdAt) return null;
  return { at, price: piv.price, kind: trade.direction === 'buy' ? 'low' : 'high' };
}

/** All confirmed swings after entry, oldest first (kept in the trade history). */
export function swingsSinceEntry(trade: ActiveTrade, market: TrailingMarket): SwingPoint[] {
  const candles = market.swingCandles ?? market.m15;
  if (candles.length < 6) return [];
  const pivots = findPivots(candles, 2, 2);
  const list = trade.direction === 'buy' ? pivots.lows : pivots.highs;
  return list
    .filter((p) => p.time * 1000 > trade.createdAt)
    .map((p) => ({ at: p.time * 1000, price: p.price, kind: trade.direction === 'buy' ? ('low' as const) : ('high' as const) }));
}

export function invalidationReasons(trade: ActiveTrade, market: TrailingMarket): InvalidationReason[] {
  const out: InvalidationReason[] = [];
  const { config, now } = market;

  // 1) Breakout setup: M5 close back inside the breakout zone.
  if (trade.setupKind === 'breakout' && trade.breakoutLevel !== undefined) {
    const c = last(market.m5);
    if (c) {
      const backInside = trade.direction === 'buy' ? c.close < trade.breakoutLevel : c.close > trade.breakoutLevel;
      if (backInside) {
        out.push({
          code: 'BREAKOUT_CLOSE_INSIDE',
          text: `M5 close ${c.close.toFixed(2)} kembali ke dalam zon breakout (level ${trade.breakoutLevel.toFixed(2)})`
        });
      }
    }
  }

  // 2) BBMA setup: M15 close beyond MA50 against the trade.
  if (trade.setupKind === 'bbma') {
    const closes = market.m15.map((c) => c.close);
    const ma50 = sma(closes, 50);
    const c = last(market.m15);
    const ma = ma50.length ? ma50[ma50.length - 1] : null;
    if (c && ma !== null) {
      const broken = trade.direction === 'buy' ? c.close < ma : c.close > ma;
      if (broken) {
        out.push({
          code: 'M15_CLOSE_MA50',
          text: `M15 close ${c.close.toFixed(2)} ${trade.direction === 'buy' ? 'di bawah' : 'di atas'} MA50 ${ma.toFixed(2)} (setup BBMA ${trade.direction === 'buy' ? 'BUY' : 'SELL'})`
        });
      }
    }
  }

  // 3) H1 close contradicts the original H4 bias (close vs EMA50).
  if (trade.h4BiasAtEntry === 'bullish' || trade.h4BiasAtEntry === 'bearish') {
    const closes = market.h1.map((c) => c.close);
    const e50 = ema(closes, 50);
    const c = last(market.h1);
    const e = e50.length ? e50[e50.length - 1] : null;
    if (c && e !== null) {
      const conflict = trade.h4BiasAtEntry === 'bullish' ? c.close < e : c.close > e;
      if (conflict) {
        out.push({
          code: 'H1_CONFLICT',
          text: `H1 close ${c.close.toFixed(2)} bertentangan bias H4 asal (${trade.h4BiasAtEntry}, EMA50 H1 ${e.toFixed(2)})`
        });
      }
    }
  }

  // 4) Broker spread (JustMarkets, manual) above the limit for longer than the configured window.
  if (config.brokerSpreadPips > config.spreadLimitPips) {
    const since = trade.spreadWideSince;
    if (since !== null && now - since >= config.spreadWideMinutes * 60_000) {
      out.push({
        code: 'SPREAD_WIDE',
        text: `Broker spread ${config.brokerSpreadPips.toFixed(2)} pip > ${config.spreadLimitPips} pip selama > ${config.spreadWideMinutes} minit`
      });
    }
  }

  return out;
}

/**
 * Evaluate an open trade: which stage prompts are pending, invalidation reasons,
 * progress to the next R target, and the Stage 3 swing. Pure function.
 */
export function evaluateTrade(trade: ActiveTrade, market: TrailingMarket): TradeEvaluation {
  const { config, now, price } = market;
  const priceR = priceToR(trade, price);
  const reached: ActiveTrade['reached'] = {
    s1: trade.reached.s1 || priceR >= config.r1,
    s2: trade.reached.s2 || priceR >= config.r2,
    s3: trade.reached.s3 || priceR >= config.r3,
    s4: trade.reached.s4,
    s5: trade.reached.s5 || now - trade.createdAt >= TIME_STOP_MS
  };

  const atrM15Arr = atr(market.m15, 14);
  const atrM15 = atrM15Arr.length ? atrM15Arr[atrM15Arr.length - 1] : null;
  const atrH1Arr = atr(market.h1, 14);
  const atrH1 = atrH1Arr.length ? atrH1Arr[atrH1Arr.length - 1] : null;

  const pending: PendingStage[] = [];
  if (trade.status !== 'closed') {
    const latestSwing = computeSwing(trade, market);
    const invalidation = invalidationReasons(trade, market);
    const invalidationKey = invalidation.map((r) => r.code).sort().join('+');
    reached.s4 = reached.s4 || invalidation.length > 0;

    // Stage 1 — 1R reached
    if (reached.s1 && trade.decisions.s1 === undefined) {
      const be = protectedBePrice(trade, atrH1, config);
      const partialPct = config.partialExitPct;
      pending.push({
        stage: 1,
        title: `${STAGE_LABELS[1]} — pilih tindakan`,
        message: `${trade.direction.toUpperCase()} ${trade.entry.toFixed(2)} telah bergerak ${(config.r1 * trade.riskPips).toFixed(0)} pip (${config.r1}R). Pilih tindakan:`,
        loud: true,
        options: [
          { id: 'A', label: 'Biarkan SL asal', hint: `SL kekal ${trade.sl.toFixed(2)}` },
          { id: 'B', label: `Partial exit ${partialPct}%, baki trail`, hint: closedPct(trade) > 0 ? 'Partial exit sudah dibuat' : `Tutup ${partialPct}% di ${price.toFixed(2)}` },
          { id: 'C', label: `Pindah SL ke Protected BE (${be.toFixed(2)})`, hint: 'Entry + buffer, bukan entry tepat' },
          { id: 'D', label: 'Tutup penuh', hint: `Tutup semua di ${price.toFixed(2)}` }
        ],
        note: 'Jangan pindah SL ke entry tepat — spread & wick boleh kena.',
        alertKey: `s1-${trade.id}`,
        meta: { bePrice: be, newSl: be }
      });
    }

    // Stage 2 — 1.2R reached
    if (reached.s2 && trade.decisions.s2 === undefined) {
      const be = protectedBePrice(trade, atrH1, config);
      const be10 = bePlusPipsPrice(trade, 10);
      pending.push({
        stage: 2,
        title: `${STAGE_LABELS[2]} (${config.r2}R) — pindah SL?`,
        message: `Harga mencapai ${(config.r2 * trade.riskPips).toFixed(0)} pip. Cadangan SL = entry + ${Math.max(config.protectedBePips, Math.round((atrH1 ?? 0) * config.protectedBeAtrMult / PIP_SIZE))} pip (Protected BE) = ${be.toFixed(2)}.`,
        loud: false,
        options: [
          { id: 'A', label: `Ya, pindah SL ke Protected BE (${be.toFixed(2)})` },
          { id: 'B', label: 'Tidak, kekalkan SL semasa', hint: `SL kekal ${trade.sl.toFixed(2)}` },
          { id: 'C', label: `Pindah ke BE + 10 pip (${be10.toFixed(2)})` }
        ],
        note: closedPct(trade) > 0 ? 'Optional: partial exit sudah dibuat di Stage 1.' : 'Protected BE = max(5–8 pip, 0.05 × ATR H1).',
        alertKey: `s2-${trade.id}`,
        meta: { bePrice: be, newSl: be }
      });
    }

    // Stage 3 — 1.5R+ and a new swing (repeats for every new swing)
    if (reached.s3 && latestSwing && latestSwing.at !== trade.s3ActedSwingAt) {
      const mult = config.structureTrailAtr;
      const slA = structureSlPrice(trade, latestSwing, atrM15 ?? 0, mult);
      const slC = structureSlPrice(trade, latestSwing, atrM15 ?? 0, 0.1);
      const slD = structureSlPrice(trade, latestSwing, atrM15 ?? 0, 0.5);
      const stage3Noisy = trade.lastStage3At !== undefined && now - trade.lastStage3At < 5 * 60_000;
      pending.push({
        stage: 3,
        title: `${STAGE_LABELS[3]} (${config.r3}R+) — swing baharu`,
        message: `Swing ${latestSwing.kind === 'low' ? 'low' : 'high'} baharu ${latestSwing.price.toFixed(2)}. Cadangan SL struktur = swing ${latestSwing.kind === 'low' ? '−' : '+'} ${mult}×ATR M15 = ${slA.toFixed(2)}.`,
        loud: false,
        options: [
          { id: 'A', label: `Pindah SL ke cadangan struktur (${slA.toFixed(2)})`, hint: `Swing ${latestSwing.kind === 'low' ? '−' : '+'} ${mult}×ATR` },
          { id: 'B', label: 'Kekalkan SL semasa', hint: `SL kekal ${trade.sl.toFixed(2)}` },
          { id: 'C', label: `Trail lebih rapat (${slC.toFixed(2)})`, hint: 'Swing + 0.1×ATR M15' },
          { id: 'D', label: `Trail lebih longgar (${slD.toFixed(2)})`, hint: 'Swing + 0.5×ATR M15' }
        ],
        note: stage3Noisy
          ? `Amaran: Stage 3 berulang < 5 minit sejak swing terakhir — swing noisy. Pertimbangkan pilihan B.`
          : 'Setiap swing baharu akan bertanya lagi sehingga TP2 atau invalidation.',
        alertKey: `s3-${trade.id}-${latestSwing.at}`,
        meta: { swing: latestSwing, newSl: slA }
      });
    }

    // Stage 4 — invalidation
    if (invalidation.length > 0 && invalidationKey !== trade.s4AckKey) {
      pending.push({
        stage: 4,
        title: `${STAGE_LABELS[4]} — setup mungkin gagal`,
        message: invalidation.map((r) => r.text).join(' · '),
        loud: true,
        options: [
          { id: 'A', label: 'Keluar awal (jangan tunggu SL)', hint: `Tutup di ${price.toFixed(2)}` },
          { id: 'B', label: 'Kekalkan SL asal', hint: `SL kekal ${trade.sl.toFixed(2)}` },
          { id: 'C', label: 'Kecilkan posisi 50%', hint: `Tutup 50% di ${price.toFixed(2)}` }
        ],
        note: 'PWA tidak menutup posisi secara automatik — keputusan di tangan anda.',
        alertKey: `s4-${trade.id}-${invalidationKey}`,
        meta: { reasons: invalidation.map((r) => r.text) }
      });
    }

    // Stage 5 — 24 hour time stop counted from the entry time (same rule as the backtest)
    if (reached.s5 && trade.decisions.s5 === undefined) {
      const remainingPct = Math.max(0, 100 - closedPct(trade));
      const halfPct = Math.min(50, remainingPct);
      pending.push({
        stage: 5,
        title: `${STAGE_LABELS[5]} — pilih tindakan`,
        message: `Trade ${trade.direction.toUpperCase()} ${trade.entry.toFixed(2)} sudah buka 24 jam dan TP/SL belum kena. Backtest menutup trade ini pada harga close; di sini anda pilih tindakan (harga semasa ${price.toFixed(2)}).`,
        loud: true,
        options: [
          { id: 'A', label: 'Tutup trade sekarang (time stop)', hint: `Tutup semua di ${price.toFixed(2)}` },
          { id: 'B', label: 'Kekalkan trade', hint: `SL ${trade.sl.toFixed(2)} · TP ${trade.tp1.toFixed(2)} kekal` },
          { id: 'C', label: `Kecilkan posisi ${halfPct}%`, hint: `Tutup ${halfPct}% di ${price.toFixed(2)}, baki diteruskan` }
        ],
        note: 'Time stop dikira 24 jam dari masa entry. PWA tidak menutup posisi secara automatik — jika pilih A, tutup secara manual di MT4/MT5.',
        alertKey: `s5-${trade.id}`
      });
    }

    return {
      pending,
      invalidation,
      invalidationKey,
      priceR,
      reached,
      latestSwing,
      nextTarget: nextTargetFor(trade, priceR, config),
      atrM15,
      atrH1,
      stage3Noisy: trade.lastStage3At !== undefined && now - trade.lastStage3At < 5 * 60_000
    };
  }

  const invalidation: InvalidationReason[] = [];
  return {
    pending,
    invalidation,
    invalidationKey: '',
    priceR,
    reached,
    latestSwing: null,
    nextTarget: null,
    atrM15,
    atrH1,
    stage3Noisy: false
  };
}

function nextTargetFor(
  trade: ActiveTrade,
  priceR: number,
  config: TrailingConfig
): { stage: 1 | 2 | 3; price: number; pips: number } | null {
  const targets: Array<[1 | 2 | 3, number]> = [
    [1, config.r1],
    [2, config.r2],
    [3, config.r3]
  ];
  for (const [stage, r] of targets) {
    if (priceR < r) {
      return { stage, price: rPrice(trade, r), pips: Math.max(0, (r - priceR) * trade.riskPips) };
    }
  }
  return null;
}

/** Persist reached flags, swing history and the spread-wide timer after an evaluation. */
export function syncTradeState(trade: ActiveTrade, market: TrailingMarket, evaluation: TradeEvaluation): ActiveTrade {
  const { now, config } = market;
  const next: ActiveTrade = {
    ...trade,
    reached: { ...evaluation.reached, s4: evaluation.reached.s4 },
    swings: trade.swings
  };
  const spreadWide = config.brokerSpreadPips > config.spreadLimitPips;
  if (spreadWide && next.spreadWideSince === null) next.spreadWideSince = now;
  if (!spreadWide) next.spreadWideSince = null;
  if (trade.status === 'open' && evaluation.latestSwing) {
    const known = next.swings.some((s) => s.at === evaluation.latestSwing?.at);
    if (!known) next.swings = [...next.swings, evaluation.latestSwing].slice(-50);
  }
  return next;
}

/* ------------------------------ Applying choices ------------------------------ */

export interface ChoiceResult {
  trade: ActiveTrade;
  /** Stage decision entries + optional closed-trade summary, ready for the Journal. */
  journal: JournalEntry[];
}

function mytDate(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function makeStageEntry(
  trade: ActiveTrade,
  stage: TradeStage,
  choice: string,
  label: string,
  price: number,
  newSl: number | null,
  note: string,
  now: number
): JournalEntry {
  return {
    id: `journal-${trade.id}-${now.toString(36)}-${stage}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    tradeDate: mytDate(now),
    symbol: 'XAU/USD',
    direction: trade.direction,
    entry: trade.entry,
    lot: trade.lot,
    pnl: 0,
    notes: note,
    tags: ['sop', `stage-${stage}`, choice],
    kind: 'stage',
    tradeId: trade.id,
    stage,
    choice,
    choiceLabel: label,
    price: round5(price),
    newSl: newSl === null ? null : round5(newSl),
    mode: trade.mode
  };
}

function logEntry(
  at: number,
  stage: TradeStage,
  choice: string,
  label: string,
  price: number,
  newSl: number | null,
  note: string
): ActiveTrade['log'][number] {
  return { at, stage, choice, label, price: round5(price), newSl: newSl === null ? null : round5(newSl), note };
}

function addPartial(trade: ActiveTrade, price: number, pct: number, reason: string, now: number): PartialExit[] {
  const remaining = Math.max(0, 100 - closedPct(trade));
  const use = Math.max(0, Math.min(pct, remaining));
  if (use <= 0) return trade.partials;
  return [...trade.partials, { at: now, price: round5(price), pct: use, reason }];
}

function closeAt(trade: ActiveTrade, price: number, now: number, reason: string): ActiveTrade {
  const remaining = Math.max(0, 100 - closedPct(trade));
  const partials = addPartial(trade, price, remaining, reason, now);
  const closed: ActiveTrade = {
    ...trade,
    partials,
    status: 'closed',
    closedAt: now,
    exitPrice: round5(price)
  };
  closed.realizedPnl = round2(tradePnl({ ...closed, status: 'open', realizedPnl: undefined }, price));
  closed.simOriginalSlPnl = round2(trade.lot * priceMovePips(trade, price) * trade.pipValue);
  return closed;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Journal summary for a closed trade: stages reached, choices, final PnL vs original-SL simulation. */
export function summaryEntry(trade: ActiveTrade): JournalEntry {
  const now = trade.closedAt ?? Date.now();
  const stages = ([1, 2, 3, 4, 5] as const).filter((s) => trade.reached[`s${s}`]);
  const choices = (['s1', 's2', 's3', 's4', 's5'] as const)
    .filter((k) => trade.decisions[k] !== undefined)
    .map((k) => `${k.toUpperCase().replace('S', 'Stage ')}:${trade.decisions[k]}`)
    .join(', ');
  return {
    id: `journal-summary-${trade.id}`,
    createdAt: now,
    tradeDate: mytDate(now),
    symbol: 'XAU/USD',
    direction: trade.direction,
    entry: trade.entry,
    exit: trade.exitPrice,
    lot: trade.lot,
    pnl: trade.realizedPnl ?? 0,
    notes: `Tutup ${trade.direction.toUpperCase()} @ ${trade.exitPrice?.toFixed(2)} · Stage dicapai: ${stages.length ? stages.join(', ') : '—'} · Pilihan: ${choices || '—'} · PnL ${(trade.realizedPnl ?? 0).toFixed(2)} vs simulasi SL asal ${(trade.simOriginalSlPnl ?? 0).toFixed(2)}`,
    tags: ['sop', 'closed', ...stages.map((s) => `stage-${s}`)],
    kind: 'summary',
    tradeId: trade.id,
    rMultiple: trade.realizedPnl !== undefined && trade.lot * trade.riskPips * trade.pipValue > 0 ? round2(trade.realizedPnl / (trade.lot * trade.riskPips * trade.pipValue)) : 0,
    riskAmount: round2(trade.lot * trade.riskPips * trade.pipValue),
    stagesReached: stages,
    simOriginalSlPnl: trade.simOriginalSlPnl,
    closedAt: now,
    mode: trade.mode
  };
}

/**
 * Apply the user's choice at a stage. Never closes a position automatically:
 * closing only happens for explicit "Tutup" choices.
 */
export function applyChoice(
  trade: ActiveTrade,
  stage: TradeStage,
  choice: string,
  market: TrailingMarket
): ChoiceResult {
  const now = market.now;
  const price = market.price;
  const cfg = market.config;
  const journal: JournalEntry[] = [];
  let next: ActiveTrade = { ...trade, decisions: { ...trade.decisions }, log: [...trade.log], slHistory: [...trade.slHistory] };
  let label = '';
  let note = '';
  let newSl: number | null = null;
  const atrH1Arr = atr(market.h1, 14);
  const atrH1 = atrH1Arr.length ? atrH1Arr[atrH1Arr.length - 1] : null;
  const atrM15Arr = atr(market.m15, 14);
  const atrM15 = atrM15Arr.length ? atrM15Arr[atrM15Arr.length - 1] : null;

  if (trade.status === 'closed') return { trade, journal: [] };

  if (stage === 1) {
    next.decisions.s1 = choice;
    if (choice === 'A') {
      label = 'Biarkan SL asal';
      note = `SL kekal ${trade.sl.toFixed(2)}.`;
    } else if (choice === 'B') {
      const pct = cfg.partialExitPct;
      next.partials = addPartial(next, price, pct, 'Stage 1 — partial exit', now);
      label = `Partial exit ${pct}%, baki trail`;
      note = `Tutup ${pct}% di ${price.toFixed(2)}; baki ${100 - closedPct(next)}% dengan SL ${trade.sl.toFixed(2)}.`;
    } else if (choice === 'C') {
      const be = protectedBePrice(trade, atrH1, cfg);
      newSl = saferSl(trade, be);
      next.sl = newSl;
      next.slHistory.push({ at: now, sl: newSl, reason: 'Stage 1 — Protected BE' });
      label = 'Pindah SL ke Protected BE';
      note = `SL ${trade.sl.toFixed(2)} → ${newSl.toFixed(2)} (entry + buffer ${cfg.protectedBePips} pip / ${cfg.protectedBeAtrMult}×ATR H1).`;
    } else if (choice === 'D') {
      label = 'Tutup penuh';
      note = `Tutup semua di ${price.toFixed(2)}.`;
      next = closeAt(next, price, now, 'Stage 1 — tutup penuh');
    } else {
      return { trade, journal: [] };
    }
  } else if (stage === 2) {
    next.decisions.s2 = choice;
    if (choice === 'A') {
      const be = protectedBePrice(trade, atrH1, cfg);
      newSl = saferSl(trade, be);
      next.sl = newSl;
      next.slHistory.push({ at: now, sl: newSl, reason: 'Stage 2 — Protected BE' });
      label = 'Pindah SL ke Protected BE';
      note = `SL ${trade.sl.toFixed(2)} → ${newSl.toFixed(2)}.`;
    } else if (choice === 'B') {
      label = 'Kekalkan SL semasa';
      note = `SL kekal ${trade.sl.toFixed(2)}.`;
    } else if (choice === 'C') {
      const target = bePlusPipsPrice(trade, 10);
      newSl = saferSl(trade, target);
      next.sl = newSl;
      next.slHistory.push({ at: now, sl: newSl, reason: 'Stage 2 — BE + 10 pip' });
      label = 'Pindah SL ke BE + 10 pip';
      note = `SL ${trade.sl.toFixed(2)} → ${newSl.toFixed(2)}.`;
    } else {
      return { trade, journal: [] };
    }
  } else if (stage === 3) {
    const currentSwing = computeSwing(trade, market) ?? trade.swings[trade.swings.length - 1] ?? null;
    if (!currentSwing) return { trade, journal: [] };
    const prevAt = trade.lastStage3At;
    next.decisions.s3 = choice;
    next.s3ActedSwingAt = currentSwing.at;
    if (!next.swings.some((s) => s.at === currentSwing.at)) next.swings = [...next.swings, currentSwing].slice(-50);
    if (prevAt !== undefined && now - prevAt < 5 * 60_000) next.noisyStage3 = true;
    next.lastStage3At = now;
    if (choice === 'A' || choice === 'C' || choice === 'D') {
      const mult = choice === 'A' ? cfg.structureTrailAtr : choice === 'C' ? 0.1 : 0.5;
      const suggested = structureSlPrice(trade, currentSwing, atrM15 ?? 0, mult);
      newSl = saferSl(trade, suggested);
      next.sl = newSl;
      next.slHistory.push({ at: now, sl: newSl, reason: `Stage 3 — structure trail (${mult}×ATR M15)` });
      label = choice === 'A' ? 'Pindah SL ke cadangan struktur' : choice === 'C' ? 'Trail lebih rapat (0.1×ATR)' : 'Trail lebih longgar (0.5×ATR)';
      note = `Swing ${currentSwing.kind} ${currentSwing.price.toFixed(2)}; SL ${trade.sl.toFixed(2)} → ${newSl.toFixed(2)} (${mult}×ATR M15 ${(atrM15 ?? 0).toFixed(2)}).`;
    } else if (choice === 'B') {
      label = 'Kekalkan SL semasa';
      note = `SL kekal ${trade.sl.toFixed(2)}; swing ${currentSwing.price.toFixed(2)} tidak diikut.`;
    } else {
      return { trade, journal: [] };
    }
  } else if (stage === 4) {
    const reasons = invalidationReasons(trade, market);
    const key = reasons.map((r) => r.code).sort().join('+');
    if (choice === 'A') {
      label = 'Keluar awal';
      note = `Keluar awal di ${price.toFixed(2)}. Sebab: ${reasons.map((r) => r.text).join(' · ') || '—'}`;
      next.decisions.s4 = choice;
      next.s4AckKey = key;
      next = closeAt(next, price, now, 'Stage 4 — keluar awal');
    } else if (choice === 'B') {
      next.decisions.s4 = choice;
      next.s4AckKey = key;
      label = 'Kekalkan SL asal';
      note = `SL kekal ${trade.sl.toFixed(2)} walaupun setup mungkin gagal.`;
    } else if (choice === 'C') {
      next.decisions.s4 = choice;
      next.s4AckKey = key;
      next.partials = addPartial(next, price, 50, 'Stage 4 — kecilkan posisi 50%', now);
      label = 'Kecilkan posisi 50%';
      note = `Tutup 50% di ${price.toFixed(2)}; baki ${100 - closedPct(next)}%.`;
    } else {
      return { trade, journal: [] };
    }
  } else if (stage === 5) {
    next.decisions.s5 = choice;
    if (choice === 'A') {
      label = 'Tutup trade (time stop 24 jam)';
      note = `Time stop 24 jam: tutup semua di ${price.toFixed(2)}.`;
      next = closeAt(next, price, now, 'Stage 5 — time stop 24 jam');
    } else if (choice === 'B') {
      label = 'Kekalkan trade';
      note = `Time stop 24 jam diabaikan; trade diteruskan dengan SL ${trade.sl.toFixed(2)}.`;
    } else if (choice === 'C') {
      const pct = Math.min(50, Math.max(0, 100 - closedPct(trade)));
      next.partials = addPartial(next, price, pct, 'Stage 5 — time stop kecilkan 50%', now);
      label = `Kecilkan posisi ${pct}% (time stop)`;
      note = `Time stop 24 jam: tutup ${pct}% di ${price.toFixed(2)}; baki ${100 - closedPct(next)}%.`;
    } else {
      return { trade, journal: [] };
    }
  } else {
    return { trade, journal: [] };
  }

  const log = logEntry(now, stage, choice, label, price, newSl, note);
  next.log = [...next.log, log];
  journal.push(makeStageEntry(trade, stage, choice, label, price, newSl, note, now));

  if (next.status === 'closed') {
    // recompute summary from the closed state
    const closedSummary = summaryEntry(next);
    journal.push(closedSummary);
  }

  return { trade: next, journal };
}

/** Quick action: "Close Trade" from the Active Trade card. */
export function closeTradeManually(trade: ActiveTrade, price: number, now = Date.now(), reason = 'Tutup manual'): ChoiceResult {
  if (trade.status === 'closed') return { trade, journal: [] };
  const closed = closeAt(trade, price, now, reason);
  const log = logEntry(now, (trade.decisions.s1 ? 3 : 1) as TradeStage, 'M', 'Tutup trade', price, null, `${reason} di ${price.toFixed(2)}.`);
  closed.log = [...closed.log, log];
  return { trade: closed, journal: [summaryEntry(closed)] };
}

/** Quick action: "Partial Close" (default 50% of the remaining position). */
export function partialCloseManually(trade: ActiveTrade, price: number, pct: number, now = Date.now()): ChoiceResult {
  if (trade.status === 'closed') return { trade, journal: [] };
  const remaining = 100 - closedPct(trade);
  const use = Math.max(0, Math.min(pct, remaining));
  if (use <= 0) return { trade, journal: [] };
  const next: ActiveTrade = {
    ...trade,
    partials: addPartial(trade, price, use, 'Partial close manual', now),
    log: [...trade.log, logEntry(now, 0, 'P', 'Partial close manual', price, null, `Tutup ${use}% baki di ${price.toFixed(2)}.`)]
  };
  return {
    trade: next,
    journal: [
      makeStageEntry(trade, 0, 'P', 'Partial close manual', price, null, `Tutup ${use}% baki di ${price.toFixed(2)}.`, now)
    ]
  };
}

/** Quick action: "Modify SL" to an explicit price (validated to reduce risk). */
export function modifySlManually(trade: ActiveTrade, newSl: number, price: number, now = Date.now()): ChoiceResult {
  if (trade.status === 'closed') return { trade, journal: [] };
  if (!isFinite(newSl) || newSl <= 0) return { trade, journal: [] };
  const applied = saferSl(trade, newSl);
  if (applied === trade.sl) {
    return {
      trade,
      journal: [makeStageEntry(trade, 0, 'S', 'Modify SL ditolak', price, trade.sl, `SL ${newSl.toFixed(2)} tidak mengurangkan risiko berbanding SL semasa ${trade.sl.toFixed(2)} (${trade.direction.toUpperCase()}).`, now)]
    };
  }
  const next: ActiveTrade = {
    ...trade,
    sl: applied,
    slHistory: [...trade.slHistory, { at: now, sl: applied, reason: 'Modify SL manual' }],
    log: [...trade.log, logEntry(now, 0, 'S', 'Modify SL manual', price, applied, `SL ${trade.sl.toFixed(2)} → ${applied.toFixed(2)}.`)]
  };
  return {
    trade: next,
    journal: [makeStageEntry(trade, 0, 'S', 'Modify SL manual', price, applied, `SL ${trade.sl.toFixed(2)} → ${applied.toFixed(2)}.`, now)]
  };
}

/** Trade status helper for the UI: which R targets are reached. */
export function stageProgress(trade: ActiveTrade): { s1: boolean; s2: boolean; s3: boolean } {
  return { s1: trade.reached.s1, s2: trade.reached.s2, s3: trade.reached.s3 };
}
