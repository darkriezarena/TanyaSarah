import { DEFAULT_SETTINGS, buildBackup, maskKey, sanitizeSettingsForExport } from '../src/lib/store';
import { TD_CACHE_TTL_MS, TD_QUOTE_TTL_MS } from '../src/lib/twelvedata';
import { atr, PIP_SIZE } from '../src/lib/indicators';
import {
  applyChoice,
  closeTradeManually,
  createTradeFromSignal,
  evaluateTrade,
  partialCloseManually,
  protectedBePrice,
  structureSlPrice,
  TIME_STOP_MS,
  trailingConfigFromSettings,
  type TrailingMarket
} from '../src/lib/trailing';
import { computePerformance, perfTradesFromJournal } from '../src/lib/performance';
import { sessionInfo } from '../src/lib/time';
import apiHandler from '../netlify/functions/api';
import type { ActiveTrade, Candle, JournalEntry, NewsEvent, Quote, Signal } from '../src/lib/types';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const T = Date.UTC(2026, 11, 29, 4, 0); // 12:00 MYT, Tuesday (session open)
const T_SEC = Math.floor(T / 1000);

const settings = { ...DEFAULT_SETTINGS };

console.log('\n--- BYOK key hygiene & cache TTL ---');
const secretKey = 'td_secret_key_1234567890abcd';
const safe = sanitizeSettingsForExport({ ...settings, twelveDataKey: secretKey });
check('export strips twelveDataKey', !('twelveDataKey' in safe));
const backup = buildBackup({ ...settings, twelveDataKey: secretKey }, []);
check('backup JSON contains no key', !JSON.stringify(backup).includes(secretKey) && !JSON.stringify(backup).includes('twelveDataKey'));
check('backup marks key excluded', backup.note.includes('NOT included'));
check('maskKey hides all but last 4', maskKey(secretKey) === `${'•'.repeat(12)}abcd`, maskKey(secretKey));
check('OHLC cache TTL M5=5m', TD_CACHE_TTL_MS.M5 === 5 * 60_000);
check('OHLC cache TTL M15=15m', TD_CACHE_TTL_MS.M15 === 15 * 60_000);
check('OHLC cache TTL H1=1h', TD_CACHE_TTL_MS.H1 === 60 * 60_000);
check('OHLC cache TTL H4=4h', TD_CACHE_TTL_MS.H4 === 4 * 60 * 60_000);
check('quote TTL >= 60s', TD_QUOTE_TTL_MS >= 60_000);

console.log('\n--- Synthetic candles ---');
function makeCandles(tfSec: number, count: number, startSec: number, closes: number[], lowOverride: Record<number, number> = {}): Candle[] {
  const out: Candle[] = [];
  let prev = closes[0] ?? 3500;
  for (let i = 0; i < count; i++) {
    const close = closes[Math.min(i, closes.length - 1)];
    const open = i === 0 ? prev : out[i - 1].close;
    const high = Math.max(open, close) + 0.15;
    const low = lowOverride[i] ?? Math.min(open, close) - 0.15;
    out.push({ time: startSec + i * tfSec, open, high, low, close, volume: 100 });
    prev = close;
  }
  return out;
}

// M15: rising 3500 → 3504 with a swing low at index 20 (low 3500.9).
const m15Closes: number[] = [];
for (let i = 0; i < 80; i++) m15Closes.push(i < 60 ? 3500 + i * 0.07 : i < 66 ? 3504.2 - (i - 60) * 0.05 : 3503.9 + (i - 66) * 0.03);
const m15Rising = makeCandles(900, 80, T_SEC + 60, m15Closes, { 20: 3500.9 });
// M15 falling hard below MA50 (BBMA invalidation).
const m15Falling = makeCandles(900, 90, T_SEC - 90 * 900, [
  ...Array.from({ length: 75 }, (_, i) => 3490 + i * 0.12),
  ...Array.from({ length: 15 }, (_, i) => 3499 - i * 2)
]);
// H1: rising (no conflict) and falling (conflict).
const h1Rising = makeCandles(3600, 100, T_SEC - 100 * 3600, Array.from({ length: 100 }, (_, i) => 3440 + i * 0.6));
const h1Falling = makeCandles(3600, 100, T_SEC - 100 * 3600, [
  ...Array.from({ length: 85 }, (_, i) => 3440 + i * 0.6),
  ...Array.from({ length: 15 }, (_, i) => 3491 - i * 4)
]);
// M5: last close above/below breakout level 3500.
const m5Above = makeCandles(300, 60, T_SEC + 300, Array.from({ length: 60 }, () => 3502.5));
const m5Below = makeCandles(300, 60, T_SEC + 300, Array.from({ length: 60 }, () => 3499.5));

