import type { BacktestResult, Trade } from './types';
import type { SegmentResult } from './backtest';

export type ReportTone = 'good' | 'warn' | 'bad' | 'info';

export interface ReportFinding {
  tone: ReportTone;
  text: string;
}

export interface PeriodRow {
  label: string;
  trades: number;
  wins: number;
  winRate: number;
  pnl: number;
}

export interface DirectionStats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  /** Sum of winning trades (USD). */
  grossProfit: number;
  /** Sum of losing trades (USD, positive number). */
  grossLoss: number;
  pnl: number;
}

export interface ExitStat {
  key: Trade['exitReason'];
  label: string;
  description: string;
  count: number;
  pct: number;
  pnl: number;
}

export interface BacktestReport {
  days: number;
  tradesPerMonth: number;
  buy: DirectionStats;
  sell: DirectionStats;
  exits: ExitStat[];
  avgWinR: number;
  avgLossR: number;
  payoff: number;
  maxConsecWins: number;
  maxConsecLosses: number;
  bestTrade: Trade | null;
  worstTrade: Trade | null;
  costPerTrade: number;
  estimatedCost: number;
  periodUnit: 'bulan' | 'tahun';
  rows: PeriodRow[];
  findings: ReportFinding[];
  verdict: { label: string; tone: ReportTone };
}

const EXIT_ORDER: Array<{ key: Trade['exitReason']; label: string; description: string }> = [
  {
    key: 'TP1',
    label: 'TP (Take Profit)',
    description: 'Harga capai TP. Trade ditutup untung penuh (TP = SL × R).'
  },
  {
    key: 'TRAIL',
    label: 'Trail SL',
    description: 'Kena trailing stop (hanya bila Trailing ON). SL sudah bergerak ke BE atau ikut harga; biasanya untung kecil atau impas.'
  },
  {
    key: 'SL',
    label: 'SL (Stop Loss)',
    description: 'Harga capai SL asal. Trade ditutup rugi.'
  },
  {
    key: 'TIME',
    label: 'Time stop',
    description: 'Trade sudah buka 24 jam dan harga belum capai TP atau SL. Trade ditutup pada harga close; boleh untung atau rugi kecil.'
  },
  {
    key: 'END',
    label: 'Hujung data',
    description: 'Backtest tamat ketika trade masih terbuka. Trade ditutup pada harga close terakhir.'
  }
];

/** MYT (UTC+8) month or year label for a unix-seconds timestamp. */
function mytBucket(unixSec: number, unit: 'bulan' | 'tahun'): string {
  const iso = new Date((unixSec + 8 * 3600) * 1000).toISOString();
  return unit === 'bulan' ? iso.slice(0, 7) : iso.slice(0, 4);
}

function directionStats(trades: Trade[]): DirectionStats {
  const winners = trades.filter((t) => t.pnl > 0);
  const losers = trades.filter((t) => t.pnl < 0);
  const grossProfit = winners.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losers.reduce((a, t) => a + t.pnl, 0));
  return {
    trades: trades.length,
    wins: winners.length,
    losses: losers.length,
    winRate: trades.length ? (winners.length / trades.length) * 100 : 0,
    grossProfit,
    grossLoss,
    pnl: trades.reduce((a, t) => a + t.pnl, 0)
  };
}

function directionLine(name: 'BUY' | 'SELL', kind: 'long' | 'short', s: DirectionStats): string {
  return `${name} (${kind}) ${s.trades} trade: ${s.wins} menang / ${s.losses} kalah (WR ${s.winRate.toFixed(1)}%), untung kasar +$${s.grossProfit.toFixed(2)}, rugi kasar −$${s.grossLoss.toFixed(2)}, bersih ${s.pnl >= 0 ? '+' : '−'}$${Math.abs(s.pnl).toFixed(2)}.`;
}

function streaks(trades: Trade[]): { maxWins: number; maxLosses: number } {
  let curW = 0;
  let curL = 0;
  let maxW = 0;
  let maxL = 0;
  for (const t of trades) {
    if (t.pnl > 0) {
      curW++;
      curL = 0;
      maxW = Math.max(maxW, curW);
    } else if (t.pnl < 0) {
      curL++;
      curW = 0;
      maxL = Math.max(maxL, curL);
    }
  }
  return { maxWins: maxW, maxLosses: maxL };
}

/**
 * Automatic analysis report for a finished backtest: summary metrics, exit
 * distribution, period breakdown (monthly or yearly) and plain-language findings.
 */
