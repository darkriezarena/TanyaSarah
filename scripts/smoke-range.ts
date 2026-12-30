import { generateDemoCandles } from '../src/lib/demo';
import { resample, TF_SECONDS } from '../src/lib/data';
import { runBacktest } from '../src/lib/backtest';
import { analyzeBacktest } from '../src/lib/report';
import type { BacktestOptions } from '../src/lib/types';

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.log('FAIL', name, extra);
  }
}

// Demo data covers 760 days ending at a fixed end date; test a 1-year sub-range.
const endSec = Date.UTC(2026, 11, 1) / 1000;
const fromSec = endSec - 365 * 86400;
const trigger = generateDemoCandles(900, 760, 77, endSec);
const h1 = resample(trigger, TF_SECONDS.H1);
const h4 = resample(trigger, TF_SECONDS.H4);
const base: BacktestOptions = {
  days: 365,
  fromSec,
  toSec: endSec,
  initialEquity: 10000,
  lot: 0.5,
  slPips: 20,
  tp1R: 1.5,
  spreadPips: 3.5,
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
const res = runBacktest({ triggerCandles: trigger, h1Candles: h1, h4Candles: h4, source: 'demo', mode: 'intraday' }, base);
ok('range start respected', res.coverage.from >= fromSec && res.coverage.from < fromSec + 86400, `${res.coverage.from} vs ${fromSec}`);
ok('range end respected', res.coverage.to < endSec && res.coverage.to > endSec - 3 * 86400, `${res.coverage.to} vs ${endSec}`);
ok('coverage about 1 year', Math.abs((res.coverage.to - res.coverage.from) / 86400 - 365) < 35, `${(res.coverage.to - res.coverage.from) / 86400}`);
ok('trades inside range', res.trades.every((t) => t.openedAt >= fromSec && t.closedAt <= endSec + 900));
ok('trades generated', res.trades.length > 0, `${res.trades.length}`);
console.log(`range test: trades ${res.trades.length}, return ${res.metrics.totalReturnPct.toFixed(2)}%, from ${new Date(res.coverage.from * 1000).toISOString()} to ${new Date(res.coverage.to * 1000).toISOString()}`);

// Sub-range that differs from the full series must give a different result.
const short = runBacktest(
  { triggerCandles: trigger, h1Candles: h1, h4Candles: h4, source: 'demo', mode: 'intraday' },
  { ...base, fromSec: fromSec + 180 * 86400, toSec: endSec, days: 185 }
);
ok('short range fewer trades', short.trades.length < res.trades.length, `${short.trades.length} vs ${res.trades.length}`);
ok('short range starts later', short.coverage.from >= fromSec + 180 * 86400);
console.log(`short range: trades ${short.trades.length}, coverage ${((short.coverage.to - short.coverage.from) / 86400).toFixed(0)} days`);

// Full series without range still works.
const full = runBacktest({ triggerCandles: trigger, h1Candles: h1, h4Candles: h4, source: 'demo', mode: 'intraday' }, { ...base, fromSec: undefined, toSec: undefined, days: 730 });
ok('full series works', full.trades.length > 0 && full.coverage.to === trigger[trigger.length - 1].time);
console.log(`full series: trades ${full.trades.length}`);

// Report analysis.
const rep = analyzeBacktest(res, []);
ok('report days', Math.abs(rep.days - (res.coverage.to - res.coverage.from) / 86400) < 0.01);
ok('report exit counts sum', rep.exits.reduce((a, e) => a + e.count, 0) === res.trades.length);
ok('report rows trade sum', rep.rows.reduce((a, r) => a + r.trades, 0) === res.trades.length);
ok('report buy+sell', rep.buy.trades + rep.sell.trades === res.trades.length);
ok('report buy long/short split', rep.buy.wins + rep.buy.losses <= rep.buy.trades && rep.sell.wins + rep.sell.losses <= rep.sell.trades);
ok(
  'report buy/sell gross profit and loss',
  rep.buy.grossProfit >= 0 && rep.buy.grossLoss >= 0 && rep.sell.grossProfit >= 0 && rep.sell.grossLoss >= 0 &&
    Math.abs(rep.buy.grossProfit - rep.buy.grossLoss - rep.buy.pnl) < 0.05 &&
    Math.abs(rep.sell.grossProfit - rep.sell.grossLoss - rep.sell.pnl) < 0.05
);
ok(
  'report buy/sell pnl sums to total',
  Math.abs(rep.buy.pnl + rep.sell.pnl - res.trades.reduce((a, t) => a + t.pnl, 0)) < 0.05
);
ok('report direction finding', rep.findings.some((f) => /BUY \(long\)/.test(f.text) && /SELL \(short\)/.test(f.text)));
ok('report exits explained', rep.exits.every((e) => e.description.length > 10 && Number.isFinite(e.pnl)));
ok('report exits have TP and SL', rep.exits.some((e) => e.key === 'TP1') && rep.exits.some((e) => e.key === 'SL'));
ok(
  'report exit pnl sums to total',
  Math.abs(rep.exits.reduce((a, e) => a + e.pnl, 0) - res.trades.reduce((a, t) => a + t.pnl, 0)) < 0.05
);
ok('report findings', rep.findings.length >= 5, `${rep.findings.length}`);
ok('report demo warning', rep.findings.some((f) => /demo/i.test(f.text)));
ok('report verdict', !!rep.verdict.label);
console.log('verdict:', rep.verdict.label, '| findings:', rep.findings.length, '| exits:', rep.exits.map((e) => `${e.label}:${e.count}`).join(', '));
console.log('rows:', rep.rows.map((r) => `${r.label} ${r.trades} ${r.pnl.toFixed(0)}`).join(' | '));

// Trailing ON report mentions trailing.
const resOn = runBacktest({ triggerCandles: trigger, h1Candles: h1, h4Candles: h4, source: 'demo', mode: 'intraday' }, { ...base, trailing: true });
const repOn = analyzeBacktest(resOn, []);
ok('report trailing ON', repOn.findings.some((f) => /Trailing ON/.test(f.text)));

// Segment results feed walk-forward finding.
const repSeg = analyzeBacktest(res, [{ label: 'S1', from: 0, to: 1, metrics: res.metrics }, { label: 'S2', from: 1, to: 2, metrics: res.metrics }]);
ok('report walk-forward finding', repSeg.findings.some((f) => /Walk-forward/.test(f.text)));

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — pass ${pass}, fail ${fail}`);
if (fail > 0) process.exit(1);
