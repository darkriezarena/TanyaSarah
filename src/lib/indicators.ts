import type { Candle } from './types';

export const PIP_SIZE = 0.1; // XAU/USD: 1 pip = 0.10 price move

export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function atr(candles: Candle[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const trs: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  out[period] = sum / period;
  for (let i = period + 1; i < candles.length; i++) {
    out[i] = ((out[i - 1] as number) * (period - 1) + trs[i]) / period;
  }
  return out;
}

export interface Bollinger {
  middle: number | null;
  upper: number | null;
  lower: number | null;
  widthPct: number | null;
}

export function bollinger(candles: Candle[], period = 20, mult = 2): Bollinger[] {
  const closes = candles.map((c) => c.close);
  const mid = sma(closes, period);
  const out: Bollinger[] = [];
  for (let i = 0; i < candles.length; i++) {
    const m = mid[i];
    if (m === null) {
      out.push({ middle: null, upper: null, lower: null, widthPct: null });
      continue;
    }
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) variance += (closes[j] - m) ** 2;
    const sd = Math.sqrt(variance / period);
    out.push({
      middle: m,
      upper: m + mult * sd,
      lower: m - mult * sd,
      widthPct: m === 0 ? null : ((2 * mult * sd) / m) * 100
    });
  }
  return out;
}

export interface AdxResult {
  adx: number | null;
  plusDi: number | null;
  minusDi: number | null;
}

/** Wilder's ADX with +DI / -DI. */
export function adx(candles: Candle[], period = 14): AdxResult[] {
  const n = candles.length;
  const out: AdxResult[] = Array.from({ length: n }, () => ({ adx: null, plusDi: null, minusDi: null }));
  if (n < period * 2 + 1) return out;

  const tr: number[] = [0];
  const plusDm: number[] = [0];
  const minusDm: number[] = [0];
  for (let i = 1; i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }

  let trS = 0;
  let plusS = 0;
  let minusS = 0;
  for (let i = 1; i <= period; i++) {
    trS += tr[i];
    plusS += plusDm[i];
    minusS += minusDm[i];
  }

  const dxValues: number[] = [];
  let adxValue: number | null = null;

  for (let i = period; i < n; i++) {
    if (i > period) {
      trS = trS - trS / period + tr[i];
      plusS = plusS - plusS / period + plusDm[i];
      minusS = minusS - minusS / period + minusDm[i];
    }
    if (trS <= 0) continue;
    const pdi = (plusS / trS) * 100;
    const mdi = (minusS / trS) * 100;
    const dx = pdi + mdi === 0 ? 0 : (Math.abs(pdi - mdi) / (pdi + mdi)) * 100;
    dxValues.push(dx);

    if (adxValue === null) {
      if (dxValues.length === period) {
        adxValue = dxValues.reduce((a, b) => a + b, 0) / period;
      }
    } else {
      adxValue = (adxValue * (period - 1) + dx) / period;
    }
    out[i] = { adx: adxValue, plusDi: pdi, minusDi: mdi };
  }
  return out;
}

export interface Pivot {
  index: number;
  time: number;
  price: number;
  confirmedAt: number; // candle index where pivot is confirmed (index + right)
}

export function findPivots(candles: Candle[], left: number, right: number): { highs: Pivot[]; lows: Pivot[] } {
  const highs: Pivot[] = [];
  const lows: Pivot[] = [];
  for (let i = left; i < candles.length - right; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) isHigh = false;
      if (candles[j].low <= candles[i].low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, time: candles[i].time, price: candles[i].high, confirmedAt: i + right });
    if (isLow) lows.push({ index: i, time: candles[i].time, price: candles[i].low, confirmedAt: i + right });
  }
  return { highs, lows };
}

/** Latest pivot confirmed at or before candle index i. */
export function lastConfirmed(pivots: Pivot[], i: number): Pivot | null {
  for (let k = pivots.length - 1; k >= 0; k--) {
    if (pivots[k].confirmedAt <= i) return pivots[k];
  }
  return null;
}

export function recentConfirmed(pivots: Pivot[], i: number, count: number): Pivot[] {
  const out: Pivot[] = [];
  for (let k = pivots.length - 1; k >= 0 && out.length < count; k--) {
    if (pivots[k].confirmedAt <= i) out.unshift(pivots[k]);
  }
  return out;
}

export function bodyRatio(c: Candle): number {
  const range = c.high - c.low;
  return range === 0 ? 0 : Math.abs(c.close - c.open) / range;
}

export function isBullEngulf(prev: Candle, cur: Candle): boolean {
  return (
    cur.close > cur.open &&
    prev.close < prev.open &&
    cur.open <= prev.close &&
    cur.close >= prev.open &&
    cur.close > prev.open
  );
}

export function isBearEngulf(prev: Candle, cur: Candle): boolean {
  return (
    cur.close < cur.open &&
    prev.close > prev.open &&
    cur.open >= prev.close &&
    cur.close <= prev.open &&
    cur.close < prev.open
  );
}