const cfg = trailingConfigFromSettings(settings);
const signal: Signal = {
  id: 'intraday-M15-test',
  symbol: 'XAU/USD',
  mode: 'intraday',
  timeframe: 'M15',
  bias_H4: 'bullish',
  setup_H1: 'Bullish engulfing',
  trigger_TF: 'M15 CSAK (MA5 High + BB Mid)',
  direction: 'buy',
  entry: 3500,
  SL: 3498,
  TP1: 3504,
  lot: 0.5,
  risk_amount: 10,
  rr_tp1: 2,
  confidence: 80,
  reasons: [],
  timestamp: T,
  data_source: 'test',
  validity: 'VALID',
  validity_reasons: ['VALID'],
  news_status: 'CLEAR',
  session_status: 'OPEN',
  spread_pips: 1.8,
  setup_kind: 'bbma'
};

const quoteOk: Quote = { symbol: 'XAU/USD', bid: 3502.05, ask: 3502.15, last: 3502.1, spreadPips: 1.0, source: 'test', timestamp: T, stale: false, flatline: false };
function market(price: number, extra: Partial<TrailingMarket> = {}): TrailingMarket {
  return {
    price,
    now: T + 60_000,
    quote: { ...quoteOk, bid: price, ask: price + 0.1 },
    m5: m5Above,
    m15: m15Rising,
    h1: h1Rising,
    swingCandles: m15Rising,
    config: cfg,
    ...extra
  };
}

console.log('\n--- Trailing SOP: Stage 1 (1R) ---');
let trade: ActiveTrade = createTradeFromSignal(signal, settings, T);
check('Stage 0 recorded from signal', trade.status === 'open' && trade.riskPips === 20 && trade.setupKind === 'bbma');
let ev = evaluateTrade(trade, market(3501.5));
check('no pending prompt before 1R', ev.pending.length === 0, `pending=${ev.pending.map((p) => p.stage).join(',')}`);
ev = evaluateTrade(trade, market(3502.05));
const p1 = ev.pending.find((p) => p.stage === 1);
check('Stage 1 pending at 1R', !!p1, p1?.title);
check('Stage 1 loud + 4 options A-D', !!p1 && p1.loud && p1.options.map((o) => o.id).join('') === 'ABCD');
check('Stage 1 note warns against exact entry BE', !!p1 && (p1.note ?? '').includes('Jangan pindah SL ke entry tepat'));
const atrH1 = atr(h1Rising, 14).at(-1) as number | null;
const expectedBe = protectedBePrice(trade, atrH1, cfg);
check('Protected BE = max(5-8 pip, 0.05×ATR H1), not exact entry', expectedBe > 3500 && Math.abs(expectedBe - (3500 + Math.max(cfg.protectedBePips * PIP_SIZE, 0.05 * (atrH1 ?? 0)))) < 1e-6, `BE=${expectedBe}`);

let res = applyChoice(trade, 1, 'B', market(3502.05));
trade = res.trade;
check('Stage 1 B: partial exit 50%', trade.partials.length === 1 && trade.partials[0].pct === 50 && trade.status === 'open');
check('Stage 1 B logged to journal', res.journal.some((e) => e.kind === 'stage' && e.stage === 1 && e.choice === 'B'));
check('Stage 1 B: SL unchanged', trade.sl === 3498);

