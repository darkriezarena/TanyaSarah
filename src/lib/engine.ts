import {
  adx,
  atr,
  bodyRatio,
  bollinger,
  ema,
  findPivots,
  isBearEngulf,
  isBullEngulf,
  lastConfirmed,
  recentConfirmed,
  sma,
  type AdxResult,
  type Bollinger,
  type Pivot
} from './indicators';
import { buildPricePlan } from './risk';
import { PIP_SIZE } from './indicators';
import type {
  Bias,
  Candle,
  Direction,
  Quote,
  Settings,
  Signal,
  SnrPreset,
  Timeframe,
  TradingMode,
  ValidityCode
} from './types';
import type { NewsStatus } from './news';
import type { SessionInfo } from './time';

export interface SnrParams {
  pivotLookback: number;
  atrBuffer: number;
  zoneLow: number;
  zoneHigh: number;
}

export function snrParams(preset: SnrPreset): SnrParams {
  switch (preset) {
    case 'low':
      return { pivotLookback: 10, atrBuffer: 0.25, zoneLow: 0.2, zoneHigh: 0.8 };
    case 'extra':
      return { pivotLookback: 50, atrBuffer: 1.0, zoneLow: 0.35, zoneHigh: 1.35 };
    default:
      return { pivotLookback: 20, atrBuffer: 0.5, zoneLow: 0.35, zoneHigh: 1.15 };
  }
}

export interface Prepared {
  candles: Candle[];
  ema20: (number | null)[];
  ema50: (number | null)[];
  ema200: (number | null)[];
  atr14: (number | null)[];
  adx14: AdxResult[];
  bb20: Bollinger[];
  ma5High: (number | null)[];
  ma10Low: (number | null)[];
  ma5Close: (number | null)[];
  ma10Close: (number | null)[];
  pivotsHigh: Pivot[];
  pivotsLow: Pivot[];
}

export function prepare(candles: Candle[], preset: SnrPreset = 'normal'): Prepared {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const lookback = snrParams(preset).pivotLookback;
  const pivots = findPivots(candles, lookback, lookback);
  return {
    candles,
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    atr14: atr(candles, 14),
    adx14: adx(candles, 14),
    bb20: bollinger(candles, 20, 2),
    ma5High: sma(highs, 5),
    ma10Low: sma(lows, 10),
    ma5Close: sma(closes, 5),
    ma10Close: sma(closes, 10),
    pivotsHigh: pivots.highs,
    pivotsLow: pivots.lows
  };
}

