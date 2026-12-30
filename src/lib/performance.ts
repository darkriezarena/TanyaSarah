/**
 * Performance & expectancy tracking.
 *
 * Input is the Journal: closed-trade summary entries written by the trailing
 * SOP (kind === 'summary') carry `pnl` and `rMultiple`. Manual journal entries
 * with a PnL but no R multiple are included in money-based metrics and use an
 * estimated R when a risk amount is available.
 *
 *   Expectancy = (Win% × AvgWinR) − (Loss% × AvgLossR)
 */
import type { JournalEntry, Settings } from './types';
import { sessionInfo } from './time';

export interface PerfTrade {
  closedAt: number;
  pnl: number;
  r: number;
  riskAmount: number;
}

export interface YearlyReview {
  year: number;
  trades: number;
  winRate: number;
  returnPct: number;
  maxDrawdownPct: number;
  expectancyR: number;
  avgR: number;
  totalPnl: number;
}

export interface PerformanceReport {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  avgWinR: number;
  avgLossR: number;
  expectancyR: number;
  avgR: number;
  profitFactor: number;
  totalPnl: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  /** Return over the trailing 12 months (closed trades), %. */
  rolling12mReturnPct: number;
  rolling12mTrades: number;
  targetAnnualPct: number;
  /** Monthly reference range derived from the annual target (not a monthly quota). */
  monthlyRangePct: { low: number; high: number };
  targetHit: boolean;
  drawdownGuardPct: number;
  drawdownBreached: boolean;
  drawdownWarning: string | null;
  benchmarkPct: number | null;
  benchmarkSource: string;
  excessVsBenchmarkPct: number | null;
  /** Weekdays (Mon–Fri) with no closed trade — a discipline signal, not a failure. */
  noTradeDays: number;
  noTradeStreak: number;
  tradesToday: number;
  avgTradesPerDay: number;
  overTrading: boolean;
  overTradingWarning: string | null;
  fastTargetWarning: string | null;
  yearly: YearlyReview[];
}

