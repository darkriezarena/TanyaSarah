import { PIP_SIZE } from './indicators';
import { findCandidate, h4Bias, indexAtOrBefore, prepare, type EngineConfig, type Prepared } from './engine';
import type {
  BacktestOptions,
  BacktestResult,
  Candle,
  Direction,
  EquityPoint,
  Metrics,
  Trade,
  TradingMode
} from './types';
import { TF_SECONDS } from './data';

export interface BacktestData {
  triggerCandles: Candle[];
  h1Candles: Candle[];
  h4Candles: Candle[];
  source: string;
  mode: TradingMode;
}

export interface SegmentResult {
  label: string;
  from: number;
  to: number;
  metrics: Metrics;
}

function computeMetrics(trades: Trade[], initialEquity: number, skipped: number, periodDays: number): Metrics {
  const finalEquity = trades.length > 0 ? trades[trades.length - 1].balanceAfter : initialEquity;
  const wins = trades.filter((t) => t.pnl > 0).length;
  const losses = trades.filter((t) => t.pnl < 0).length;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const returns = trades.map((t) => t.pnl / (t.balanceAfter - t.pnl));
  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const sd = returns.length > 1 ? Math.sqrt(returns.reduce((a, r) => a + (r - mean) ** 2, 0) / (returns.length - 1)) : 0;
  const perYear = periodDays > 0 ? trades.length / (periodDays / 365) : trades.length;
  const sharpe = sd > 0 ? (mean / sd) * Math.sqrt(Math.max(1, perYear)) : 0;

  let peak = initialEquity;
  let maxDD = 0;
  for (const t of trades) {
    peak = Math.max(peak, t.balanceAfter);
    const dd = peak > 0 ? ((peak - t.balanceAfter) / peak) * 100 : 0;
    maxDD = Math.max(maxDD, dd);
  }

  return {
    totalReturnPct: initialEquity > 0 ? ((finalEquity - initialEquity) / initialEquity) * 100 : 0,
    maxDrawdownPct: maxDD,
    winRate: trades.length ? (wins / trades.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    expectancy: trades.length ? trades.reduce((a, t) => a + t.pnl, 0) / trades.length : 0,
    sharpe,
    trades: trades.length,
    wins,
    losses,
    skippedSignals: skipped,
    finalEquity
  };
}

interface SimResult {
  trade: Trade | null;
  exitIndex: number;
}

function simulateTrade(
  trigger: Prepared,
  entryIndex: number,
  direction: Direction,
  options: BacktestOptions,
  equity: number,
  triggerTfSec: number,
  mode: TradingMode,
  confidence: number,
  id: number
): SimResult {
  const entryCandle = trigger.candles[entryIndex];
  if (!entryCandle) return { trade: null, exitIndex: entryIndex };

  // Manual fixed lot (round to broker step 0.01, minimum 0.01).
  const lot = Math.max(0.01, Math.round(options.lot * 100) / 100);
  if (!Number.isFinite(lot) || lot <= 0) return { trade: null, exitIndex: entryIndex };

  const sign = direction === 'buy' ? 1 : -1;
  const slip = options.slippagePips * PIP_SIZE;
  const entry = entryCandle.open + sign * slip;
  const slDist = options.slPips * PIP_SIZE;
  const sl = entry - sign * slDist;
  const tp1 = entry + sign * slDist * options.tp1R;
  const riskAmount = lot * options.slPips * options.pipValuePerLot;
  const cost = (options.spreadPips + options.slippagePips) * options.pipValuePerLot * lot + options.commissionPerLot * lot * 2;
  const maxBars = Math.round(86400 / triggerTfSec); // 24 hour time stop
  const trailStart = options.trailStartR * slDist;
  const beBuffer = options.beBufferPips * PIP_SIZE;

  let stop = sl;
  let best = entry;
  let exitPrice = 0;
  let exitReason: Trade['exitReason'] = 'END';
  let exitIndex = entryIndex;

  for (let j = entryIndex; j < trigger.candles.length; j++) {
    const c = trigger.candles[j];
    exitIndex = j;
    if (c.time - entryCandle.time > maxBars * triggerTfSec) {
      exitPrice = c.close;
      exitReason = 'TIME';
      break;
    }

    // Conservative order on the same candle: stop first, then TP, then move the trailing stop.
    const hitStop = direction === 'buy' ? c.low <= stop : c.high >= stop;
    const hitTp = direction === 'buy' ? c.high >= tp1 : c.low <= tp1;
    if (hitStop) {
      exitPrice = stop;
      exitReason = stop !== sl ? 'TRAIL' : 'SL';
      break;
    }
    if (hitTp) {
      exitPrice = tp1;
      exitReason = 'TP1';
      break;
    }

    if (options.trailing) {
      const favourable = direction === 'buy' ? c.high : c.low;
      best = direction === 'buy' ? Math.max(best, favourable) : Math.min(best, favourable);
      const move = (best - entry) * sign;
      if (move >= trailStart) {
        // Protected BE first, then 1R behind the best price reached. The stop never moves back.
        const be = entry + sign * beBuffer;
        const trail = best - sign * slDist;
        const candidate = direction === 'buy' ? Math.max(be, trail) : Math.min(be, trail);
        stop = direction === 'buy' ? Math.max(stop, candidate) : Math.min(stop, candidate);
      }
    }
  }

  if (exitPrice === 0) {
    const last = trigger.candles[trigger.candles.length - 1];
    exitPrice = last.close;
    exitReason = 'END';
    exitIndex = trigger.candles.length - 1;
  }

  // Single TP closes the whole lot.
  const pnl = lot * ((direction === 'buy' ? exitPrice - entry : entry - exitPrice) / PIP_SIZE) * options.pipValuePerLot - cost;
  const rMultiple = riskAmount > 0 ? pnl / riskAmount : 0;

  const trade: Trade = {
    id,
    direction,
    openedAt: entryCandle.time,
    closedAt: trigger.candles[exitIndex].time + triggerTfSec,
    entry: Math.round(entry * 100) / 100,
    exit: Math.round(exitPrice * 100) / 100,
    sl: Math.round(sl * 100) / 100,
    tp1: Math.round(tp1 * 100) / 100,
    lot,
    pnl: Math.round(pnl * 100) / 100,
    rMultiple: Math.round(rMultiple * 100) / 100,
    exitReason,
    balanceAfter: Math.round((equity + pnl) * 100) / 100,
    mode,
    confidence
  };
  return { trade, exitIndex };
}

function closeTime(candle: Candle, tfSec: number): number {
  return candle.time + tfSec;
}

function higherIdx(candles: Candle[], tfSec: number, cutoffBefore: number): number {
  return indexAtOrBefore(candles, cutoffBefore - tfSec);
}

export function runBacktest(data: BacktestData, options: BacktestOptions): BacktestResult {
  const triggerTfSec = TF_SECONDS[data.mode === 'intraday' ? 'M15' : 'M5'];
  const h4 = prepare(data.h4Candles, options.snrPreset);
  const h1 = prepare(data.h1Candles, options.snrPreset);
  const trig = prepare(data.triggerCandles, options.snrPreset);
  const cfg: EngineConfig = {
    mode: data.mode,
    snrPreset: options.snrPreset,
    meanReversion: options.h4MeanReversion,
    slPips: options.slPips,
    tp1R: options.tp1R,
    manualLot: options.lot,
    pipValuePerLot: options.pipValuePerLot,
    spreadPips: options.spreadPips,
    spreadLimitPips: 3.5
  };

  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];
  let equity = options.initialEquity;
  let skipped = 0;
  let tradeId = 1;

  const startIdx = Math.max(250, Math.round((200 * TF_SECONDS.H4) / triggerTfSec));
  let i = startIdx;
  // Optional date range: skip past warm-up, start at the chosen date and stop at the chosen end.
  if (options.fromSec !== undefined) {
    while (i < trig.candles.length && trig.candles[i].time < options.fromSec) i++;
  }
  const firstTradedIdx = Math.min(i, trig.candles.length - 1);
  const rangeEnd = options.toSec ?? Infinity;

  while (i < trig.candles.length - 2 && trig.candles[i].time < rangeEnd) {
    // Manual lot: stop opening trades once the account is gone.
    if (equity <= 0) break;
    const candle = trig.candles[i];
    const cutoff = closeTime(candle, triggerTfSec);
    const h4i = higherIdx(h4.candles, TF_SECONDS.H4, cutoff);
    const h1i = higherIdx(h1.candles, TF_SECONDS.H1, cutoff);
    if (h4i < 200 || h1i < 55) {
      i++;
      continue;
    }
    const biasRes = h4Bias(h4, h4i);
    if (biasRes.bias === 'sideways' && !options.h4MeanReversion) {
      i++;
      continue;
    }
    // Use the shared engine lookup at the trigger index.
    const candidate = findCandidate(h4, h1, trig, i, data.mode === 'intraday' ? 'M15' : 'M5', cfg);
    if (!candidate) {
      i++;
      continue;
    }
    const sim = simulateTrade(
      trig,
      i + 1,
      candidate.direction,
      options,
      equity,
      triggerTfSec,
      data.mode,
      candidate.confidence,
      tradeId
    );
    if (!sim.trade) {
      skipped++;
      i++;
      continue;
    }
    trades.push(sim.trade);
    equity = sim.trade.balanceAfter;
    equityCurve.push({ time: sim.trade.closedAt, value: equity });
    tradeId++;
    i = sim.exitIndex + 1;
  }

  let lastIncludedIdx = trig.candles.length - 1;
  while (lastIncludedIdx > 0 && trig.candles[lastIncludedIdx].time >= rangeEnd) lastIncludedIdx--;
  const first = trig.candles[firstTradedIdx] ?? trig.candles[0];
  const last = trig.candles[lastIncludedIdx];
  const periodDays = first && last ? (last.time - first.time) / 86400 : 0;
  const metrics = computeMetrics(trades, options.initialEquity, skipped, periodDays);
  if (equityCurve.length === 0) {
    equityCurve.push({ time: last?.time ?? Date.now() / 1000, value: options.initialEquity });
  }

  return {
    trades,
    metrics,
    equityCurve,
    coverage: {
      from: first?.time ?? 0,
      to: last?.time ?? 0,
      candles: data.triggerCandles.length,
      source: data.source
    },
    options
  };
}

