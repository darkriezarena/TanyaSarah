/**
 * Twelve Data — BYOK (Bring Your Own Key), browser only.
 *
 * The user's key is stored on their device (IndexedDB / localStorage), masked
 * in the UI and never sent to the Netlify Function. Twelve Data's REST API
 * sends CORS headers (`access-control-allow-origin: *`), so the browser can
 * call it directly. Free Basic plan: 8 credits/minute, 800 credits/day, so
 * callers cache aggressively and pace paginated history requests.
 */
import type { Candle, CandleSet, Timeframe } from './types';

const BASE = 'https://api.twelvedata.com';

const TD_INTERVAL: Record<Timeframe, string> = { H4: '4h', H1: '1h', M15: '15min', M5: '5min' };

export const TD_TF_SECONDS: Record<Timeframe, number> = { H4: 14400, H1: 3600, M15: 900, M5: 300 };

/** Largest page Twelve Data returns for one time_series call. One call = 1 credit. */
export const TD_MAX_OUTPUT = 5000;

/** Daily credit limit of the free Basic plan (paid plans have no daily limit). */
export const TD_BASIC_DAILY_LIMIT = 800;

/** Conservative pacing for the Basic plan (8 credits/minute): 60 s / 8 + margin. */
export const TD_BASIC_PACE_MS = 8000;

/** Client-side OHLC cache TTL to protect the free quota (800 req/day). */
export const TD_CACHE_TTL_MS: Record<Timeframe, number> = {
  M5: 5 * 60_000,
  M15: 15 * 60_000,
  H1: 60 * 60_000,
  H4: 4 * 60 * 60_000
};

/** Spot quote TTL: at least 60 seconds. */
export const TD_QUOTE_TTL_MS = 60_000;

export type TdErrorKind = 'auth' | 'minute' | 'day' | 'other';

export class TdError extends Error {
  kind: TdErrorKind;
  constructor(message: string, kind: TdErrorKind) {
    super(message);
    this.name = 'TdError';
    this.kind = kind;
  }
}

interface TdErrorBody {
  status?: string;
  code?: number;
  message?: string;
}

async function tdGet<T>(path: string, key: string, timeoutMs = 12000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const sep = path.includes('?') ? '&' : '?';
    const res = await fetch(`${BASE}${path}${sep}apikey=${encodeURIComponent(key)}`, { signal: ctrl.signal });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new TdError(`Twelve Data: respons tidak sah (HTTP ${res.status})`, 'other');
    }
    const err = json as TdErrorBody;
    // Twelve Data returns HTTP 200 with status:"error" for bad keys and limits.
    if (!res.ok || err.status === 'error') {
      const msg = err.message ?? `HTTP ${res.status}`;
      if (/apikey|api key|not specified|incorrect/i.test(msg)) {
        throw new TdError('API key Twelve Data tidak sah.', 'auth');
      }
      if (/current day|per day|daily limit/i.test(msg)) {
        throw new TdError('Had harian Twelve Data (800 kredit/hari untuk pelan Basic) dicapai.', 'day');
      }
      if (/minute|limit|credits|quota|too many/i.test(msg) || res.status === 429) {
        throw new TdError('Had kredit Twelve Data dicapai. Cuba sebentar lagi atau semak baki kredit.', 'minute');
      }
      throw new TdError(`Twelve Data: ${msg}`, 'other');
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ API usage / credits ------------------------------ */

export interface TwelveUsage {
  planCategory: string;
  /** Per-minute credit limit of the plan (Basic = 8, Grow = 55, ...). */
  perMinuteLimit: number;
  perMinuteUsed: number;
  perMinuteRemaining: number;
  /** Daily limit; null for paid plans (no daily limit). */
  dailyLimit: number | null;
  dailyUsed: number | null;
  dailyRemaining: number | null;
  fetchedAt: number;
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v))) return Number(v);
  return null;
}