export interface PerfOptions {
  equity: number;
  targetAnnualPct: number;
  drawdownGuardPct: number;
  /** Annual benchmark assumption used when no live S&P 500 value is available. */
  benchmarkAnnualPct: number;
  /** Live benchmark % over the same period (e.g. ^GSPC 12m return); null → assumption. */
  benchmarkPct?: number | null;
  benchmarkSource?: string;
  now?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Extract closed trades from the Journal (summary entries preferred). */
export function perfTradesFromJournal(entries: JournalEntry[]): PerfTrade[] {
  const out: PerfTrade[] = [];
  const summaries = entries.filter((e) => e.kind === 'summary' && typeof e.pnl === 'number');
  const seen = new Set<string>();
  for (const e of summaries) {
    const closedAt = e.closedAt ?? e.createdAt;
    if (e.tradeId) seen.add(e.tradeId);
    out.push({
      closedAt,
      pnl: e.pnl ?? 0,
      r: e.rMultiple ?? 0,
      riskAmount: e.riskAmount ?? Math.abs(e.pnl ?? 0)
    });
  }
  for (const e of entries) {
    if (e.kind === 'stage') continue;
    if (e.kind === 'summary') continue;
    if (typeof e.pnl !== 'number' || e.pnl === 0) continue;
    if (e.tradeId && seen.has(e.tradeId)) continue;
    // Manual entry: use stated R when present, otherwise derive from risk amount.
    const risk = e.riskAmount ?? 0;
    out.push({
      closedAt: e.createdAt,
      pnl: e.pnl,
      r: e.rMultiple ?? (risk > 0 ? e.pnl / risk : 0),
      riskAmount: risk > 0 ? risk : Math.abs(e.pnl)
    });
  }
  return out.sort((a, b) => a.closedAt - b.closedAt);
}

function weekdayCount(fromMs: number, toMs: number): number {
  if (toMs <= fromMs) return 0;
  let count = 0;
  const day = 86400_000;
  // Walk MYT calendar days using the same session helper as the rest of the app.
  let cursor = fromMs;
  let guard = 0;
  while (cursor <= toMs && guard < 5000) {
    const s = sessionInfo(cursor);
    const nextDay = new Date(cursor + day);
    // step to the same wall-clock time next day; weekend/weekday is what matters
    if (!s.isWeekend) count++;
    cursor = nextDay.getTime();
    guard++;
  }
  return count;
}

/** Distinct MYT dates (YYYY-MM-DD) of closed trades. */
function mytDates(trades: PerfTrade[]): Set<string> {
  const dates = new Set<string>();
  for (const t of trades) {
    dates.add(new Date(t.closedAt + 8 * 3600_000).toISOString().slice(0, 10));
  }
  return dates;
}

function maxDrawdown(pnls: number[], startingEquity: number): number {
  let equity = startingEquity;
  let peak = startingEquity;
  let maxDd = 0;
  for (const pnl of pnls) {
    equity += pnl;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDd = Math.max(maxDd, ((peak - equity) / peak) * 100);
  }
  return maxDd;
}

export function computePerformance(entries: JournalEntry[], opts: PerfOptions): PerformanceReport {
  const now = opts.now ?? Date.now();
  const trades = perfTradesFromJournal(entries);
  const pnls = trades.map((t) => t.pnl);
  const totalPnl = pnls.reduce((a, b) => a + b, 0);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.pnl, 0));
  const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
  const lossRate = trades.length ? (losses.length / trades.length) * 100 : 0;
  const avgWinR = wins.length ? wins.reduce((a, t) => a + t.r, 0) / wins.length : 0;
  const avgLossR = losses.length ? Math.abs(losses.reduce((a, t) => a + t.r, 0) / losses.length) : 0;
  const expectancyR = (winRate / 100) * avgWinR - (lossRate / 100) * avgLossR;
  const avgR = trades.length ? trades.reduce((a, t) => a + t.r, 0) / trades.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

  const startingEquity = Math.max(0, opts.equity - totalPnl);
  const totalReturnPct = startingEquity > 0 ? (totalPnl / startingEquity) * 100 : 0;
  const maxDrawdownPct = maxDrawdown(pnls, startingEquity > 0 ? startingEquity : opts.equity);

  const yearAgo = now - 365 * 86400_000;
  const rolling = trades.filter((t) => t.closedAt >= yearAgo);
  const rollingPnl = rolling.reduce((a, t) => a + t.pnl, 0);
  const rollingBase = startingEquity + trades.filter((t) => t.closedAt < yearAgo).reduce((a, t) => a + t.pnl, 0);
  const rolling12mReturnPct = rollingBase > 0 ? (rollingPnl / rollingBase) * 100 : 0;

  const monthlyLow = opts.targetAnnualPct / 12;
  const monthlyHigh = Math.max(monthlyLow, monthlyLow * 2.4);

  const drawdownBreached = maxDrawdownPct > opts.drawdownGuardPct;
  const drawdownWarning = drawdownBreached
    ? `Drawdown ${maxDrawdownPct.toFixed(1)}% melebihi had ${opts.drawdownGuardPct}%. Cadangan: turunkan risiko ke 0.5% atau berhenti dan buat review.`
    : null;

  // No-trade days: weekdays in the last 30 days (or since the first trade if newer) without a closed trade.
  const firstTrade = trades[0]?.closedAt ?? now;
  const windowStart = Math.max(now - 30 * 86400_000, firstTrade);
  const tradeDates = mytDates(trades);
  let noTradeDays = 0;
  for (let i = 0; i < 30; i++) {
    const dayMs = now - i * 86400_000;
    if (dayMs < windowStart) break;
    const info = sessionInfo(dayMs);
    if (info.isWeekend) continue;
    const key = new Date(dayMs + 8 * 3600_000).toISOString().slice(0, 10);
    if (!tradeDates.has(key)) noTradeDays++;
  }
  // Current streak of weekdays with no closed trades (today counts only after the session ends? count today always).
  let noTradeStreak = 0;
  for (let i = 0; i < 60; i++) {
    const dayMs = now - i * 86400_000;
    const info = sessionInfo(dayMs);
    if (info.isWeekend) continue;
    const key = new Date(dayMs + 8 * 3600_000).toISOString().slice(0, 10);
    if (tradeDates.has(key)) break;
    noTradeStreak++;
  }

  const todayKey = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
  const tradesToday = trades.filter((t) => new Date(t.closedAt + 8 * 3600_000).toISOString().slice(0, 10) === todayKey).length;
  const activeDays = Math.max(1, weekdayCount(windowStart, now));
  const avgTradesPerDay = trades.length / Math.max(1, Math.max(activeDays, weekdayCount(firstTrade, now)));
  const overTrading = tradesToday > 0 && (tradesToday >= 4 || tradesToday > Math.max(2, avgTradesPerDay * 2));
  const overTradingWarning = overTrading
    ? `Over-trading: ${tradesToday} trade ditutup hari ini berbanding purata ${avgTradesPerDay.toFixed(1)}/hari. Berhenti dan review.`
    : null;

  // Fast target: annual target reached in under 6 months of history.
  const monthsOfHistory = trades.length > 0 ? (now - firstTrade) / (30 * 86400_000) : 0;
  const fastTargetWarning =
    trades.length > 0 && monthsOfHistory >= 0.5 && monthsOfHistory < 6 && totalReturnPct >= opts.targetAnnualPct
      ? `Sasaran tahunan ${opts.targetAnnualPct}% dicapai dalam ${monthsOfHistory.toFixed(1)} bulan. Jangan tingkatkan risiko kerana ini — sasaran ialah rolling 12 bulan.`
      : null;

  const benchmarkPct =
    opts.benchmarkPct !== undefined && opts.benchmarkPct !== null
      ? opts.benchmarkPct
      : (() => {
          // Fallback: annual assumption pro-rated over the trade history (max 12 months).
          const days = Math.min(365, monthsOfHistory * 30);
          if (days <= 0) return 0;
          return ((1 + opts.benchmarkAnnualPct / 100) ** (days / 365) - 1) * 100;
        })();
  const benchmarkSource =
    opts.benchmarkSource ?? (opts.benchmarkPct !== undefined && opts.benchmarkPct !== null ? 'live' : `andaian ${opts.benchmarkAnnualPct}%/tahun`);
  const excessVsBenchmarkPct = trades.length > 0 ? rolling12mReturnPct - benchmarkPct : null;

  // Yearly review (MYT calendar year).
  const byYear = new Map<number, PerfTrade[]>();
  for (const t of trades) {
    const y = Number(new Date(t.closedAt + 8 * 3600_000).toISOString().slice(0, 4));
    const list = byYear.get(y) ?? [];
    list.push(t);
    byYear.set(y, list);
  }
  const yearly: YearlyReview[] = [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, list]) => {
      const ypnl = list.reduce((a, t) => a + t.pnl, 0);
      const ywins = list.filter((t) => t.pnl > 0).length;
      const ylosses = list.filter((t) => t.pnl < 0).length;
      const ywr = list.length ? ywins / list.length : 0;
      const yAvgWinR = ywins ? list.filter((t) => t.pnl > 0).reduce((a, t) => a + t.r, 0) / ywins : 0;
      const yAvgLossR = ylosses ? Math.abs(list.filter((t) => t.pnl < 0).reduce((a, t) => a + t.r, 0) / ylosses) : 0;
      // Approximate the year's starting equity by rolling back the trades that came after it.
      const after = trades.filter((t) => t.closedAt > list[list.length - 1].closedAt).reduce((a, t) => a + t.pnl, 0);
      const yearStartEquity = Math.max(1, opts.equity - after - ypnl);
      return {
        year,
        trades: list.length,
        winRate: ywr * 100,
        returnPct: (ypnl / yearStartEquity) * 100,
        maxDrawdownPct: maxDrawdown(list.map((t) => t.pnl), yearStartEquity),
        expectancyR: ywr * yAvgWinR - (1 - ywr) * yAvgLossR,
        avgR: list.reduce((a, t) => a + t.r, 0) / list.length,
        totalPnl: ypnl
      };
    });

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate,
    avgWinR,
    avgLossR,
    expectancyR: round2(expectancyR),
    avgR: round2(avgR),
    profitFactor,
    totalPnl: round2(totalPnl),
    totalReturnPct: round2(totalReturnPct),
    maxDrawdownPct: round2(maxDrawdownPct),
    rolling12mReturnPct: round2(rolling12mReturnPct),
    rolling12mTrades: rolling.length,
    targetAnnualPct: opts.targetAnnualPct,
    monthlyRangePct: { low: round2(monthlyLow), high: round2(monthlyHigh) },
    targetHit: rolling12mReturnPct >= opts.targetAnnualPct,
    drawdownGuardPct: opts.drawdownGuardPct,
    drawdownBreached,
    drawdownWarning,
    benchmarkPct: round2(benchmarkPct),
    benchmarkSource,
    excessVsBenchmarkPct: excessVsBenchmarkPct === null ? null : round2(excessVsBenchmarkPct),
    noTradeDays,
    noTradeStreak,
    tradesToday,
    avgTradesPerDay: round2(avgTradesPerDay),
    overTrading,
    overTradingWarning,
    fastTargetWarning,
    yearly
  };
}

export function performanceFromSettings(entries: JournalEntry[], settings: Settings, extra: Partial<PerfOptions> = {}): PerformanceReport {
  return computePerformance(entries, {
    equity: settings.accountEquity,
    targetAnnualPct: settings.targetAnnualPct,
    drawdownGuardPct: settings.drawdownGuardPct,
    benchmarkAnnualPct: settings.benchmarkAnnualPct,
    ...extra
  });
}