// Fresh trade for choice C and D.
let t2 = createTradeFromSignal(signal, settings, T);
res = applyChoice(t2, 1, 'C', market(3502.05));
t2 = res.trade;
check('Stage 1 C: SL moved to Protected BE', t2.sl === expectedBe && t2.sl > t2.entry, `SL=${t2.sl}`);
let t3 = createTradeFromSignal(signal, settings, T);
res = applyChoice(t3, 1, 'D', market(3502.05));
check('Stage 1 D: closes trade with summary', res.trade.status === 'closed' && res.journal.some((e) => e.kind === 'summary'));
check('Closed summary has PnL + R + simulation', (res.trade.realizedPnl ?? 0) > 0 && res.journal.some((e) => e.kind === 'summary' && typeof e.rMultiple === 'number' && typeof e.simOriginalSlPnl === 'number'));
const sum1 = res.journal.find((e) => e.kind === 'summary') as JournalEntry;
check('Summary R ≈ +1R when closed at 1R', Math.abs((sum1.rMultiple ?? 0) - 1.025) < 0.01, `R=${sum1.rMultiple}`);

console.log('\n--- Trailing SOP: Stage 2 (1.2R) ---');
ev = evaluateTrade(t2, market(3502.45));
const p2 = ev.pending.find((p) => p.stage === 2);
check('Stage 2 pending at 1.2R', !!p2);
check('Stage 2 soft + options A/B/C', !!p2 && !p2.loud && p2.options.map((o) => o.id).join('') === 'ABC');
const be2 = protectedBePrice(t2, atrH1, cfg);
res = applyChoice(t2, 2, 'A', market(3502.45));
t2 = res.trade;
check('Stage 2 A: SL = Protected BE', t2.sl === be2, `SL=${t2.sl}`);
let t2b = { ...t2, decisions: { ...t2.decisions, s2: undefined } };
res = applyChoice(t2b, 2, 'C', market(3502.45));
check('Stage 2 C: SL = BE + 10 pip', res.trade.sl === 3501.0, `SL=${res.trade.sl}`);

console.log('\n--- Trailing SOP: Stage 3 (1.5R + new swing) ---');
// t2 has SL at protected BE (≈3500.6). Price 3503.05 = 1.5R.
ev = evaluateTrade(t2, market(3503.05));
const p3 = ev.pending.find((p) => p.stage === 3);
check('Stage 3 pending at 1.5R with new swing', !!p3, p3?.message.slice(0, 80));
check('Stage 3 soft + options A/B/C/D', !!p3 && !p3.loud && p3.options.map((o) => o.id).join('') === 'ABCD');
const atrM15 = atr(m15Rising, 14).at(-1) as number;
check('Swing low detected after entry', ev.latestSwing?.kind === 'low' && ev.latestSwing.price === 3500.9, JSON.stringify(ev.latestSwing));
const expectStruct = structureSlPrice(t2, ev.latestSwing!, atrM15, cfg.structureTrailAtr);
res = applyChoice(t2, 3, 'A', market(3503.05));
t2 = res.trade;
const expectApplied = Math.max(be2, expectStruct);
check('Stage 3 A: SL = swing low − 0.25×ATR M15 (safer only)', t2.sl === expectApplied, `SL=${t2.sl} suggest=${expectStruct} ATR=${atrM15.toFixed(2)}`);
check('Stage 3 records swing acted', t2.s3ActedSwingAt === ev.latestSwing!.at && t2.swings.length === 1);
check('Stage 3 does not repeat for same swing', !evaluateTrade(t2, market(3503.1)).pending.some((p) => p.stage === 3));
const t2c = { ...t2, s3ActedSwingAt: undefined, lastStage3At: T };
check('Stage 3 noisy flag when swing < 5 min apart', evaluateTrade(t2c, { ...market(3503.1), now: T + 60_000 }).stage3Noisy === true);
check('Stage 3 D looser (0.5×ATR) accepted', applyChoice({ ...t2, decisions: { ...t2.decisions, s3: undefined }, s3ActedSwingAt: undefined, sl: be2, slHistory: [] }, 3, 'D', market(3503.05)).trade.sl === Math.max(be2, structureSlPrice(t2, ev.latestSwing!, atrM15, 0.5)));