/** Parse a Twelve Data /api_usage response (tolerant to missing fields). */
export function parseTwelveUsage(raw: Record<string, unknown>, now = Date.now()): TwelveUsage {
  const planCategory = String(raw.plan_category ?? raw.plan ?? 'basic').toLowerCase();
  const perMinuteLimit = asNumber(raw.plan_limit) ?? 8;
  const perMinuteUsed = asNumber(raw.current_usage) ?? 0;
  let dailyLimit = asNumber(raw.daily_limit) ?? asNumber(raw.day_limit);
  const dailyUsed = asNumber(raw.daily_usage) ?? asNumber(raw.daily_used);
  if (dailyLimit === null && planCategory === 'basic') dailyLimit = TD_BASIC_DAILY_LIMIT;
  return {
    planCategory,
    perMinuteLimit,
    perMinuteUsed,
    perMinuteRemaining: Math.max(0, perMinuteLimit - perMinuteUsed),
    dailyLimit,
    dailyUsed,
    dailyRemaining: dailyLimit !== null && dailyUsed !== null ? Math.max(0, dailyLimit - dailyUsed) : null,
    fetchedAt: now
  };
}

/** Event fired after credits were spent so credit badges refresh. */
export const TD_USAGE_EVENT = 'ts-td-usage-changed';

export function emitTdUsageChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(TD_USAGE_EVENT));
}

const USAGE_TTL_MS = 60_000;
let usageCache: { key: string; at: number; usage: TwelveUsage } | null = null;

/**
 * Remaining Twelve Data credits for this key (/api_usage). Cached in memory
 * for 60 s so badges on several pages do not spam the endpoint.
 */
export async function twelveUsage(key: string, force = false): Promise<TwelveUsage> {
  const k = key.trim();
  if (!k) throw new TdError('Tiada API key Twelve Data.', 'auth');
  if (!force && usageCache && usageCache.key === k && Date.now() - usageCache.at < USAGE_TTL_MS) return usageCache.usage;
  const raw = await tdGet<Record<string, unknown>>('/api_usage', k);
  const usage = parseTwelveUsage(raw);
  usageCache = { key: k, at: usage.fetchedAt, usage };
  return usage;
}

/** Forget the cached usage (tests / key change). */
export function resetTwelveUsageCache(): void {
  usageCache = null;
}

/* ------------------------------ Quotes & series ------------------------------ */

export interface KeyTestResult {
  ok: boolean;
  message: string;
  price?: number;
}

/** "Test Key" button in Settings. */
export async function testTwelveKey(key: string): Promise<KeyTestResult> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, message: 'Masukkan API key dahulu.' };
  try {
    const data = await tdGet<{ close?: string; price?: string; symbol?: string }>('/quote?symbol=XAU%2FUSD', trimmed);
    const price = Number(data.close ?? data.price);
    if (!isFinite(price) || price <= 0) return { ok: false, message: 'Key diterima tetapi tiada harga XAU/USD dipulangkan.' };
    return { ok: true, message: `Key sah. XAU/USD ${price.toFixed(2)}.`, price };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Ujian key gagal.' };
  }
}

export interface TwelveQuote {
  bid: number | null;
  ask: number | null;
  last: number;
  source: string;
  timestamp: number;
  cached: boolean;
}

interface TdQuoteBody {
  close?: string;
  price?: string;
  bid?: string | number;
  ask?: string | number;
  timestamp?: number;
}

function positiveOrNull(v: unknown): number | null {
  const n = Number(v);
  return isFinite(n) && n > 0 ? n : null;
}

let quoteCache: { key: string; at: number; quote: TwelveQuote } | null = null;

/**
 * Spot XAU/USD quote from Twelve Data /quote (BYOK). Cached in memory for 60 s.
 * Bid/ask are returned only when Twelve Data reports them; otherwise only the
 * last price is returned and `spreadPips` is null. The spot spread is never
 * fabricated and never used to approve a signal.
 */
export async function twelveQuote(key: string): Promise<TwelveQuote> {
  const k = key.trim();
  if (quoteCache && quoteCache.key === k && Date.now() - quoteCache.at < TD_QUOTE_TTL_MS) {
    return { ...quoteCache.quote, cached: true };
  }
  const data = await tdGet<TdQuoteBody>('/quote?symbol=XAU%2FUSD', k);
  const bid = positiveOrNull(data.bid);
  const ask = positiveOrNull(data.ask);
  const hasBidAsk = bid !== null && ask !== null;
  const last = positiveOrNull(data.close ?? data.price) ?? (hasBidAsk ? ((bid as number) + (ask as number)) / 2 : null);
  if (last === null || last <= 0) throw new Error('Twelve Data: tiada harga quote');
  const quote: TwelveQuote = {
    bid: hasBidAsk ? bid : null,
    ask: hasBidAsk ? ask : null,
    last,
    source: 'Twelve Data XAU/USD',
    timestamp: Date.now(),
    cached: false
  };
  quoteCache = { key: k, at: quote.timestamp, quote };
  return quote;
}