/** Walk-forward: split the trigger series into equal segments and test each. */
export function runWalkForward(data: BacktestData, options: BacktestOptions, segments = 3): SegmentResult[] {
  const per = Math.floor(data.triggerCandles.length / segments);
  const out: SegmentResult[] = [];
  for (let s = 0; s < segments; s++) {
    const from = s * per;
    const to = s === segments - 1 ? data.triggerCandles.length : (s + 1) * per;
    const slice = data.triggerCandles.slice(from, to);
    if (slice.length < 100) continue;
    const needH1From = (from * TF_SECONDS[sizeTf(options.mode)]) / TF_SECONDS.H1;
    const h1Slice = data.h1Candles.slice(Math.max(0, Math.floor(needH1From) - 60));
    const needH4From = (from * TF_SECONDS[sizeTf(options.mode)]) / TF_SECONDS.H4;
    const h4Slice = data.h4Candles.slice(Math.max(0, Math.floor(needH4From) - 220));
    const res = runBacktest(
      {
        triggerCandles: slice,
        h1Candles: h1Slice,
        h4Candles: h4Slice,
        source: data.source,
        mode: data.mode
      },
      { ...options, walkForward: false, fromSec: undefined, toSec: undefined }
    );
    out.push({
      label: `Segmen ${s + 1}`,
      from: slice[0].time,
      to: slice[slice.length - 1].time,
      metrics: res.metrics
    });
  }
  return out;
}

function sizeTf(mode: TradingMode): 'M15' | 'M5' {
  return mode === 'intraday' ? 'M15' : 'M5';
}


export function tradesToCsv(trades: Trade[]): string {
  const head = 'id,direction,opened_at,closed_at,entry,exit,sl,tp1,lot,pnl,r_multiple,exit_reason,balance';
  const rows = trades.map((t) =>
    [
      t.id,
      t.direction,
      new Date(t.openedAt * 1000).toISOString(),
      new Date(t.closedAt * 1000).toISOString(),
      t.entry,
      t.exit,
      t.sl,
      t.tp1,
      t.lot,
      t.pnl,
      t.rMultiple,
      t.exitReason,
      t.balanceAfter
    ].join(',')
  );
  return [head, ...rows].join('\n');
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