export function indexAtOrBefore(candles: Candle[], time: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export interface BiasResult {
  bias: Bias;
  reasons: string[];
  adxValue: number | null;
  atrPct: number | null;
  bbWidth: number | null;
}

/** H4 bias: EMA20/50/200 trend filter plus ADX / BB width / ATR% sideways filter. */
export function h4Bias(p: Prepared, i: number): BiasResult {
  const c = p.candles[i];
  const e20 = p.ema20[i];
  const e50 = p.ema50[i];
  const e200 = p.ema200[i];
  const adxVal = p.adx14[i]?.adx ?? null;
  const atrVal = p.atr14[i];
  const bb = p.bb20[i];
  const atrPct = atrVal !== null && c.close > 0 ? (atrVal / c.close) * 100 : null;
  const bbWidth = bb?.widthPct ?? null;

  if (e20 === null || e50 === null || e200 === null || atrVal === null) {
    return { bias: 'sideways', reasons: ['H4: data belum cukup untuk EMA200'], adxValue: adxVal, atrPct, bbWidth };
  }

  const sideReasons: string[] = [];
  if (adxVal !== null && adxVal < 20) sideReasons.push(`H4 ADX ${adxVal.toFixed(1)} < 20`);
  if (bbWidth !== null && bbWidth < 0.2) sideReasons.push(`H4 BB width ${bbWidth.toFixed(2)}% < 0.20%`);
  if (atrPct !== null && atrPct < 0.03) sideReasons.push(`H4 ATR ${atrPct.toFixed(3)}% < 0.03%`);

  if (sideReasons.length > 0) {
    return {
      bias: 'sideways',
      reasons: ['H4 sideways: ' + sideReasons.join(', ')],
      adxValue: adxVal,
      atrPct,
      bbWidth
    };
  }

  if (c.close > e200 && e20 > e50) {
    return {
      bias: 'bullish',
      reasons: [`H4 close ${c.close.toFixed(2)} > EMA200 ${e200.toFixed(2)}`, `EMA20 ${e20.toFixed(2)} > EMA50 ${e50.toFixed(2)}`],
      adxValue: adxVal,
      atrPct,
      bbWidth
    };
  }
  if (c.close < e200 && e20 < e50) {
    return {
      bias: 'bearish',
      reasons: [`H4 close ${c.close.toFixed(2)} < EMA200 ${e200.toFixed(2)}`, `EMA20 ${e20.toFixed(2)} < EMA50 ${e50.toFixed(2)}`],
      adxValue: adxVal,
      atrPct,
      bbWidth
    };
  }
  return {
    bias: 'sideways',
    reasons: ['H4 EMA alignment mixed — treat as sideways'],
    adxValue: adxVal,
    atrPct,
    bbWidth
  };
}

export interface Setup {
  direction: Direction;
  type: string;
  reasons: string[];
  quality: number;
  /** Breakout level (support/resistance/trendline) when the pattern is a breakout. */
  level?: number;
}

function findSnrBreakout(p: Prepared, i: number, direction: Direction, preset: SnrPreset): Setup | null {
  const { atrBuffer, zoneLow, zoneHigh } = snrParams(preset);
  const a = p.atr14[i];
  if (a === null) return null;
  const buffer = a * atrBuffer;
  const c = p.candles[i];
  const prev = p.candles[i - 1];
  if (!prev) return null;

  if (direction === 'buy') {
    const piv = recentConfirmed(p.pivotsHigh, i, 2);
    for (let k = piv.length - 1; k >= 0; k--) {
      const level = piv[k].price;
      if (i - piv[k].index > 400) continue;
      if (prev.close <= level && c.close > level + buffer && c.close - level < a * 8 && c.close > c.open) {
        return {
          direction,
          type: `SNR breakout (resistance ${level.toFixed(2)})`,
          reasons: [
            `Close ${c.close.toFixed(2)} melepasi resistance ${level.toFixed(2)} + buffer ${buffer.toFixed(2)} (${atrBuffer}x ATR)`,
            `Zon SNR ${(level + a * zoneLow).toFixed(2)}–${(level + a * zoneHigh).toFixed(2)}`
          ],
          quality: 9,
          level
        };
      }
    }
  } else {
    const piv = recentConfirmed(p.pivotsLow, i, 2);
    for (let k = piv.length - 1; k >= 0; k--) {
      const level = piv[k].price;
      if (i - piv[k].index > 400) continue;
      if (prev.close >= level && c.close < level - buffer && level - c.close < a * 8 && c.close < c.open) {
        return {
          direction,
          type: `SNR breakdown (support ${level.toFixed(2)})`,
          reasons: [
            `Close ${c.close.toFixed(2)} pecah support ${level.toFixed(2)} - buffer ${buffer.toFixed(2)} (${atrBuffer}x ATR)`,
            `Zon SNR ${(level - a * zoneHigh).toFixed(2)}–${(level - a * zoneLow).toFixed(2)}`
          ],
          quality: 9,
          level
        };
      }
    }
  }
  return null;
}

function findTrendlineBreakout(p: Prepared, i: number, direction: Direction, preset: SnrPreset): Setup | null {
  const { atrBuffer } = snrParams(preset);
  const a = p.atr14[i];
  if (a === null || i < 3) return null;
  const c = p.candles[i];
  const prev = p.candles[i - 1];
  const buffer = a * atrBuffer;

  if (direction === 'buy') {
    const piv = recentConfirmed(p.pivotsHigh, i, 2);
    if (piv.length < 2) return null;
    const [p1, p2] = piv;
    if (p2.index <= p1.index || p2.price >= p1.price) return null;
    const slope = (p2.price - p1.price) / (p2.index - p1.index);
    const line = p2.price + slope * (i - p2.index);
    const linePrev = p2.price + slope * (i - 1 - p2.index);
    if (prev.close <= linePrev + buffer && c.close > line + buffer && c.close - line < a * 8) {
      return {
        direction,
        type: 'Trendline breakout (descending resistance)',
        reasons: [
          `Trendline dari pivot high ${p1.price.toFixed(2)} → ${p2.price.toFixed(2)}`,
          `Close ${c.close.toFixed(2)} > line ${line.toFixed(2)} + buffer ${buffer.toFixed(2)}`
        ],
        quality: 9,
        level: line
      };
    }
  } else {
    const piv = recentConfirmed(p.pivotsLow, i, 2);
    if (piv.length < 2) return null;
    const [p1, p2] = piv;
    if (p2.index <= p1.index || p2.price <= p1.price) return null;
    const slope = (p2.price - p1.price) / (p2.index - p1.index);
    const line = p2.price + slope * (i - p2.index);
    const linePrev = p2.price + slope * (i - 1 - p2.index);
    if (prev.close >= linePrev - buffer && c.close < line - buffer && line - c.close < a * 8) {
      return {
        direction,
        type: 'Trendline breakdown (ascending support)',
        reasons: [
          `Trendline dari pivot low ${p1.price.toFixed(2)} → ${p2.price.toFixed(2)}`,
          `Close ${c.close.toFixed(2)} < line ${line.toFixed(2)} - buffer ${buffer.toFixed(2)}`
        ],
        quality: 9,
        level: line
      };
    }
  }
  return null;
}

function findPullback(p: Prepared, i: number, direction: Direction): Setup | null {
  const c = p.candles[i];
  const prev = p.candles[i - 1];
  if (!prev) return null;
  const a = p.atr14[i];
  const e20 = p.ema20[i];
  const e50 = p.ema50[i];
  if (a === null || e20 === null) return null;

  const emaTouchBuy = c.low <= e20 + a * 0.15 && c.close > e20 && c.close > c.open && e20 > (e50 ?? e20);
  const emaTouchSell = c.high >= e20 - a * 0.15 && c.close < e20 && c.close < c.open && e20 < (e50 ?? e20);
  if (direction === 'buy' && emaTouchBuy) {
    return {
      direction,
      type: 'Pullback ke EMA20 + rejection',
      reasons: [`Low ${c.low.toFixed(2)} uji EMA20 ${e20.toFixed(2)}`, 'Close kembali atas EMA20 (bullish rejection)'],
      quality: 7
    };
  }
  if (direction === 'sell' && emaTouchSell) {
    return {
      direction,
      type: 'Pullback ke EMA20 + rejection',
      reasons: [`High ${c.high.toFixed(2)} uji EMA20 ${e20.toFixed(2)}`, 'Close kembali bawah EMA20 (bearish rejection)'],
      quality: 7
    };
  }

  const lows = lastConfirmed(p.pivotsLow, i);
  const highs = lastConfirmed(p.pivotsHigh, i);
  if (!lows || !highs || highs.price <= lows.price) return null;
  const range = highs.price - lows.price;
  if (range < a * 2) return null;
  const fib382 = lows.price + range * 0.382;
  const fib618 = lows.price + range * 0.618;
  if (direction === 'buy' && c.close >= fib382 && c.close <= fib618 && c.close > c.open && prev.close < prev.open) {
    return {
      direction,
      type: 'Pullback zon Fibonacci 38.2–61.8%',
      reasons: [
        `Swing ${lows.price.toFixed(2)} → ${highs.price.toFixed(2)}`,
        `Close ${c.close.toFixed(2)} dalam zon ${fib382.toFixed(2)}–${fib618.toFixed(2)} dengan rejection`
      ],
      quality: 7
    };
  }
  return null;
}

function findH1MeanReversion(p: Prepared, i: number, direction: Direction): Setup | null {
  const bb = p.bb20[i];
  const c = p.candles[i];
  if (!bb || bb.lower === null || bb.upper === null) return null;
  if (direction === 'buy' && c.low <= bb.lower && c.close > bb.lower && c.close > c.open) {
    return {
      direction,
      type: 'Mean reversion H1 (BB lower rejection)',
      reasons: ['H4 sideways + mean reversion enabled', `Low ${c.low.toFixed(2)} ≤ BB lower ${bb.lower.toFixed(2)}, close kembali di dalam`],
      quality: 6
    };
  }
  if (direction === 'sell' && c.high >= bb.upper && c.close < bb.upper && c.close < c.open) {
    return {
      direction,
      type: 'Mean reversion H1 (BB upper rejection)',
      reasons: ['H4 sideways + mean reversion enabled', `High ${c.high.toFixed(2)} ≥ BB upper ${bb.upper.toFixed(2)}, close kembali di dalam`],
      quality: 6
    };
  }
  return null;
}

/** H1 structure / pattern detection, validated against the H4 bias. */
export function detectH1Setup(
  p: Prepared,
  i: number,
  bias: Bias,
  preset: SnrPreset,
  meanReversion: boolean
): Setup | null {
  if (i < 3) return null;
  if (bias === 'sideways') {
    if (!meanReversion) return null;
    return findH1MeanReversion(p, i, 'buy') ?? findH1MeanReversion(p, i, 'sell');
  }
  const direction: Direction = bias === 'bullish' ? 'buy' : 'sell';
  const prev = p.candles[i - 1];
  const cur = p.candles[i];

  if (direction === 'buy' && isBullEngulf(prev, cur) && bodyRatio(cur) > 0.4) {
    return {
      direction,
      type: 'Bullish engulfing',
      reasons: [`Body ${cur.open.toFixed(2)}→${cur.close.toFixed(2)} menelan candle sebelumnya`, 'Close melepasi open sebelumnya'],
      quality: 8
    };
  }
  if (direction === 'sell' && isBearEngulf(prev, cur) && bodyRatio(cur) > 0.4) {
    return {
      direction,
      type: 'Bearish engulfing',
      reasons: [`Body ${cur.open.toFixed(2)}→${cur.close.toFixed(2)} menelan candle sebelumnya`, 'Close melepasi open sebelumnya'],
      quality: 8
    };
  }
  return (
    findSnrBreakout(p, i, direction, preset) ??
    findTrendlineBreakout(p, i, direction, preset) ??
    findPullback(p, i, direction)
  );
}

export interface TriggerResult {
  type: string;
  reasons: string[];
  quality: number;
  /** Breakout level when the trigger is an SNR/trendline breakout. */
  level?: number;
}

function bbmaTrigger(p: Prepared, i: number, direction: Direction): TriggerResult | null {
  if (i < 12) return null;
  const c = p.candles[i];
  const prev = p.candles[i - 1];
  const bb = p.bb20[i];
  const mid = bb?.middle ?? null;
  const a = p.atr14[i];
  const ma5h = p.ma5High[i];
  const ma10l = p.ma10Low[i];
  const ma5c = p.ma5Close[i];
  const ma10c = p.ma10Close[i];
  if (mid === null || a === null || ma5h === null || ma10l === null || ma5c === null || ma10c === null) return null;

  if (direction === 'buy') {
    if (c.close > ma5h && c.close > mid && prev.close <= mid && c.close > c.open) {
      return {
        type: 'M15 CSAK (MA5 High + BB Mid)',
        reasons: [`Close ${c.close.toFixed(2)} > MA5 High ${ma5h.toFixed(2)}`, `Close > BB Mid ${mid.toFixed(2)} (CSAK)`],
        quality: 10
      };
    }
    if (prev.low <= ma10l && c.close > prev.high && c.close > c.open) {
      return {
        type: 'M15 Re-entry MA10 Low',
        reasons: [`Candle sebelumnya tolak MA10 Low ${ma10l.toFixed(2)}`, 'Candle seterusnya konfirmasi bullish'],
        quality: 8
      };
    }
    if (c.low < ma5c && c.close > ma10c && c.close > c.open) {
      return {
        type: 'M15 MA Retest (low < MA5, close > MA10)',
        reasons: [`Low ${c.low.toFixed(2)} < MA5 ${ma5c.toFixed(2)}`, `Close ${c.close.toFixed(2)} > MA10 ${ma10c.toFixed(2)}`],
        quality: 8
      };
    }
    if (prev.close <= mid && c.close > mid && c.close > c.open && bodyRatio(c) > 0.5 && c.close - c.open > a * 0.5) {
      return {
        type: 'M15 Momentum (body kuat tembus BB Mid)',
        reasons: [`Body ${Math.abs(c.close - c.open).toFixed(2)} > 0.5 x ATR ${a.toFixed(2)}`, `Close tembus BB Mid ${mid.toFixed(2)}`],
        quality: 9
      };
    }
  } else {
    if (c.close < ma10l && c.close < mid && prev.close >= mid && c.close < c.open) {
      return {
        type: 'M15 CSD (MA10 Low + BB Mid)',
        reasons: [`Close ${c.close.toFixed(2)} < MA10 Low ${ma10l.toFixed(2)}`, `Close < BB Mid ${mid.toFixed(2)} (CSD)`],
        quality: 10
      };
    }
    if (prev.high >= ma5h && c.close < prev.low && c.close < c.open) {
      return {
        type: 'M15 Re-entry MA5 High',
        reasons: [`Candle sebelumnya tolak MA5 High ${ma5h.toFixed(2)}`, 'Candle seterusnya konfirmasi bearish'],
        quality: 8
      };
    }
    if (c.high > ma5c && c.close < ma10c && c.close < c.open) {
      return {
        type: 'M15 MA Retest (high > MA5, close < MA10)',
        reasons: [`High ${c.high.toFixed(2)} > MA5 ${ma5c.toFixed(2)}`, `Close ${c.close.toFixed(2)} < MA10 ${ma10c.toFixed(2)}`],
        quality: 8
      };
    }
    if (prev.close >= mid && c.close < mid && c.close < c.open && bodyRatio(c) > 0.5 && c.open - c.close > a * 0.5) {
      return {
        type: 'M15 Momentum (body kuat tembus BB Mid)',
        reasons: [`Body ${Math.abs(c.close - c.open).toFixed(2)} > 0.5 x ATR ${a.toFixed(2)}`, `Close tembus BB Mid ${mid.toFixed(2)}`],
        quality: 9
      };
    }
  }
  return null;
}

function m5Trigger(p: Prepared, i: number, direction: Direction, preset: SnrPreset): TriggerResult | null {
  const c = p.candles[i];
  const prev = p.candles[i - 1];
  const a = p.atr14[i];
  if (!prev || a === null || i < 5) return null;

  if (direction === 'buy' && isBullEngulf(prev, c) && bodyRatio(c) > 0.35) {
    return {
      type: 'M5 Bullish engulfing',
      reasons: ['Engulfing dengan body dominan', 'Close lilin dikonfirmasi'],
      quality: 8
    };
  }
  if (direction === 'sell' && isBearEngulf(prev, c) && bodyRatio(c) > 0.35) {
    return {
      type: 'M5 Bearish engulfing',
      reasons: ['Engulfing dengan body dominan', 'Close lilin dikonfirmasi'],
      quality: 8
    };
  }
  const snr = findSnrBreakout(p, i, direction, preset);
  if (snr && bodyRatio(c) > 0.35) {
    return {
      type: snr.type,
      reasons: [...snr.reasons, `Wick ditapis: body ratio ${(bodyRatio(c) * 100).toFixed(0)}%`],
      quality: snr.quality,
      level: snr.level
    };
  }
  const trend = findTrendlineBreakout(p, i, direction, preset);
  if (trend && bodyRatio(c) > 0.35) {
    return {
      type: trend.type,
      reasons: [...trend.reasons, `Wick ditapis: body ratio ${(bodyRatio(c) * 100).toFixed(0)}%`],
      quality: trend.quality,
      level: trend.level
    };
  }
  return null;
}

export function detectTrigger(
  p: Prepared,
  i: number,
  tf: Timeframe,
  direction: Direction,
  preset: SnrPreset
): TriggerResult | null {
  return tf === 'M15' ? bbmaTrigger(p, i, direction) : m5Trigger(p, i, direction, preset);
}

export interface EngineConfig {
  mode: TradingMode;
  snrPreset: SnrPreset;
  meanReversion: boolean;
  slPips: number;
  /** Single TP in R multiples of SL (TP = SL × R). */
  tp1R: number;
  /** Manual fixed lot (no auto-lot by % risk). */
  manualLot: number;
  pipValuePerLot: number;
  /** Manual JustMarkets broker spread (pip) — used for the "spread tinggi" check. */
  spreadPips: number;
  /** Max broker spread threshold for signal approval (pip). */
  spreadLimitPips: number;
}

/**
 * Live engine config, aligned with the verified backtest setup:
 * Normal SNR (pivot 20 bars, buffer 0.50 × ATR), manual lot, single TP = 2R,
 * broker spread (not spot spread) for approval, no trailing/partial/BE.
 */
export function configFromSettings(s: Settings): EngineConfig {
  return {
    mode: s.mode,
    snrPreset: 'normal',
    meanReversion: s.h4MeanReversion,
    slPips: s.slPips,
    tp1R: s.tp1R,
    manualLot: s.manualLot,
    pipValuePerLot: s.pipValuePerLot,
    spreadPips: s.brokerSpreadPips,
    spreadLimitPips: s.spreadLimitPips
  };
}

export function triggerTimeframe(mode: TradingMode): Timeframe {
  return mode === 'intraday' ? 'M15' : 'M5';
}

const TF_SEC: Record<Timeframe, number> = { H4: 14400, H1: 3600, M15: 900, M5: 300 };

/**
 * Higher timeframe candle must be closed before the trigger candle closes.
 * Candle timestamps are open times, so a candle is closed at time + tf.
 */
function closedHigherIndex(candles: Candle[], tf: Timeframe, triggerClose: number): number {
  return indexAtOrBefore(candles, triggerClose - TF_SEC[tf]);
}

export interface Candidate {
  bias: Bias;
  biasReasons: string[];
  setup: Setup;
  trigger: TriggerResult;
  triggerIndex: number;
  direction: Direction;
  confidence: number;
}

/** Pattern lookup without context gating. Returns null when no aligned setup exists. */
export function findCandidate(
  h4: Prepared,
  h1: Prepared,
  trig: Prepared,
  triggerIndex: number,
  tf: Timeframe,
  cfg: EngineConfig
): Candidate | null {
  const c = trig.candles[triggerIndex];
  if (!c) return null;
  const triggerClose = c.time + TF_SEC[tf];
  const h4Idx = closedHigherIndex(h4.candles, 'H4', triggerClose);
  const h1Idx = closedHigherIndex(h1.candles, 'H1', triggerClose);
  if (h4Idx < 200 || h1Idx < 55) return null;

  const biasRes = h4Bias(h4, h4Idx);
  const setup = detectH1Setup(h1, h1Idx, biasRes.bias, cfg.snrPreset, cfg.meanReversion);
  if (!setup) return null;

  const trigger = detectTrigger(trig, triggerIndex, tf, setup.direction, cfg.snrPreset);
  if (!trigger) return null;

  const confidence = Math.min(
    95,
    Math.round(
      55 +
        (biasRes.bias === 'sideways' ? 2 : 18) +
        setup.quality +
        trigger.quality +
        (cfg.snrPreset === 'extra' ? 3 : cfg.snrPreset === 'low' ? -2 : 0)
    )
  );

  return {
    bias: biasRes.bias,
    biasReasons: biasRes.reasons,
    setup,
    trigger,
    triggerIndex,
    direction: setup.direction,
    confidence
  };
}

export interface LiveContext {
  quote: Quote | null;
  news: NewsStatus;
  session: SessionInfo;
  dataSource: string;
  now: number;
}

export interface MarketAnalysis {
  bias: Bias;
  biasReasons: string[];
  setup: string | null;
  trigger: string | null;
  direction: Direction | null;
  confidence: number | null;
  signal: Signal | null;
  suppressed: boolean;
  note: string;
  triggerIndex: number;
}

/**
 * Evaluate the current (closed) candles. No signal exists inside the sleeping
 * window or when the session is closed; the analysis says why.
 */
export function analyzeMarket(
  h4: Prepared,
  h1: Prepared,
  trig: Prepared,
  tf: Timeframe,
  cfg: EngineConfig,
  ctx: LiveContext
): MarketAnalysis {
  const empty: MarketAnalysis = {
    bias: 'sideways',
    biasReasons: [],
    setup: null,
    trigger: null,
    direction: null,
    confidence: null,
    signal: null,
    suppressed: false,
    note: '',
    triggerIndex: -1
  };
  const i = trig.candles.length - 1;
  if (i < 30) return { ...empty, note: 'Data belum cukup untuk analisis.' };

  const triggerClose = trig.candles[i].time + TF_SEC[tf];
  const h4Idx = closedHigherIndex(h4.candles, 'H4', triggerClose);
  const h1Idx = closedHigherIndex(h1.candles, 'H1', triggerClose);
  if (h4Idx < 0 || h1Idx < 0) return { ...empty, note: 'Data H4/H1 tidak sepadan dengan trigger TF.' };

  const biasRes = h4Bias(h4, h4Idx);
  const base = {
    ...empty,
    bias: biasRes.bias,
    biasReasons: biasRes.reasons,
    triggerIndex: i
  };

  if (ctx.session.status !== 'OPEN') {
    return {
      ...base,
      suppressed: true,
      note:
        ctx.session.status === 'SLEEPING_WINDOW'
          ? 'Isyarat disekat: sleeping window 23:00–08:00 MYT.'
          : 'Isyarat disekat: di luar trading hours 08:00–23:00 MYT.'
    };
  }

  const setup = detectH1Setup(h1, h1Idx, biasRes.bias, cfg.snrPreset, cfg.meanReversion);
  if (!setup) {
    return {
      ...base,
      note:
        biasRes.bias === 'sideways'
          ? 'H4 sideways — tiada trade (mean reversion off).'
          : `H4 ${biasRes.bias}, tetapi tiada setup H1 yang selari.`
    };
  }

  const trigger = detectTrigger(trig, i, tf, setup.direction, cfg.snrPreset);
  if (!trigger) {
    return {
      ...base,
      setup: setup.type,
      direction: setup.direction,
      note: `Setup H1 ${setup.type} menunggu trigger ${tf} yang selari.`
    };
  }

  const confidence = Math.min(
    95,
    Math.round(
      55 +
        (biasRes.bias === 'sideways' ? 2 : 18) +
        setup.quality +
        trigger.quality +
        (cfg.snrPreset === 'extra' ? 3 : cfg.snrPreset === 'low' ? -2 : 0)
    )
  );

  const c = trig.candles[i];
  const quote = ctx.quote;
  // Entry at the executable side of the spot quote; Last is used when bid/ask is absent.
  const entry = quote ? (setup.direction === 'buy' ? quote.ask ?? quote.last : quote.bid ?? quote.last) : c.close;
  // Single TP (closes the whole lot). No trailing, no partial exit, no automatic BE.
  const plan = buildPricePlan(setup.direction, entry, cfg.slPips, cfg.tp1R, cfg.tp1R);
  // Manual fixed lot from Settings (rounded to the 0.01 broker step, minimum 0.01).
  const lot = Math.max(0.01, Math.round((cfg.manualLot > 0 ? cfg.manualLot : 0.01) * 100) / 100);

  // Spread approval uses the manual JustMarkets broker spread, never the spot spread.
  const validity: ValidityCode[] = [];
  if (biasRes.bias === 'sideways' && !cfg.meanReversion) validity.push('H4_SIDEWAYS');
  if (cfg.spreadPips > cfg.spreadLimitPips) validity.push('SPREAD_TOO_WIDE');
  if (quote?.stale) validity.push('STALE_DATA');
  if (quote?.flatline) validity.push('FLATLINE');
  if (ctx.news.blackout) validity.push('NEWS_BLACKOUT');

  const slPips = Math.abs(entry - plan.sl) / PIP_SIZE;
  const tpPips = Math.abs(plan.tp1 - entry) / PIP_SIZE;
  const signal: Signal = {
    id: `${cfg.mode}-${tf}-${c.time}`,
    symbol: 'XAU/USD',
    mode: cfg.mode,
    timeframe: tf,
    bias_H4: biasRes.bias,
    setup_H1: setup.type,
    trigger_TF: trigger.type,
    direction: setup.direction,
    entry: round5(entry),
    SL: round5(plan.sl),
    TP1: round5(plan.tp1),
    lot,
    risk_amount: Number((lot * slPips * cfg.pipValuePerLot).toFixed(2)),
    rr_tp1: cfg.tp1R,
    confidence,
    reasons: [
      `H4 bias: ${biasRes.bias}`,
      `H1 setup: ${setup.type}`,
      `Trigger ${tf}: ${trigger.type}`,
      `SL ${slPips.toFixed(0)} pip · TP ${tpPips.toFixed(0)} pip (${cfg.tp1R}R, satu TP, tutup penuh) · lot manual ${lot.toFixed(2)}`,
      ...biasRes.reasons,
      ...setup.reasons,
      ...trigger.reasons,
      `Mode ${cfg.mode}: H4 → H1 → ${tf}`
    ],
    timestamp: ctx.now,
    data_source: ctx.dataSource,
    validity: validity.length === 0 ? 'VALID' : 'INVALID',
    validity_reasons: validity.length === 0 ? ['VALID'] : validity,
    news_status: ctx.news.state,
    session_status: ctx.session.status,
    spread_pips: cfg.spreadPips,
    setup_kind: tf === 'M15' ? 'bbma' : trigger.level !== undefined ? 'breakout' : 'other',
    breakout_level: trigger.level
  };

  return {
    ...base,
    setup: setup.type,
    trigger: trigger.type,
    direction: setup.direction,
    confidence,
    signal,
    note:
      signal.validity === 'VALID'
        ? 'Isyarat sah untuk manual entry.'
        : `Isyarat tidak sah: ${validity.join(', ')}`
  };
}

export function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

/** Format a signal as plain text for MT4/MT5 copy. */
export function signalToText(s: Signal): string {
  const pip = (a: number, b: number) => Math.abs(a - b) / PIP_SIZE;
  return [
    `XAU/USD ${s.direction.toUpperCase()}`,
    `Pair: XAU/USD | Arah: ${s.direction.toUpperCase()}`,
    `Entry: ${s.entry.toFixed(2)}`,
    `SL: ${s.SL.toFixed(2)} (${pip(s.entry, s.SL).toFixed(0)} pip)`,
    `TP: ${s.TP1.toFixed(2)} (${pip(s.entry, s.TP1).toFixed(0)} pip · ${s.rr_tp1}R · satu TP)`,
    `Lot manual: ${s.lot.toFixed(2)}`,
    `Mod: ${s.mode === 'intraday' ? 'Intraday (H4 → H1 → M15)' : 'Scalping (H4 → H1 → M5)'} | TF trigger: ${s.timeframe}`,
    `H4 bias: ${s.bias_H4} | H1 setup: ${s.setup_H1}`,
    `Trigger ${s.timeframe}: ${s.trigger_TF}`,
    `Broker spread (JustMarkets): ${s.spread_pips.toFixed(2)} pip`,
    `Status ${s.validity}${s.validity_reasons.length ? ' (' + s.validity_reasons.join(', ') + ')' : ''}`,
    `News ${s.news_status} | Confidence ${s.confidence}%`
  ].join('\n');
}