/** Forget the cached spot quote (tests / key change). */
export function resetTwelveQuoteCache(): void {
  quoteCache = null;
}

export interface TwelveSeries {
  candles: Candle[];
  source: string;
  cached: boolean;
  fetchedAt: number;
}

interface TdValue {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: string;
}

function parseTdValues(values: TdValue[]): Candle[] {
  return values
    .map((v) => {
      const iso =
        v.datetime.includes(' ') || v.datetime.includes('T')
          ? `${v.datetime.replace(' ', 'T')}Z`
          : `${v.datetime}T00:00:00Z`;
      return {
        time: Math.floor(Date.parse(iso) / 1000),
        open: Number(v.open),
        high: Number(v.high),
        low: Number(v.low),
        close: Number(v.close),
        volume: v.volume ? Number(v.volume) : undefined
      };
    })
    .filter((c) => isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close))
    .sort((a, b) => a.time - b.time);
}

/** Twelve Data OHLC for XAU/USD. Times are UTC; output is oldest → newest. */
export async function twelveSeries(key: string, tf: Timeframe, limit: number): Promise<Candle[]> {
  const params = new URLSearchParams({
    symbol: 'XAU/USD',
    interval: TD_INTERVAL[tf],
    outputsize: String(Math.min(Math.max(limit, 50), TD_MAX_OUTPUT)),
    timezone: 'UTC',
    order: 'ASC'
  });
  const data = await tdGet<{ values?: TdValue[] }>(`/time_series?${params.toString()}`, key, 20000);
  if (!data.values || data.values.length === 0) throw new Error('Twelve Data: tiada candle');
  const candles = parseTdValues(data.values);
  if (candles.length === 0) throw new Error('Twelve Data: candle tidak sah');
  return candles;
}

