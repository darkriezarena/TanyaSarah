/**
 * Smoke tests for Twelve Data backtest history + credit usage (no real key needed).
 * Run: npx esbuild scripts/smoke-td.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke-td.mjs && node /tmp/smoke-td.mjs
 */
import {
  TD_BASIC_DAILY_LIMIT,
  TD_MAX_OUTPUT,
  TdError,
  estimateTwelveHistory,
  parseTwelveUsage,
  resetTwelveUsageCache,
  twelveHistory,
  twelveUsage
} from '../src/lib/twelvedata';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (!cond) failures++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

console.log('\n--- Credit usage (/api_usage parsing) ---');
const basic = parseTwelveUsage(
  { timestamp: '2026-12-29 22:00:00', current_usage: 3, plan_limit: 8, daily_usage: 120, plan_category: 'basic' },
  1000
);
check('Basic: daily remaining = 800 − 120 = 680', basic.dailyRemaining === 680 && basic.dailyLimit === TD_BASIC_DAILY_LIMIT && basic.dailyUsed === 120);
check('Basic: per-minute remaining = 8 − 3 = 5', basic.perMinuteRemaining === 5 && basic.perMinuteLimit === 8 && basic.perMinuteUsed === 3);
check('Basic: plan category kept', basic.planCategory === 'basic');
const paid = parseTwelveUsage({ timestamp: 't', current_usage: 0, plan_limit: 2584, plan_category: 'ultra' }, 1000);
check('Paid plan: no daily limit', paid.dailyLimit === null && paid.dailyRemaining === null);
check('Paid plan: per-minute remaining 2584', paid.perMinuteRemaining === 2584);
const basicUnknown = parseTwelveUsage({ plan_limit: 8, current_usage: 0, plan_category: 'basic' });
check('Basic without daily_usage: limit 800 known, used unknown', basicUnknown.dailyLimit === 800 && basicUnknown.dailyUsed === null && basicUnknown.dailyRemaining === null);
const strings = parseTwelveUsage({ plan_limit: '8', current_usage: '2', daily_usage: '10', plan_category: 'basic' });
check('Numeric strings accepted', strings.dailyRemaining === 790 && strings.perMinuteRemaining === 6);

console.log('\n--- Backtest estimate (pages = credits) ---');
const estM15 = estimateTwelveHistory('M15', 775);
check('M15 2y+45d ≈ 52,080 candle → 11 kredit', estM15.expected === 52080 && estM15.pages === 11, JSON.stringify(estM15));
const estM5 = estimateTwelveHistory('M5', 775);
check('M5 2y+45d ≈ 32 kredit', estM5.pages === 32, JSON.stringify(estM5));
const est3y = estimateTwelveHistory('M15', 1140);
check('M15 3y ≈ 16 kredit', est3y.pages === 16, JSON.stringify(est3y));