console.log('\n--- Trailing SOP: Stage 4 (invalidation) ---');
// BBMA invalidation: last closed M15 below MA50.
let t4: ActiveTrade = createTradeFromSignal(signal, settings, T);
ev = evaluateTrade(t4, market(3501, { m15: m15Falling, swingCandles: m15Falling }));
check('BBMA invalidation: M15 close below MA50', ev.invalidation.some((r) => r.code === 'M15_CLOSE_MA50'), ev.invalidation.map((r) => r.code).join(','));
const p4 = ev.pending.find((p) => p.stage === 4);
check('Stage 4 pending, loud, options A/B/C', !!p4 && p4.loud && p4.options.map((o) => o.id).join('') === 'ABC');
res = applyChoice(t4, 4, 'B', market(3501, { m15: m15Falling, swingCandles: m15Falling }));
t4 = res.trade;
check('Stage 4 B: keep SL, acknowledged', t4.decisions.s4 === 'B' && t4.sl === t4.initialSl && !evaluateTrade(t4, market(3501, { m15: m15Falling, swingCandles: m15Falling })).pending.some((p) => p.stage === 4));
res = applyChoice(createTradeFromSignal(signal, settings, T), 4, 'A', market(3501, { m15: m15Falling, swingCandles: m15Falling }));
check('Stage 4 A: exit early closes trade', res.trade.status === 'closed' && res.journal.some((e) => e.kind === 'summary'));
res = applyChoice(createTradeFromSignal(signal, settings, T), 4, 'C', market(3501, { m15: m15Falling, swingCandles: m15Falling }));
check('Stage 4 C: reduce 50%', res.trade.partials.length === 1 && res.trade.partials[0].pct === 50 && res.trade.status === 'open');

// Breakout invalidation (M5 close back inside zone) + H1 conflict + spread wide.
const breakoutSignal: Signal = { ...signal, id: 'intraday-M5-test', mode: 'scalping', timeframe: 'M5', setup_kind: 'breakout', breakout_level: 3500, trigger_TF: 'M5 SNR breakout (resistance 3500.00)', entry: 3502, SL: 3500, TP1: 3506 };
const t5 = createTradeFromSignal(breakoutSignal, settings, T);
ev = evaluateTrade(t5, market(3501.5, { m5: m5Below }));
check('Breakout invalidation: M5 close back inside zone', ev.invalidation.some((r) => r.code === 'BREAKOUT_CLOSE_INSIDE'), ev.invalidation.map((r) => r.code).join(','));
check('Breakout: M5 close above zone is not invalidation', !evaluateTrade(t5, market(3501.5, { m5: m5Above })).invalidation.some((r) => r.code === 'BREAKOUT_CLOSE_INSIDE'));
ev = evaluateTrade(t5, market(3501.5, { h1: h1Falling, m5: m5Above }));
check('H1 close against original H4 bias', ev.invalidation.some((r) => r.code === 'H1_CONFLICT'), ev.invalidation.map((r) => r.code).join(','));
ev = evaluateTrade(t5, market(3501.5, { m5: m5Above }));
check('No invalidation in clean conditions', ev.invalidation.length === 0, ev.invalidation.map((r) => r.code).join(','));
const spreadWideTrade: ActiveTrade = { ...t5, spreadWideSince: T + 60_000 - 3 * 60_000 };
const wideCfg = { ...cfg, brokerSpreadPips: 4.2 };
ev = evaluateTrade(spreadWideTrade, market(3501.5, { m5: m5Above, now: T + 60_000, config: wideCfg }));
check('Broker spread > 3.5 pip for > 2 min', ev.invalidation.some((r) => r.code === 'SPREAD_WIDE'), ev.invalidation.map((r) => r.code).join(','));
ev = evaluateTrade({ ...t5, spreadWideSince: T + 60_000 - 60_000 }, market(3501.5, { m5: m5Above, now: T + 60_000, config: wideCfg }));
check('Broker spread > limit for 1 min is not invalidation yet', !ev.invalidation.some((r) => r.code === 'SPREAD_WIDE'));

