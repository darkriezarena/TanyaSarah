import type { Candle, CandleSet, Quote, Timeframe } from './types';
import { PIP_SIZE } from './indicators';
import { demoQuote, generateDemoCandles } from './demo';
import { cacheGet, cacheSet } from './store';
import { TD_CACHE_TTL_MS, emitTdUsageChanged, twelveHistory, twelveQuote, twelveSeries } from './twelvedata';
import { fmtDate } from './format';

export const TF_SECONDS: Record<Timeframe, number> = { H4: 14400, H1: 3600, M15: 900, M5: 300 };

/** Cache TTL for Twelve Data OHLC (kept for UI/documentation parity with twelvedata.ts). */
export const OHLC_CACHE_TTL_MS = TD_CACHE_TTL_MS;

const ENV = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;
const PROXY = (ENV.VITE_PROXY_URL ?? '').replace(/\/$/, '');

async function apiGet<T>(path: string, timeoutMs = 15000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${PROXY}${path}`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface RawQuote {
  bid?: number | null;
  ask?: number | null;
  last?: number;
  close?: number;
  price?: number;
  source?: string;
  timestamp?: number;
  cached?: boolean;
}

let lastQuote: { last: number; since: number } | null = null;

export function normalizeQuote(raw: RawQuote): Quote {
  const last = Number(raw.last ?? raw.close ?? raw.price);
  const rawBid = Number(raw.bid);
  const rawAsk = Number(raw.ask);
  const hasBidAsk = isFinite(rawBid) && isFinite(rawAsk) && rawBid > 0 && rawAsk > 0;
  const fallbackLast = hasBidAsk ? (rawBid + rawAsk) / 2 : NaN;
  const price = isFinite(last) && last > 0 ? last : fallbackLast;
  if (!isFinite(price) || price <= 0) throw new Error('Invalid quote');
  const now = Date.now();
  const timestamp = raw.timestamp ? (raw.timestamp < 1e12 ? raw.timestamp * 1000 : raw.timestamp) : now;
  let flatline = false;
  if (lastQuote && Math.abs(lastQuote.last - price) < 0.005) {
    flatline = now - lastQuote.since > 90_000;
  } else {
    lastQuote = { last: price, since: now };
  }
  return {
    symbol: 'XAU/USD',
    bid: hasBidAsk ? rawBid : null,
    ask: hasBidAsk ? rawAsk : null,
    last: price,
    spreadPips: hasBidAsk ? Math.abs(rawAsk - rawBid) / PIP_SIZE : null,
    source: raw.source ?? 'unknown',
    timestamp,
    stale: now - timestamp > 120_000,
    flatline,
    cached: raw.cached === true
  };
}

/**
 * Spot quote order: Twelve Data /quote (BYOK, cached 60 s) → keyless Kraken PAXG
 * fallback proxy (no key) → offline demo. The spot spread is informational only;
 * signal approval uses the manual JustMarkets broker spread from Settings.
 */
export async function fetchQuote(twelveKey = ''): Promise<Quote> {
  const key = twelveKey.trim();
  if (key) {
    try {
      return normalizeQuote(await twelveQuote(key));
    } catch {
      // next source
    }
  }
  try {
    const raw = await apiGet<RawQuote>('/api/quote', 12000);
    return normalizeQuote(raw);
  } catch {
    // offline fallback
  }
  const demo = generateDemoCandles(300, 2, 11);
  const q = demoQuote(demo);
  q.source = 'demo (offline fallback)';
  q.stale = true;
  return q;
}

interface CandleResponse {
  candles: Candle[];
  source: string;
  adjusted?: boolean;
  factor?: number;
  timestamp?: number;
}

export function dropIncomplete(candles: Candle[], tfSeconds: number, nowMs = Date.now()): Candle[] {
  const nowSec = nowMs / 1000;
  return candles.filter((c) => c.time + tfSeconds <= nowSec + 5);
}

function sanitizeCandles(raw: Candle[]): Candle[] {
  return raw
    .filter((c) => isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close))
    .sort((a, b) => a.time - b.time);
}

const candleCache = new Map<string, { set: CandleSet; at: number }>();

interface StoredCandleCache {
  set: CandleSet;
  expiresAt: number;
}

/**
 * OHLC candles.
 *  1. Twelve Data (BYOK) with IndexedDB cache: M5=5m, M15=15m, H1=1h, H4=4h.
 *     Cached results carry `cached: true` so the UI can label them.
 *  2. Keyless Netlify proxy → Kraken PAXG/USD adjusted to XAU/USD spot (45 s memo).
 *  3. Offline demo (labelled).
 */
export async function fetchCandles(tf: Timeframe, limit = 500, twelveKey = ''): Promise<CandleSet> {
  const key = twelveKey.trim();
  let staleCache: CandleSet | null = null;

  if (key) {
    const cacheKey = `ohlc:${tf}:${limit}`;
    try {
      const hit = await cacheGet<StoredCandleCache>(cacheKey);
      if (hit && hit.set && hit.set.candles.length >= 50) {
        if (hit.expiresAt > Date.now()) return { ...hit.set, cached: true };
        staleCache = hit.set;
      }
    } catch {
      // cache unavailable
    }
    try {
      const raw = await twelveSeries(key, tf, limit);
      const clean = dropIncomplete(sanitizeCandles(raw), TF_SECONDS[tf]);
      if (clean.length >= 50) {
        const now = Date.now();
        const set: CandleSet = {
          candles: clean,
          source: 'Twelve Data XAU/USD',
          adjusted: false,
          factor: 1,
          fetchedAt: now,
          cached: false
        };
        await cacheSet(cacheKey, { set, expiresAt: now + TD_CACHE_TTL_MS[tf] } satisfies StoredCandleCache);
        return set;
      }
    } catch {
      // fall through to the keyless proxy
    }
  }

  const memoKey = `${tf}:${limit}:${key ? 'k' : 'n'}`;
  const cached = candleCache.get(memoKey);
  if (cached && Date.now() - cached.at < 45_000) return cached.set;

  try {
    const res = await apiGet<CandleResponse>(`/api/candles?tf=${tf}&limit=${limit}`, 20000);
    const clean = dropIncomplete(sanitizeCandles(res.candles), TF_SECONDS[tf]);
    if (clean.length < 50) throw new Error('Not enough candles');
    const set: CandleSet = {
      candles: clean,
      source: res.source ?? 'unknown',
      adjusted: res.adjusted ?? false,
      factor: res.factor ?? 1,
      fetchedAt: Date.now(),
      cached: false
    };
    candleCache.set(memoKey, { set, at: Date.now() });
    return set;
  } catch {
    if (staleCache) return { ...staleCache, cached: true };
    const days = tf === 'H4' ? 720 : tf === 'H1' ? 240 : 45;
    const candles = generateDemoCandles(TF_SECONDS[tf], days, 21);
    const set: CandleSet = {
      candles,
      source: 'demo synthetic (offline fallback)',
      adjusted: false,
      factor: 1,
      fetchedAt: Date.now(),
      cached: false
    };
    candleCache.set(memoKey, { set, at: Date.now() });
    return set;
  }
}

/** Human-readable provenance label, including cache/stale markers. */
export function sourceLabel(set: CandleSet | null | undefined, now = Date.now()): string {
  if (!set) return '—';
  const parts = [set.source];
  if (set.adjusted) parts.push(`adjusted ×${set.factor.toFixed(4)}`);
  if (set.cached) parts.push('cache');
  parts.push(`dikemas kini ${fmtDate(set.fetchedAt)} MYT`);
  const ageMin = (now - set.fetchedAt) / 60_000;
  if (ageMin > 15) parts.push(`basi ${Math.round(ageMin)}m`);
  else if (ageMin > 1 && set.cached) parts.push(`${Math.round(ageMin)}m lepas`);
  return parts.join(' · ');
}

export function resample(candles: Candle[], targetSeconds: number): Candle[] {
  if (candles.length === 0) return [];
  const out: Candle[] = [];
  let bucket = -1;
  let current: Candle | null = null;
  for (const c of candles) {
    const b = Math.floor(c.time / targetSeconds) * targetSeconds;
    if (b !== bucket || !current) {
      if (current) out.push(current);
      bucket = b;
      current = { time: b, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? 0 };
    } else {
      current.high = Math.max(current.high, c.high);
      current.low = Math.min(current.low, c.low);
      current.close = c.close;
      current.volume = (current.volume ?? 0) + (c.volume ?? 0);
    }
  }
  if (current) out.push(current);
  return out;
}

export interface HistoryProgress {
  pages: number;
  candles: number;
  expected: number;
  /** Estimated seconds left (Twelve Data paging only). */
  etaSeconds?: number;
  estimatedPages?: number;
}

/**
 * Load Kraken PAXG/USD candles through the keyless proxy and adjust them to spot.
 * The proxy returns at most 720 candles per call, so this pages with the
 * "since" cursor. Partial coverage is returned with the real source label.
 */
export async function loadHistory(
  intervalMin: number,
  days: number,
  onProgress?: (p: HistoryProgress) => void,
  maxPages = 320,
  range?: { fromSec: number; toSec: number }
): Promise<CandleSet> {
  const nowSec = range?.toSec ?? Math.floor(Date.now() / 1000);
  const from = range?.fromSec ?? nowSec - days * 86400;
  const cutoff = range ? range.toSec : nowSec + 5;
  const expected = Math.min(1_000_000, Math.floor((nowSec - from) / (intervalMin * 60)));
  const map = new Map<number, Candle>();
  let since = from;
  let pages = 0;
  let factor = 1;
  let adjusted = true;
  let source = 'Kraken PAXG/USD (adjusted to spot)';

  while (since < nowSec && pages < maxPages) {
    const res = await apiGet<{
      candles: Candle[];
      last?: number;
      factor?: number;
      source?: string;
      adjusted?: boolean;
    }>(`/api/history?interval=${intervalMin}&since=${since}`, 25000);
    pages++;
    factor = res.factor ?? factor;
    adjusted = res.adjusted ?? adjusted;
    source = res.source ?? source;
    const raw = res.candles ?? [];
    for (const c of raw) {
      if (c.time >= from && c.time + intervalMin * 60 <= cutoff) map.set(c.time, c);
    }
    onProgress?.({ pages, candles: map.size, expected });
    const last = res.last;
    if (!last || last <= since || raw.length === 0) break;
    since = last;
    await new Promise((r) => setTimeout(r, 120));
  }

  const candles = [...map.values()].sort((a, b) => a.time - b.time);
  const adjustedCandles: Candle[] = adjusted
    ? candles.map((c) => ({
        ...c,
        open: round5(c.open * factor),
        high: round5(c.high * factor),
        low: round5(c.low * factor),
        close: round5(c.close * factor)
      }))
    : candles;

  return {
    candles: adjustedCandles,
    source,
    adjusted,
    factor,
    fetchedAt: Date.now(),
    cached: false
  };
}

/** Backtest history from Twelve Data stays cached for 12 hours so re-runs cost 0 credits. */
export const BACKTEST_CACHE_TTL_MS = 12 * 60 * 60_000;

/**
 * Backtest history from Twelve Data XAU/USD (BYOK), paged back 5000 candles
 * per call (1 credit each). Results are cached in IndexedDB for 12 hours.
 * Throws when the key is missing, credits run out or history is too short;
 * the caller then falls back to the keyless Kraken PAXG route.
 */
export async function loadHistoryTwelve(
  tf: Timeframe,
  days: number,
  twelveKey: string,
  onProgress?: (p: HistoryProgress) => void,
  signal?: AbortSignal,
  options: {
    paceMs?: number;
    retryWaitMs?: number;
    maxPages?: number;
    /** Selected date range (unix seconds); overrides the default "last N days". */
    range?: { fromSec: number; toSec: number };
  } = {}
): Promise<CandleSet> {
  const key = twelveKey.trim();
  if (!key) throw new Error('Tiada API key Twelve Data.');
  const cacheKey = options.range
    ? `backtest:twelve:v2:${tf}:${options.range.fromSec}:${options.range.toSec}`
    : `backtest:twelve:v2:${tf}:d${days}`;
  const hit = await cacheGet<{ set: CandleSet; expiresAt: number }>(cacheKey);
  if (hit && hit.set && hit.set.candles.length > 1000 && hit.expiresAt > Date.now()) {
    onProgress?.({ pages: 0, candles: hit.set.candles.length, expected: hit.set.candles.length, etaSeconds: 0 });
    return { ...hit.set, cached: true };
  }
  const set = await twelveHistory(key, tf, days, {
    signal,
    fromSec: options.range?.fromSec,
    toSec: options.range?.toSec,
    paceMs: options.paceMs,
    retryWaitMs: options.retryWaitMs,
    maxPages: options.maxPages,
    onProgress: (p) =>
      onProgress?.({
        pages: p.pages,
        candles: p.candles,
        expected: p.expected,
        etaSeconds: p.etaSeconds,
        estimatedPages: p.estimatedPages
      })
  });
  await cacheSet(cacheKey, { set, expiresAt: Date.now() + BACKTEST_CACHE_TTL_MS });
  emitTdUsageChanged();
  return set;
}

function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

export function coverageDays(candles: Candle[]): number {
  if (candles.length < 2) return 0;
  return (candles[candles.length - 1].time - candles[0].time) / 86400;
}

export interface BenchmarkData {
  symbol: string;
  source: string;
  points: Array<{ date: string; close: number }>;
  return12mPct: number;
}

/** S&P 500 reference from the keyless proxy (Yahoo Finance ^GSPC). Optional. */
export async function fetchBenchmark(): Promise<BenchmarkData> {
  return apiGet<BenchmarkData>('/api/benchmark', 12000);
}
