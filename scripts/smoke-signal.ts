import { analyzeMarket, configFromSettings, findCandidate, prepare } from '../src/lib/engine';
import { generateDemoCandles } from '../src/lib/demo';
import { resample, TF_SECONDS } from '../src/lib/data';
import { newsStatus, type NewsStatus } from '../src/lib/news';
import { sessionInfo } from '../src/lib/time';
import { DEFAULT_SETTINGS } from '../src/lib/store';

const trigger = generateDemoCandles(900, 90, 5);
const h1All = resample(trigger, TF_SECONDS.H1);
const h4All = resample(trigger, TF_SECONDS.H4);
const cfg = configFromSettings(DEFAULT_SETTINGS);

const h4 = prepare(h4All, cfg.snrPreset);
const h1 = prepare(h1All, cfg.snrPreset);
const trig = prepare(trigger, cfg.snrPreset);

let idx = -1;
let cand = null;
for (let i = 300; i < trig.candles.length; i++) {
  const c = findCandidate(h4, h1, trig, i, 'M15', cfg);
  if (c) {
    idx = i;
    cand = c;
    break;
  }
}
if (idx < 0 || !cand) {
  console.log('NO CANDIDATE FOUND');
  process.exit(1);
}
console.log('candidate at', idx, cand.direction, '| bias', cand.bias, '| H1', cand.setup.type, '| trigger', cand.trigger.type, '| conf', cand.confidence);

const c = trig.candles[idx];
const slice = <T,>(arr: T[]) => arr.slice(0, idx + 1);
const h4s = prepare(h4All.filter((x) => x.time + TF_SECONDS.H4 <= c.time + 900), 'normal');
const h1s = prepare(h1All.filter((x) => x.time + TF_SECONDS.H1 <= c.time + 900), 'normal');
const trigS = prepare(slice(trigger), 'normal');

const openNow = Date.UTC(2026, 11, 29, 4, 0); // 12:00 MYT Tuesday
const quote = { symbol: 'XAU/USD' as const, bid: c.close, ask: c.close + 0.18, last: c.close + 0.09, spreadPips: 18, source: 'test', timestamp: openNow, stale: false, flatline: false };
const clean: NewsStatus = newsStatus([], openNow, true);
const openSession = sessionInfo(openNow);

const valid = analyzeMarket(h4s, h1s, trigS, 'M15', cfg, { quote, news: clean, session: openSession, dataSource: 'test', now: openNow });
console.log('OPEN + clear news => signal:', valid.signal?.validity, valid.signal?.validity_reasons, '| lot manual', valid.signal?.lot, '| entry', valid.signal?.entry, 'SL', valid.signal?.SL, 'TP', valid.signal?.TP1, '| broker spread', valid.signal?.spread_pips);

// Spot spread (huge here) must NOT block the signal: approval uses broker spread.
console.log('spot spread is ignored for approval (spreadPips 18):', valid.signal?.validity === 'VALID');

// Broker spread above the 3.5 pip threshold marks the signal as too wide.
const wideBroker = analyzeMarket(h4s, h1s, trigS, 'M15', { ...cfg, spreadPips: 4 }, { quote, news: clean, session: openSession, dataSource: 'test', now: openNow });
console.log('broker spread 4 pip => signal:', wideBroker.signal?.validity, wideBroker.signal?.validity_reasons);

const blackoutEvent = { id: 'x', title: 'NFP', country: 'USD', impact: 'high' as const, date: new Date(openNow + 10 * 60000).toISOString() };
const blackout = analyzeMarket(h4s, h1s, trigS, 'M15', cfg, { quote, news: newsStatus([blackoutEvent], openNow, true), session: openSession, dataSource: 'test', now: openNow });
console.log('news blackout => signal:', blackout.signal?.validity, blackout.signal?.validity_reasons, '| news_status', blackout.signal?.news_status);

const sleeping = analyzeMarket(h4s, h1s, trigS, 'M15', cfg, { quote, news: clean, session: sessionInfo(Date.UTC(2026, 11, 29, 15, 30)), dataSource: 'test', now: openNow });
console.log('sleeping window 23:30 MYT => signal:', sleeping.signal, '| suppressed', sleeping.suppressed, '|', sleeping.note);