export function analyzeBacktest(result: BacktestResult, segments: SegmentResult[] = []): BacktestReport {
  const { trades, metrics, options, coverage } = result;
  const days = Math.max(0, (coverage.to - coverage.from) / 86400);
  const months = Math.max(days / 30.44, 1);

  const buys = trades.filter((t) => t.direction === 'buy');
  const sells = trades.filter((t) => t.direction === 'sell');
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const avgWinR = wins.length ? wins.reduce((a, t) => a + t.rMultiple, 0) / wins.length : 0;
  const avgLossR = losses.length ? Math.abs(losses.reduce((a, t) => a + t.rMultiple, 0) / losses.length) : 0;
  const payoff = avgLossR > 0 ? avgWinR / avgLossR : avgWinR > 0 ? Infinity : 0;
  const st = streaks(trades);

  const exits: ExitStat[] = EXIT_ORDER.map(({ key, label, description }) => {
    const list = trades.filter((t) => t.exitReason === key);
    return {
      key,
      label,
      description,
      count: list.length,
      pct: trades.length ? (list.length / trades.length) * 100 : 0,
      pnl: list.reduce((a, t) => a + t.pnl, 0)
    };
  });

  const periodUnit: 'bulan' | 'tahun' = days > 540 ? 'tahun' : 'bulan';
  const bucketMap = new Map<string, Trade[]>();
  for (const t of trades) {
    const k = mytBucket(t.closedAt, periodUnit);
    const arr = bucketMap.get(k) ?? [];
    arr.push(t);
    bucketMap.set(k, arr);
  }
  const rows: PeriodRow[] = [...bucketMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, list]) => {
      const w = list.filter((t) => t.pnl > 0).length;
      return {
        label,
        trades: list.length,
        wins: w,
        winRate: list.length ? (w / list.length) * 100 : 0,
        pnl: list.reduce((a, t) => a + t.pnl, 0)
      };
    });

  let bestTrade: Trade | null = null;
  let worstTrade: Trade | null = null;
  for (const t of trades) {
    if (!bestTrade || t.pnl > bestTrade.pnl) bestTrade = t;
    if (!worstTrade || t.pnl < worstTrade.pnl) worstTrade = t;
  }

  const costPerTrade =
    (options.spreadPips + options.slippagePips) * options.pipValuePerLot * options.lot + options.commissionPerLot * options.lot * 2;
  const estimatedCost = costPerTrade * trades.length;

  const findings: ReportFinding[] = [];

  if (/demo/i.test(coverage.source)) {
    findings.push({ tone: 'warn', text: 'Data demo sintetik digunakan — keputusan bukan daripada harga sebenar.' });
  }
  if (trades.length === 0) {
    findings.push({ tone: 'bad', text: 'Tiada trade dijana dalam julat ini. Cuba julat lebih panjang, mod lain atau preset SNR lain.' });
  } else if (trades.length < 30) {
    findings.push({
      tone: 'warn',
      text: `Sampel kecil: hanya ${trades.length} trade. Keputusan belum cukup kukuh untuk membuat kesimpulan.`
    });
  } else {
    findings.push({
      tone: 'info',
      text: `Sampel ${trades.length} trade dalam ${days.toFixed(0)} hari (±${(trades.length / months).toFixed(1)} trade sebulan) — ${trades.length >= 100 ? 'saiz sampel baik' : 'saiz sampel sederhana'}.`
    });
  }

  if (trades.length > 0) {
    if (metrics.expectancy > 0 && metrics.profitFactor >= 1.3) {
      findings.push({
        tone: 'good',
        text: `Expectancy positif (${metrics.expectancy >= 0 ? '+' : ''}$${metrics.expectancy.toFixed(2)}/trade) dengan profit factor ${Number.isFinite(metrics.profitFactor) ? metrics.profitFactor.toFixed(2) : '∞'} — sistem menunjukkan kelebihan.`
      });
    } else if (metrics.expectancy > 0 && metrics.profitFactor > 1) {
      findings.push({
        tone: 'warn',
        text: `Expectancy positif tetapi nipis (PF ${metrics.profitFactor.toFixed(2)}). Kos spread/slippage boleh memadam kelebihan ini.`
      });
    } else {
      findings.push({
        tone: 'bad',
        text: `Expectancy negatif ($${metrics.expectancy.toFixed(2)}/trade) dan PF ${Number.isFinite(metrics.profitFactor) ? metrics.profitFactor.toFixed(2) : '∞'} — julat/parameter ini rugi.`
      });
    }

    findings.push({
      tone: 'info',
      text: `Purata menang +${avgWinR.toFixed(2)}R, purata kalah −${avgLossR.toFixed(2)}R, nisbah payoff ${Number.isFinite(payoff) ? payoff.toFixed(2) : '∞'} : 1. Win rate ${metrics.winRate.toFixed(1)}% (${metrics.wins}W / ${metrics.losses}L).`
    });

    if (metrics.winRate < 40 && !(payoff >= 2)) {
      findings.push({
        tone: 'warn',
        text: 'Win rate rendah tanpa payoff tinggi. Setiap kerugian perlu dikawal; pastikan SL dipatuhi.',
      });
    }
    if (metrics.maxDrawdownPct > 30) {
      findings.push({
        tone: 'bad',
        text: `Max drawdown ${metrics.maxDrawdownPct.toFixed(1)}% melebihi had 30%. Turunkan lot atau hentikan sistem ini sebelum guna akaun sebenar.`
      });
    } else if (metrics.maxDrawdownPct > 15) {
      findings.push({
        tone: 'warn',
        text: `Max drawdown ${metrics.maxDrawdownPct.toFixed(1)}% melebihi garis panduan 15%. Pertimbangkan lot lebih kecil (sekarang ${options.lot}).`
      });
    } else {
      findings.push({ tone: 'good', text: `Max drawdown ${metrics.maxDrawdownPct.toFixed(1)}% berada dalam had 15%.` });
    }

    if (st.maxLosses >= 5) {
      findings.push({ tone: 'warn', text: `Rentetan kalah terpanjang: ${st.maxLosses} trade berturut-turut (rentetan menang terpanjang: ${st.maxWins}).` });
    } else {
      findings.push({ tone: 'info', text: `Rentetan: ${st.maxWins} menang / ${st.maxLosses} kalah berturut-turut.` });
    }

    const buyStats = directionStats(buys);
    const sellStats = directionStats(sells);
    findings.push({
      tone: 'info',
      text: `${directionLine('BUY', 'long', buyStats)} ${directionLine('SELL', 'short', sellStats)}`
    });
    if (buyStats.trades >= 5 && sellStats.trades >= 5) {
      if (buyStats.pnl < 0 && buyStats.trades >= sellStats.trades * 0.4) {
        findings.push({ tone: 'warn', text: 'Arah BUY menyumbang kerugian. Semak sama ada bias bullish H4 terlalu longgar.' });
      }
      if (sellStats.pnl < 0 && sellStats.trades >= buyStats.trades * 0.4) {
        findings.push({ tone: 'warn', text: 'Arah SELL menyumbang kerugian. Semak sama ada bias bearish H4 terlalu longgar.' });
      }
    }

    const tpCount = exits.find((e) => e.key === 'TP1')?.count ?? 0;
    const trailCount = exits.find((e) => e.key === 'TRAIL')?.count ?? 0;
    if (options.trailing) {
      findings.push({
        tone: 'info',
        text: `Trailing ON: ${tpCount} trade kena TP dan ${trailCount} trade keluar di Trail SL (${trades.length ? (((tpCount + trailCount) / trades.length) * 100).toFixed(0) : 0}% keseluruhan). Bandingkan dengan trailing OFF untuk lihat kesan sebenar.`
      });
    } else {
      findings.push({
        tone: 'info',
        text: `Trailing OFF: ${tpCount} trade kena TP dan ${exits.find((e) => e.key === 'SL')?.count ?? 0} kena SL — sama seperti isyarat live.`
      });
    }

    if (bestTrade && worstTrade) {
      findings.push({
        tone: 'info',
        text: `Trade terbaik +$${bestTrade.pnl.toFixed(2)} (${bestTrade.direction.toUpperCase()}, ${bestTrade.rMultiple.toFixed(2)}R) · trade terburuk −$${Math.abs(worstTrade.pnl).toFixed(2)} (${worstTrade.direction.toUpperCase()}, ${worstTrade.rMultiple.toFixed(2)}R).`
      });
    }

    findings.push({
      tone: 'info',
      text: `Anggaran kos dagangan (spread ${options.spreadPips} pip + slippage ${options.slippagePips} pip + komisen): $${costPerTrade.toFixed(2)}/trade × ${trades.length} = $${estimatedCost.toFixed(2)}. Untung bersih selepas kos: $${(metrics.finalEquity - options.initialEquity).toFixed(2)}.`
    });
  }

  if (segments.length > 0) {
    const losing = segments.filter((s) => s.metrics.totalReturnPct < 0).length;
    if (losing === 0) {
      findings.push({ tone: 'good', text: `Walk-forward: semua ${segments.length} segmen untung — prestasi konsisten merentas tempoh.` });
    } else if (losing === segments.length) {
      findings.push({ tone: 'bad', text: `Walk-forward: semua ${segments.length} segmen rugi.` });
    } else {
      findings.push({
        tone: 'warn',
        text: `Walk-forward: ${losing} daripada ${segments.length} segmen rugi — prestasi tidak seragam merentas tempoh.`
      });
    }
  }

  let verdict: BacktestReport['verdict'];
  if (trades.length === 0) {
    verdict = { label: 'Tiada trade', tone: 'info' };
  } else if (trades.length < 30) {
    verdict = { label: 'Sampel tidak mencukupi', tone: 'warn' };
  } else if (metrics.profitFactor <= 1 || metrics.expectancy <= 0) {
    verdict = { label: 'Tiada kelebihan — jangan guna akaun sebenar', tone: 'bad' };
  } else if (metrics.profitFactor >= 1.3 && metrics.maxDrawdownPct <= 15 && (segments.length === 0 || segments.every((s) => s.metrics.totalReturnPct >= 0))) {
    verdict = { label: 'Kelebihan konsisten — layak diteruskan ke ujian demo', tone: 'good' };
  } else {
    verdict = { label: 'Kelebihan sederhana — uji julat lain dan walk-forward dahulu', tone: 'warn' };
  }

  return {
    days,
    tradesPerMonth: trades.length / months,
    buy: directionStats(buys),
    sell: directionStats(sells),
    exits,
    avgWinR,
    avgLossR,
    payoff,
    maxConsecWins: st.maxWins,
    maxConsecLosses: st.maxLosses,
    bestTrade,
    worstTrade,
    costPerTrade,
    estimatedCost,
    periodUnit,
    rows,
    findings,
    verdict
  };
}