function tdUtcStamp(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * The last `outputsize` candles strictly before `endSec` (UTC), oldest → newest.
 * Together with the end cursor this pages backwards through history.
 */
export async function twelveSeriesBefore(key: string, tf: Timeframe, endSec: number, outputsize = TD_MAX_OUTPUT): Promise<Candle[]> {
  const params = new URLSearchParams({
    symbol: 'XAU/USD',
    interval: TD_INTERVAL[tf],
    end_date: tdUtcStamp(endSec),
    outputsize: String(Math.min(Math.max(outputsize, 50), TD_MAX_OUTPUT)),
    timezone: 'UTC',
    order: 'ASC'
  });
  const data = await tdGet<{ values?: TdValue[] }>(`/time_series?${params.toString()}`, key, 30000);
  return parseTdValues(data.values ?? []);
}

/* ------------------------------ Backtest history ------------------------------ */

/** Market-time share of a calendar week for XAU/USD (~23 h × 5 days). Estimates only. */
const TD_MARKET_FRACTION = 0.7;

/** Rough number of candles and 5000-candle pages (≈ credits) for a backtest. */
export function estimateTwelveHistory(tf: Timeframe, days: number): { expected: number; pages: number } {
  const expected = Math.max(1, Math.round((days * 86400 * TD_MARKET_FRACTION) / TD_TF_SECONDS[tf]));
  return { expected, pages: Math.max(1, Math.ceil(expected / TD_MAX_OUTPUT)) };
}

export interface TwelveHistoryProgress {
  pages: number;
  estimatedPages: number;
  candles: number;
  expected: number;
  etaSeconds: number;
}

export interface TwelveHistoryOptions {
  onProgress?: (p: TwelveHistoryProgress) => void;
  signal?: AbortSignal;
  /** Start of the requested range (unix seconds). Default: `toSec` minus `days`. */
  fromSec?: number;
  /** Exclusive end of the requested range (unix seconds). Default: now. */
  toSec?: number;
  /** Override the request pacing (ms between pages). Default follows the plan's per-minute limit. */
  paceMs?: number;
  retryWaitMs?: number;
  maxPages?: number;
}

function abortError(): Error {
  const err = new Error('Backtest dibatalkan');
  err.name = 'AbortError';
  return err;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Multi-year XAU/USD history from Twelve Data for the backtest.
 *
 * Pages backwards with `end_date` (5000 candles per call = 1 credit), paces
 * requests to the plan's per-minute credit limit, retries once the minute
 * quota resets, filters the still-open candle, and throws when coverage is
 * too low so the caller can fall back to Kraken PAXG/USD.
 */
export async function twelveHistory(key: string, tf: Timeframe, days: number, opts: TwelveHistoryOptions = {}): Promise<CandleSet> {
  const k = key.trim();
  if (!k) throw new TdError('Tiada API key Twelve Data.', 'auth');
  const { signal } = opts;
  const nowSec = Math.floor(Date.now() / 1000);
  const rangeEnd = opts.toSec ?? nowSec;
  const from = opts.fromSec ?? rangeEnd - Math.round(days * 86400);
  const spanDays = Math.max(1, (rangeEnd - from) / 86400);
  // Candles must close by the end of the range (or by now for a live range).
  const closeCutoff = opts.toSec ?? nowSec + 5;
  const tfSec = TD_TF_SECONDS[tf];
  const est = estimateTwelveHistory(tf, spanDays);
  const maxPages = opts.maxPages ?? Math.min(140, est.pages * 3 + 6);

  // Pace to the plan's per-minute credit limit (Basic = 8/min). One usage
  // lookup first; if it fails keep the conservative Basic pacing.
  let paceMs = opts.paceMs;
  if (paceMs === undefined) {
    paceMs = TD_BASIC_PACE_MS;
    try {
      const usage = await twelveUsage(k, true);
      paceMs = Math.ceil(60_000 / Math.max(usage.perMinuteLimit, 1)) + 500;
    } catch (err) {
      if (err instanceof TdError && err.kind === 'auth') throw err;
      // usage endpoint unavailable — keep Basic pacing
    }
  }
  const retryWaitMs = opts.retryWaitMs ?? 15_000;

  const byTime = new Map<number, Candle>();
  let pages = 0;
  let endSec = rangeEnd;
  const startedAt = Date.now();
  let lastRequestAt = startedAt;

  while (endSec > from + tfSec && pages < maxPages) {
    if (signal?.aborted) throw abortError();
    const wait = Math.max(0, lastRequestAt + paceMs - Date.now());
    if (wait > 0) await sleep(wait, signal);

    let values: Candle[] = [];
    let attempt = 0;
    for (;;) {
      if (signal?.aborted) throw abortError();
      lastRequestAt = Date.now();
      try {
        values = await twelveSeriesBefore(k, tf, endSec, TD_MAX_OUTPUT);
        break;
      } catch (err) {
        if (err instanceof TdError && err.kind === 'minute' && attempt < 4) {
          attempt++;
          await sleep(retryWaitMs, signal);
          continue;
        }
        throw err;
      }
    }

    pages++;
    if (values.length === 0) break;

    for (const c of values) {
      if (c.time >= from && c.time + tfSec <= closeCutoff) byTime.set(c.time, c);
    }

    const oldest = values[0].time;
    const etaSeconds = Math.round((Math.max(0, est.pages - pages) * paceMs) / 1000);
    // Stop when the requested range start is reached or the symbol history ends.
    if (oldest <= from || values.length < TD_MAX_OUTPUT) {
      opts.onProgress?.({ pages, estimatedPages: est.pages, candles: byTime.size, expected: est.expected, etaSeconds: 0 });
      break;
    }
    endSec = oldest - 1;
    opts.onProgress?.({ pages, estimatedPages: est.pages, candles: byTime.size, expected: est.expected, etaSeconds });
  }

  const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
  const covered = candles.length > 0 ? (rangeEnd - candles[0].time) / 86400 : 0;
  if (candles.length < 500 || covered < spanDays * 0.85) {
    throw new TdError(
      `Sejarah Twelve Data XAU/USD tidak mencukupi (${candles.length.toLocaleString()} candle, ${covered.toFixed(0)} hari)`,
      'other'
    );
  }

  return {
    candles,
    source: 'Twelve Data XAU/USD (backtest)',
    adjusted: false,
    factor: 1,
    fetchedAt: Date.now(),
    cached: false
  };
}