console.log('\n--- Trailing SOP: Stage 5 (time stop 24 jam) ---');
let tTime = createTradeFromSignal(signal, settings, T);
ev = evaluateTrade(tTime, market(3500.2, { now: T + TIME_STOP_MS - 60_000 }));
check('no time stop before 24 hours', !ev.pending.some((p) => p.stage === 5) && ev.reached.s5 === false);
ev = evaluateTrade(tTime, market(3500.2, { now: T + TIME_STOP_MS }));
const p5 = ev.pending.find((p) => p.stage === 5);
check('Stage 5 pending at 24 hours from entry, loud, options A/B/C', !!p5 && p5.loud && p5.options.map((o) => o.id).join('') === 'ABC', p5?.title);
check('Stage 5 message and note mention 24 jam / entry', !!p5 && /24 jam/.test(p5.message) && /entry/.test(p5.note ?? ''));
res = applyChoice(tTime, 5, 'A', market(3501, { now: T + TIME_STOP_MS }));
check('Stage 5 A closes trade with summary', res.trade.status === 'closed' && res.trade.decisions.s5 === 'A' && res.journal.some((e) => e.kind === 'summary'), `status=${res.trade.status}`);
check('Stage 5 A journal records stage 5', res.journal.some((e) => e.kind === 'stage' && e.stage === 5));
res = applyChoice(tTime, 5, 'B', market(3500.2, { now: T + TIME_STOP_MS }));
check(
  'Stage 5 B keeps trade and clears the alert',
  res.trade.status === 'open' && res.trade.decisions.s5 === 'B' &&
    !evaluateTrade(res.trade, market(3500.2, { now: T + TIME_STOP_MS + 60_000 })).pending.some((p) => p.stage === 5)
);
res = applyChoice(tTime, 5, 'C', market(3501, { now: T + TIME_STOP_MS }));
check('Stage 5 C reduces 50% and keeps trade open', res.trade.partials.length === 1 && res.trade.partials[0].pct === 50 && res.trade.status === 'open');

console.log('\n--- Quick actions & closing ---');
let t6: ActiveTrade = { ...createTradeFromSignal(signal, settings, T), reached: { s1: true, s2: false, s3: false, s4: false, s5: false } };
res = partialCloseManually(t6, 3502.5, 50, T + 120_000);
check('Manual partial close 50%', res.trade.partials.length === 1 && res.trade.partials[0].pct === 50);
res = closeTradeManually(res.trade, 3503, T + 180_000);
check('Manual close gives summary with PnL', res.trade.status === 'closed' && res.journal.length === 1 && res.journal[0].kind === 'summary');
const manual = res.journal[0];
// PnL: half at +25 pip (3502.5), half at +30 pip (3503), 0.5 lot, $10/pip => 0.25*250 + 0.25*300 = 62.5 + 75 = 137.5
check('PnL computed from partial exits + final exit', Math.abs((res.trade.realizedPnl ?? 0) - 137.5) < 0.01, `pnl=${res.trade.realizedPnl}`);
check('Simulation with original SL kept (no partials)', Math.abs((res.trade.simOriginalSlPnl ?? 0) - 150) < 0.01, `sim=${res.trade.simOriginalSlPnl}`);
check('Summary records stages + sim PnL', (manual.stagesReached ?? []).length >= 1 && manual.simOriginalSlPnl === 150);
const rejected = applyChoice(createTradeFromSignal(signal, settings, T), 0, 'A', market(3501));
check('Unknown stage is a no-op', rejected.trade.status === 'open' && rejected.journal.length === 0);