console.log('\n--- Mocked Twelve Data fetch ---');
const realFetch = globalThis.fetch;
const NOW = Math.floor(Date.now() / 1000);
let requests: URL[] = [];
let minuteErrorsLeft = 0;
let authFail = false;
let usageLimit = 8;
let lastEndSec = Number.MAX_SAFE_INTEGER;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function stamp(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

(async () => {
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.pathname === '/api_usage') {
      if (authFail) return jsonResponse({ status: 'error', code: 401, message: '**apikey** parameter is incorrect or not specified.' });
      return jsonResponse({ timestamp: 'now', current_usage: 1, plan_limit: usageLimit, daily_usage: 10, plan_category: 'basic' });
    }
    if (url.pathname !== '/time_series') return jsonResponse({ status: 'error', message: 'unexpected path' });
    if (authFail) return jsonResponse({ status: 'error', code: 401, message: '**apikey** parameter is incorrect or not specified.' });
    if (minuteErrorsLeft > 0) {
      minuteErrorsLeft--;
      return jsonResponse({
        status: 'error',
        code: 429,
        message: 'You have run out of API credits for the current minute. 8 API credits were used, with 8 available.'
      });
    }
    const end = Math.floor(Date.parse(`${(url.searchParams.get('end_date') ?? '').replace(' ', 'T')}Z`) / 1000);
    const outputsize = Number(url.searchParams.get('outputsize'));
    const interval = url.searchParams.get('interval');
    const step = interval === '5min' ? 300 : interval === '15min' ? 900 : interval === '1h' ? 3600 : interval === '4h' ? 14400 : 300;
    let latest = Math.floor(end / step) * step;
    if (latest >= end) latest -= step;
    const values = [];
    for (let i = outputsize - 1; i >= 0; i--) {
      const t = latest - i * step;
      values.push({
        datetime: stamp(t),
        open: String(3500 + (i % 10) * 0.1),
        high: '3510',
        low: '3490',
        close: '3505',
        volume: '100'
      });
    }
    lastEndSec = end;
    return jsonResponse({ meta: { symbol: 'XAU/USD', interval }, values, status: 'ok' });
  }) as typeof fetch;

  try {
    // Usage lookup + caching.
    resetTwelveUsageCache();
    requests = [];
    const u1 = await twelveUsage('test-key');
    check('twelveUsage returns remaining 790 / 800', u1.dailyRemaining === 790 && u1.dailyLimit === 800 && u1.perMinuteRemaining === 7, JSON.stringify(u1));
    await twelveUsage('test-key');
    check('usage cached for 60 s (no extra request)', requests.length === 1, `requests=${requests.length}`);
    await twelveUsage('test-key', true);
    check('force refresh hits /api_usage again', requests.length === 2);
    check('/api_usage gets the key as query param', requests[0].searchParams.get('apikey') === 'test-key');

    // Normal 2-page backtest history (M5, 20 days).
    resetTwelveUsageCache();
    requests = [];
    minuteErrorsLeft = 0;
    authFail = false;
    const progress: Array<{ pages: number; candles: number; etaSeconds: number; estimatedPages: number }> = [];
    const set = await twelveHistory('test-key', 'M5', 20, { paceMs: 0, retryWaitMs: 5, onProgress: (p) => progress.push(p) });
    const seriesReqs = requests.filter((r) => r.pathname === '/time_series');
    check('2 pages requested for 20 days M5', seriesReqs.length === 2, `pages=${seriesReqs.length}`);
    check('candle count ≈ 20 days × 288', set.candles.length >= 5755 && set.candles.length <= 5760, `${set.candles.length}`);
    check('candles sorted ascending', set.candles.every((c, i) => i === 0 || c.time > set.candles[i - 1].time));
    check('incomplete (open) candle dropped', set.candles[set.candles.length - 1].time + 300 <= NOW + 5);
    check(
      'request params: symbol, interval, outputsize 5000, UTC, ASC, apikey',
      seriesReqs.every(
        (r) =>
          r.searchParams.get('symbol') === 'XAU/USD' &&
          r.searchParams.get('interval') === '5min' &&
          r.searchParams.get('outputsize') === String(TD_MAX_OUTPUT) &&
          r.searchParams.get('timezone') === 'UTC' &&
          r.searchParams.get('order') === 'ASC' &&
          r.searchParams.get('apikey') === 'test-key' &&
          !r.searchParams.has('start_date')
      )
    );
    const endDates = seriesReqs.map((r) => r.searchParams.get('end_date') ?? '');
    check('page 2 end_date earlier than page 1', endDates.length === 2 && Date.parse(`${endDates[1].replace(' ', 'T')}Z`) < Date.parse(`${endDates[0].replace(' ', 'T')}Z`), endDates.join(' -> '));
    check('source label Twelve Data backtest, not adjusted', set.source === 'Twelve Data XAU/USD (backtest)' && set.adjusted === false && set.cached === false);
    const est20 = estimateTwelveHistory('M5', 20);
    check(
      'progress reports estimated pages and eta field',
      progress.length === 2 && progress[0].estimatedPages === est20.pages && progress[1].estimatedPages === est20.pages && progress[0].etaSeconds === 0 && progress[1].etaSeconds === 0,
      JSON.stringify(progress)
    );
    check('page 1 progress shows candles collected (open candle dropped)', progress[0].candles >= 4990 && progress[0].candles <= 5000, `${progress[0].candles}`);

    // Rate limit on the minute quota → waits and retries.
    requests = [];
    minuteErrorsLeft = 1;
    const retrySet = await twelveHistory('test-key', 'M5', 10, { paceMs: 0, retryWaitMs: 5 });
    const retryReqs = requests.filter((r) => r.pathname === '/time_series');
    check('minute-limit error retried (1 fail + 1 success)', retryReqs.length === 2 && retrySet.candles.length > 2800, `requests=${retryReqs.length}, candles=${retrySet.candles.length}`);

    // Auth error is not retried and surfaces a clear message.
    requests = [];
    authFail = true;
    let authErr: unknown = null;
    try {
      await twelveHistory('bad-key', 'M5', 10, { paceMs: 0, retryWaitMs: 5 });
    } catch (err) {
      authErr = err;
    }
    check('bad key → TdError auth, no retry', authErr instanceof TdError && authErr.kind === 'auth' && authErr.message.includes('tidak sah') && requests.length === 1, authErr instanceof Error ? authErr.message : String(authErr));
    authFail = false;

    // Default pacing: plan limit fetched from /api_usage (fast plan here → 501 ms).
    resetTwelveUsageCache();
    requests = [];
    usageLimit = 60_000;
    const paced = await twelveHistory('test-key', 'M5', 10, { retryWaitMs: 5 });
    const pacedSeries = requests.filter((r) => r.pathname === '/time_series');
    check('default pacing reads /api_usage first', requests[0].pathname === '/api_usage' && pacedSeries.length === 1 && paced.candles.length > 2800, requests.map((r) => r.pathname).join(','));
    usageLimit = 8;

    // Not enough history / not enough pages → error so caller can fall back to Kraken.
    let shortErr: unknown = null;
    try {
      await twelveHistory('test-key', 'M5', 60, { paceMs: 0, retryWaitMs: 5, maxPages: 1 });
    } catch (err) {
      shortErr = err;
    }
    check('insufficient coverage throws (fallback to Kraken)', shortErr instanceof Error && shortErr.message.includes('tidak mencukupi'), shortErr instanceof Error ? shortErr.message : String(shortErr));

    // Abort before start.
    const ctrl = new AbortController();
    ctrl.abort();
    let abortErr: unknown = null;
    try {
      await twelveHistory('test-key', 'M5', 10, { paceMs: 0, signal: ctrl.signal });
    } catch (err) {
      abortErr = err;
    }
    check('aborted signal rejects with AbortError', abortErr instanceof Error && abortErr.name === 'AbortError');
  } catch (err) {
    failures++;
    console.log('FAIL  unexpected error —', err instanceof Error ? err.stack : String(err));
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`);
  if (failures > 0) process.exit(1);
})();
