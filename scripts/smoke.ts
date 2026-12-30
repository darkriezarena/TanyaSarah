import { calcLot } from '../src/lib/risk';
import { generateDemoCandles, demoNews } from '../src/lib/demo';
import { resample, TF_SECONDS } from '../src/lib/data';
import { runBacktest } from '../src/lib/backtest';
import { newsStatus } from '../src/lib/news';
import { sessionInfo } from '../src/lib/time';
import type { BacktestOptions, NewsEvent } from '../src/lib/types';

console.log('--- Lot table (pip value $10) ---');
for (const equity of [100, 10000]) {
  for (const slPips of [20, 30]) {
    const r = calcLot({ equity, riskPct: 1, slPips, pipValuePerLot: 10 });
    console.log(`equity ${equity} SL ${slPips}: raw ${r.rawLot.toFixed(4)} lot ${r.lot.toFixed(2)} valid ${r.valid}`);
  }
}

console.log('--- Session ---');
// 2026-12-29 is a Tuesday
console.log('12:00 MYT Tue:', sessionInfo(Date.UTC(2026, 11, 29, 4, 0)).status);
console.log('23:30 MYT Tue:', sessionInfo(Date.UTC(2026, 11, 29, 15, 30)).status);
console.log('07:30 MYT Tue:', sessionInfo(Date.UTC(2026, 11, 28, 23, 30)).status);
console.log('12:00 MYT Sat:', sessionInfo(Date.UTC(2026, 11, 26, 4, 0)).status);

console.log('--- News ---');
const now = Date.now();
const ev = (minFromNow: number, impact: 'high' | 'medium'): NewsEvent => ({
  id: String(minFromNow),
  title: impact === 'high' ? 'NFP' : 'Claims',
  country: 'USD',
  impact,
  date: new Date(now + minFromNow * 60000).toISOString()
});
for (const [label, events] of [
  ['high in 20m', [ev(20, 'high')]],
  ['high in 45m', [ev(45, 'high')]],
  ['medium in 20m', [ev(20, 'medium')]],
  ['high in 3h', [ev(180, 'high')]],
  ['none', []]
] as [string, NewsEvent[]][]) {
  const s = newsStatus(events, now, true);
  console.log(label, '=>', s.state, '|', s.label);
}
const off = newsStatus([ev(5, 'high')], now, false);
console.log('filter off =>', off.state);
console.log('demo news count:', demoNews().length);

console.log('--- Backtest (demo 15m, 730 days) ---');
const t0 = Date.now();
const trigger = generateDemoCandles(900, 760, 77);
const h1 = resample(trigger, TF_SECONDS.H1);
const h4 = resample(trigger, TF_SECONDS.H4);
const options: BacktestOptions = {
  days: 730,
  initialEquity: 10000,
  lot: 0.5,
  slPips: 20,
  tp1R: 1.5,
  spreadPips: 1.8,
  slippagePips: 0.3,
  commissionPerLot: 0,
  pipValuePerLot: 10,
  mode: 'intraday',
  snrPreset: 'normal',
  h4MeanReversion: false,
  walkForward: false,
  useSeedDemo: true,
  trailing: false,
  trailStartR: 1,
  beBufferPips: 6
};
for (const trailing of [false, true]) {
  const res = runBacktest(
    { triggerCandles: trigger, h1Candles: h1, h4Candles: h4, source: 'demo', mode: 'intraday' },
    { ...options, trailing }
  );
  console.log(
    `equity 10000 trailing ${trailing ? 'ON' : 'OFF'}: trades ${res.metrics.trades}, skipped ${res.metrics.skippedSignals}, return ${res.metrics.totalReturnPct.toFixed(2)}%, net ${(res.metrics.finalEquity - options.initialEquity).toFixed(2)}, maxDD ${res.metrics.maxDrawdownPct.toFixed(2)}%, win ${res.metrics.winRate.toFixed(1)}%, PF ${res.metrics.profitFactor.toFixed(2)}, sharpe ${res.metrics.sharpe.toFixed(2)}, candles ${trigger.length}, days ${((res.coverage.to - res.coverage.from) / 86400).toFixed(0)}`
  );
  if (res.trades.length > 0) {
    const t = res.trades[0];
    console.log(' first trade:', JSON.stringify(t));
    // no-lookahead check: entry must be open of the candle after the signal
    console.log(' entry==candleOpen+slip?', t.entry, 'openedAt', t.openedAt);
  }
}
console.log('elapsed ms', Date.now() - t0);