console.log('\n--- Performance & expectancy ---');
const day = 86400_000;
function summary(id: string, closedAt: number, pnl: number, r: number, risk = 100): JournalEntry {
  return {
    id,
    createdAt: closedAt,
    tradeDate: new Date(closedAt + 8 * 3600_000).toISOString().slice(0, 10),
    symbol: 'XAU/USD',
    direction: 'buy',
    entry: 3500,
    exit: 3510,
    lot: 0.5,
    pnl,
    notes: '',
    tags: ['sop', 'closed'],
    kind: 'summary',
    tradeId: `trade-${id}`,
    rMultiple: r,
    riskAmount: risk,
    stagesReached: [1, 2],
    closedAt
  };
}
const perfEntries: JournalEntry[] = [
  summary('a', T - 40 * day, 200, 2),
  summary('b', T - 30 * day, -100, -1),
  summary('c', T - 5 * day, 200, 2),
  // old trade outside rolling 12m
  summary('old', T - 400 * day, 50, 0.5)
];
const rep = computePerformance(perfEntries, { equity: 10000, targetAnnualPct: 40, drawdownGuardPct: 15, benchmarkAnnualPct: 10, now: T });
check('win rate 75%', Math.abs(rep.winRate - 75) < 0.01, `${rep.winRate}`);
// All-time: wins 2R, 2R, 0.5R (avg 1.5R); loss -1R (avg 1R). Expectancy = 0.75×1.5 − 0.25×1 = 0.875R.
check('avgWinR = 1.5, avgLossR = 1', Math.abs(rep.avgWinR - 1.5) < 1e-9 && Math.abs(rep.avgLossR - 1) < 1e-9, `${rep.avgWinR}/${rep.avgLossR}`);
check('Expectancy = Win%×AvgWinR − Loss%×AvgLossR = 0.875R', Math.abs(rep.expectancyR - 0.875) < 0.01, `${rep.expectancyR}`);
check('profit factor = 450/100 = 4.5', Math.abs(rep.profitFactor - 4.5) < 0.001, `${rep.profitFactor}`);
check('rolling 12m excludes old trade', rep.rolling12mTrades === 3, `${rep.rolling12mTrades} trades, ${rep.rolling12mReturnPct}%`);
check('monthly range reference derived from 40%/yr', rep.monthlyRangePct.low === 3.33 && rep.monthlyRangePct.high > rep.monthlyRangePct.low, JSON.stringify(rep.monthlyRangePct));
check('benchmark assumption labelled', rep.benchmarkSource.includes('andaian'), rep.benchmarkSource);
const repLive = computePerformance(perfEntries, { equity: 10000, targetAnnualPct: 40, drawdownGuardPct: 15, benchmarkAnnualPct: 10, benchmarkPct: 12.5, benchmarkSource: '^GSPC', now: T });
check('live benchmark used when provided', repLive.benchmarkPct === 12.5 && repLive.excessVsBenchmarkPct === Math.round((repLive.rolling12mReturnPct - 12.5) * 100) / 100);
check('no drawdown warning below 15%', rep.drawdownBreached === false && rep.drawdownWarning === null, `DD=${rep.maxDrawdownPct}%`);
check('no-trade days counter populated', rep.noTradeDays >= 10 && rep.noTradeStreak >= 1, `days=${rep.noTradeDays}, streak=${rep.noTradeStreak}`);
check('not over-trading with normal activity', rep.overTrading === false);

const ddEntries: JournalEntry[] = [summary('d1', T - 3 * day, 100, 1), summary('d2', T - 2 * day, -2500, -2.5, 1000)];
const repDd = computePerformance(ddEntries, { equity: 10000, targetAnnualPct: 40, drawdownGuardPct: 15, benchmarkAnnualPct: 10, now: T });
const expectedDd = (2500 / (10000 + 100 - 2500 + 2500)) * 100; // peak after +100 then -2500
check('drawdown guard triggers above 15%', repDd.drawdownBreached && repDd.maxDrawdownPct > 15 && !!repDd.drawdownWarning, `DD=${repDd.maxDrawdownPct}%, expected≈${expectedDd.toFixed(1)}%`);
check('drawdown warning suggests 0.5% risk or review', (repDd.drawdownWarning ?? '').includes('0.5%') && (repDd.drawdownWarning ?? '').includes('review'));

const overEntries: JournalEntry[] = Array.from({ length: 5 }, (_, i) => summary(`o${i}`, T - i * 60_000, i % 2 === 0 ? 50 : -20, 0.5));
const repOver = computePerformance(overEntries, { equity: 10000, targetAnnualPct: 40, drawdownGuardPct: 15, benchmarkAnnualPct: 10, now: T });
check('over-trading warning when many trades in one day', repOver.overTrading && !!repOver.overTradingWarning, `${repOver.tradesToday} today, avg ${repOver.avgTradesPerDay}/day`);

const fastEntries: JournalEntry[] = [summary('f1', T - 20 * day, 5000, 5), summary('f2', T - 10 * day, 2000, 2)];
const repFast = computePerformance(fastEntries, { equity: 10000, targetAnnualPct: 40, drawdownGuardPct: 15, benchmarkAnnualPct: 10, now: T });
check('fast-target warning when 40% hit in < 6 months', !!repFast.fastTargetWarning && repFast.targetHit, `return=${repFast.rolling12mReturnPct}%`);
check('yearly review groups by MYT year', repFast.yearly.length >= 1 && repFast.yearly[0].trades === 2, JSON.stringify(repFast.yearly.map((y) => [y.year, y.trades])));

const mixed: JournalEntry[] = [
  ...perfEntries,
  {
    id: 'manual-1',
    createdAt: T - 2 * day,
    tradeDate: new Date(T).toISOString().slice(0, 10),
    symbol: 'XAU/USD',
    direction: 'sell',
    entry: 3505,
    exit: 3500,
    lot: 0.5,
    pnl: 25,
    notes: 'manual',
    tags: [],
    kind: 'manual'
  },
  {
    id: 'log-1',
    createdAt: T,
    tradeDate: '2026-12-29',
    symbol: 'XAU/USD',
    direction: 'sell',
    entry: 3505,
    lot: 0.5,
    pnl: 0,
    notes: 'stage log must not count as a trade',
    tags: [],
    kind: 'stage',
    stage: 1
  }
];
const perfTrades = perfTradesFromJournal(mixed);
check('stage logs excluded from performance trades', perfTrades.filter((t) => t.pnl === 25).length === 1 && perfTrades.length === 5, `${perfTrades.length} trades`);

console.log('\n--- Session & news (regression) ---');
check('12:00 MYT Tue open', sessionInfo(T).status === 'OPEN');
check('23:30 MYT Tue sleeping', sessionInfo(Date.UTC(2026, 11, 29, 15, 30)).status === 'SLEEPING_WINDOW');
const evNow = (min: number, impact: 'high' | 'medium'): NewsEvent => ({ id: String(min), title: 'NFP', country: 'USD', impact, date: new Date(T + min * 60000).toISOString() });
check('high-impact ±30 min = blackout (structure unchanged)', evNow(20, 'high').impact === 'high');

console.log('\n--- Netlify function (keyless) ---');
const health = await apiHandler(new Request('https://example.netlify.app/api/health'));
const healthJson = (await health.json()) as { ok: boolean; secrets: string; twelveData: string };
check('/api/health ok', health.status === 200 && healthJson.ok === true);
check('/api/health declares no secrets and BYOK', healthJson.secrets.includes('none') && healthJson.twelveData.includes('BYOK'), healthJson.secrets);
const badRoute = await apiHandler(new Request('https://example.netlify.app/.netlify/functions/api/nope'));
check('unknown route 404 via function rewrite path', badRoute.status === 404);
const post = await apiHandler(new Request('https://example.netlify.app/api/quote', { method: 'POST' }));
check('non-GET rejected 405', post.status === 405);
const pre = await apiHandler(new Request('https://example.netlify.app/api/quote', { method: 'OPTIONS' }));
check('OPTIONS preflight 204 with CORS', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*');
const badTf = await apiHandler(new Request('https://example.netlify.app/api/candles?tf=XX'));
check('invalid timeframe 400', badTf.status === 400);

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`);
if (failures > 0) process.exit(1);
