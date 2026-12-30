/**
 * Tanya Sarah — keyless CORS proxy for Netlify Functions (v2, Web API).
 *
 * This function holds NO API keys and NO secrets. It only wraps public,
 * keyless data sources so the browser can reach them:
 *
 *   GET /api/health
 *   GET /api/quote      → Kraken PAXG ticker → CoinGecko (no-key fallback only;
 *                         spot XAU/USD primary source is Twelve Data BYOK)
 *   GET /api/candles    → Kraken PAXG/USD OHLC (adjusted to PAXG spot, fallback)
 *   GET /api/history    → Kraken PAXG/USD OHLC paging ("since"), adjusted to spot
 *   GET /api/news       → Nasdaq economic calendar (approach used by the "manc"
 *                         project) + central-bank RSS headlines;
 *                         fallback: Forex Factory weekly calendar
 *   GET /api/benchmark  → S&P 500 (^GSPC) monthly closes from Yahoo Finance
 *
 * Twelve Data is BYOK: the user's key stays in their browser (IndexedDB /
 * localStorage) and the browser calls Twelve Data directly. It never reaches
 * this function.
 */

interface Quote {
  bid: number | null;
  ask: number | null;
  last: number;
  source: string;
  timestamp: number;
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

/* ------------------------------ Helpers ------------------------------ */

async function fetchWithTimeout(url: string, timeoutMs = 9000, headers: Record<string, string> = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: 'application/json, text/plain, */*', 'user-agent': 'TanyaSarah/1.0 (+PWA)', ...headers }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, timeoutMs = 9000, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetchWithTimeout(url, timeoutMs, headers);
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return (await res.json()) as T;
}

async function fetchText(url: string, timeoutMs = 9000): Promise<string> {
  const res = await fetchWithTimeout(url, timeoutMs, { accept: 'application/xml, text/xml, */*' });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return await res.text();
}

/** Best-effort in-memory cache for warm function instances. */
const memo = new Map<string, { expires: number; data: unknown }>();

async function cached<T>(key: string, ttlSeconds: number, producer: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memo.get(key);
  if (hit && hit.expires > now) return hit.data as T;
  const data = await producer();
  memo.set(key, { expires: now + ttlSeconds * 1000, data });
  if (memo.size > 400) memo.clear();
  return data;
}

/** Best-effort per-IP rate limiter (in-memory, per function instance). */
const buckets = new Map<string, { count: number; reset: number }>();
function rateLimited(ip: string, limit = 240, windowMs = 60_000): boolean {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || b.reset < now) {
    buckets.set(ip, { count: 1, reset: now + windowMs });
    if (buckets.size > 5000) buckets.clear();
    return false;
  }
  b.count++;
  return b.count > limit;
}

function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

function hashId(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/* ------------------------------ Quotes (fallback only) ------------------------------ */

async function krakenTicker(): Promise<Quote> {
  const url = 'https://api.kraken.com/0/public/Ticker?pair=PAXGUSD';
  const data = await fetchJson<{ error?: string[]; result?: Record<string, { c?: string[]; b?: string[]; a?: string[] }> }>(url);
  if (data.error && data.error.length > 0) throw new Error(`Kraken: ${data.error.join(', ')}`);
  const entry = Object.entries(data.result ?? {}).find(([k]) => k !== 'last')?.[1];
  const mid = Number(entry?.c?.[0] ?? entry?.b?.[0]);
  if (!isFinite(mid) || mid <= 0) throw new Error('Kraken ticker: no price');
  return { bid: null, ask: null, last: mid, source: 'Kraken PAXG/USD proxy (fallback, tanpa key)', timestamp: Date.now() };
}

async function coinGecko(): Promise<Quote> {
  const url = 'https://api.coingecko.com/api/v3/simple/price?ids=pax-gold&vs_currencies=usd';
  const data = await fetchJson<{ 'pax-gold'?: { usd?: number } }>(url);
  const price = Number(data['pax-gold']?.usd);
  if (!isFinite(price) || price <= 0) throw new Error('CoinGecko: no price');
  return { bid: null, ask: null, last: price, source: 'CoinGecko PAXG proxy (last fallback, tanpa key)', timestamp: Date.now() };
}

/** No-key fallback quote. XAU/USD primary spot comes from Twelve Data BYOK in the browser. */
async function getQuote(): Promise<Quote> {
  for (const fn of [krakenTicker, coinGecko]) {
    try {
      return await fn();
    } catch {
      // try the next source
    }
  }
  throw new Error('All quote sources failed');
}

/* ------------------------------ Candles ------------------------------ */

const TF_INTERVAL_MIN: Record<string, number> = { H4: 240, H1: 60, M15: 15, M5: 5 };

async function krakenOhlc(intervalMin: number, since?: number): Promise<{ candles: Candle[]; last: number }> {
  const url = new URL('https://api.kraken.com/0/public/OHLC');
  url.searchParams.set('pair', 'PAXGUSD');
  url.searchParams.set('interval', String(intervalMin));
  if (since !== undefined) url.searchParams.set('since', String(since));
  const data = await fetchJson<{ error?: string[]; result?: Record<string, unknown> }>(url.toString());
  if (data.error && data.error.length > 0) throw new Error(`Kraken: ${data.error.join(', ')}`);
  const result = data.result ?? {};
  const rows = Object.entries(result).find(([k, v]) => k !== 'last' && Array.isArray(v))?.[1] as unknown[][] | undefined;
  if (!rows) throw new Error('Kraken: no rows');
  const candles: Candle[] = rows.map((r) => ({
    time: Number(r[0]),
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
    volume: Number(r[6])
  }));
  return { candles, last: Number(result.last) };
}

/**
 * Kraken PAXG/USD adjusted to XAU/USD spot:
 *   adjusted = PAXG × (spot XAU/USD / current PAXG)
 * If no spot is available the candles are returned unadjusted and labelled so.
 */
async function krakenAdjusted(
  intervalMin: number,
  since?: number
): Promise<{ candles: Candle[]; last: number; factor: number; spot: number | null; paxgNow: number; adjusted: boolean; quote: Quote | null }> {
  const [kraken, quoteRes] = await Promise.all([
    krakenOhlc(intervalMin, since),
    getQuote().catch(() => null)
  ]);
  const paxgNow = kraken.candles.length > 0 ? kraken.candles[kraken.candles.length - 1].close : quoteRes?.last ?? 0;
  const spot = quoteRes ? (quoteRes.bid !== null && quoteRes.ask !== null ? (quoteRes.bid + quoteRes.ask) / 2 : quoteRes.last) : null;
  const factor = spot !== null && paxgNow > 0 ? spot / paxgNow : 1;
  const adjusted = spot !== null && paxgNow > 0;
  return {
    candles: kraken.candles.map((c) => ({
      ...c,
      open: round5(c.open * factor),
      high: round5(c.high * factor),
      low: round5(c.low * factor),
      close: round5(c.close * factor)
    })),
    last: kraken.last,
    factor,
    spot,
    paxgNow,
    adjusted,
    quote: quoteRes
  };
}

/* ------------------------------ News ------------------------------ */

interface NewsItem {
  id: string;
  title: string;
  country: string;
  impact: 'high' | 'medium' | 'low' | 'holiday';
  date: string;
  forecast?: string;
  previous?: string;
  link?: string;
}

interface NasdaqRow {
  eventName?: string;
  country?: string;
  gmt?: string;
  consensus?: string;
  previous?: string;
}

const HIGH_IMPACT = /rate decision|fomc|monetary policy|nonfarm payrolls|non-farm payrolls|unemployment rate|^cpi\b|core cpi|core pce|^gdp\b|gdp growth|interest rate decision|fed chair|ecb press conference/i;
const MEDIUM_IMPACT = /cpi|ppi|pce|inflation|price index|pmi|retail sales|jobless claims|employment change|adp|jolt|average hourly earnings|consumer confidence|ifo|zew|trade balance|industrial production|durable goods|housing|building permits|treasury|speaks|minutes|gdp/i;

const CURRENCY_MAP: Record<string, string> = {
  us: 'USD',
  'united states': 'USD',
  'euro zone': 'EUR',
  'euro area': 'EUR',
  eu: 'EUR',
  germany: 'EUR',
  france: 'EUR',
  italy: 'EUR',
  spain: 'EUR',
  uk: 'GBP',
  'united kingdom': 'GBP',
  japan: 'JPY',
  china: 'CNY',
  canada: 'CAD',
  australia: 'AUD',
  'new zealand': 'NZD',
  switzerland: 'CHF'
};

function currencyOf(country: string | undefined): string {
  const key = (country ?? '').trim().toLowerCase();
  return CURRENCY_MAP[key] ?? (country ?? '').trim().toUpperCase().slice(0, 3);
}

function cleanValue(v: string | undefined): string {
  return (v ?? '').replace(/&nbsp;/g, '').trim();
}

/** Eastern wall-clock time → UTC ISO string (handles EST/EDT). */
function easternToUtcIso(dayIso: string, clock: string): string {
  const [y, m, d] = dayIso.split('-').map(Number);
  const match = /^(\d{1,2}):(\d{2})$/.exec((clock ?? '').trim());
  const hh = match ? Number(match[1]) : 0;
  const mm = match ? Number(match[2]) : 0;
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offsetMin = easternOffsetMinutes(new Date(guess));
  return new Date(guess - offsetMin * 60_000).toISOString();
}

function easternOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const nyAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return Math.round((nyAsUtc - at.getTime()) / 60_000);
}

function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86400_000).toISOString().slice(0, 10);
}

/**
 * Nasdaq public economic calendar. Quirk (as documented in the "manc" project):
 * date=D returns the previous day's events, so we request D+1 for each day D.
 * Rows have no importance field, so importance comes from regexes on the name.
 */
async function nasdaqCalendar(): Promise<NewsItem[]> {
  const offsets = [-1, 0, 1, 2, 3, 4, 5, 6];
  const days = offsets.map((o) => isoDay(o));
  const results = await Promise.all(
    days.map(async (day) => {
      const requested = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10);
      try {
        const data = await fetchJson<{ data?: { rows?: NasdaqRow[] } }>(
          `https://api.nasdaq.com/api/calendar/economicevents?date=${requested}`,
          6500,
          { origin: 'https://www.nasdaq.com', referer: 'https://www.nasdaq.com/' }
        );
        return { day, rows: data.data?.rows ?? [] };
      } catch {
        return { day, rows: [] as NasdaqRow[] };
      }
    })
  );
  const events: NewsItem[] = [];
  const seen = new Set<string>();
  let daysOk = 0;
  for (const { day, rows } of results) {
    if (rows.length > 0) daysOk++;
    for (const row of rows) {
      const title = cleanValue(row.eventName);
      if (!title) continue;
      let impact: NewsItem['impact'] | null = null;
      if (HIGH_IMPACT.test(title)) impact = 'high';
      else if (MEDIUM_IMPACT.test(title)) impact = 'medium';
      if (!impact) continue;
      const date = easternToUtcIso(day, row.gmt ?? '');
      const id = hashId(`nasdaq|${title}|${date}`);
      if (seen.has(id)) continue;
      seen.add(id);
      events.push({
        id,
        title,
        country: currencyOf(row.country),
        impact,
        date,
        forecast: cleanValue(row.consensus),
        previous: cleanValue(row.previous)
      });
    }
  }
  // A healthy Nasdaq response covers the whole window; a single stray day is not trusted.
  if (daysOk < Math.ceil(days.length / 2) || events.length === 0) throw new Error('Nasdaq calendar unavailable');
  events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return events;
}

interface RawFfEvent {
  title?: string;
  country?: string;
  impact?: string;
  date?: string;
  forecast?: string;
  previous?: string;
}

async function forexFactoryCalendar(): Promise<NewsItem[]> {
  const urls = [
    'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
    'https://nfs.faireconomy.media/ff_calendar_nextweek.json'
  ];
  const all: NewsItem[] = [];
  const seen = new Set<string>();
  let ok = 0;
  for (const url of urls) {
    try {
      const raw = await fetchJson<RawFfEvent[]>(url, 8000);
      ok++;
      for (const e of raw) {
        const impact = (e.impact ?? '').toLowerCase();
        if (!e.title || !e.date) continue;
        if (impact !== 'high' && impact !== 'medium' && impact !== 'holiday') continue;
        const iso = new Date(e.date).toISOString();
        const id = hashId(`${e.title}|${iso}`);
        if (seen.has(id)) continue;
        seen.add(id);
        all.push({
          id,
          title: e.title,
          country: e.country ?? '',
          impact,
          date: iso,
          forecast: e.forecast ?? '',
          previous: e.previous ?? ''
        });
      }
    } catch {
      // try the next feed
    }
  }
  if (ok === 0) throw new Error('Forex Factory feeds unavailable');
  all.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return all;
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

/** Central-bank RSS headlines (same feeds the "manc" project reads). Low impact: no blackout. */
async function rssHeadlines(): Promise<NewsItem[]> {
  const feeds = [
    { name: 'Fed', url: 'https://www.federalreserve.gov/feeds/press_all.xml' },
    { name: 'ECB', url: 'https://www.ecb.europa.eu/rss/press.html' },
    { name: 'BoE', url: 'https://www.bankofengland.co.uk/rss/news' }
  ];
  const out: NewsItem[] = [];
  const seen = new Set<string>();
  const results = await Promise.all(
    feeds.map(async (f) => {
      try {
        return { feed: f.name, xml: await fetchText(f.url, 6500) };
      } catch {
        return { feed: f.name, xml: '' };
      }
    })
  );
  for (const { feed, xml } of results) {
    const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? [];
    for (const item of items.slice(0, 4)) {
      const title = decodeXml(/<title[^>]*>([\s\S]*?)<\/title>/.exec(item)?.[1] ?? '');
      const pub = decodeXml(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/.exec(item)?.[1] ?? '');
      const link = decodeXml(/<link[^>]*>([\s\S]*?)<\/link>/.exec(item)?.[1] ?? '');
      const parsed = Date.parse(pub);
      if (!title || !isFinite(parsed)) continue;
      const id = hashId(`rss|${feed}|${title}`);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title: `${feed}: ${title}`,
        country: feed === 'Fed' ? 'USD' : feed === 'ECB' ? 'EUR' : 'GBP',
        impact: 'low',
        date: new Date(parsed).toISOString(),
        link: /^https?:\/\//.test(link) ? link : undefined
      });
    }
  }
  out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return out.slice(0, 12);
}

async function fetchNews(): Promise<{ events: NewsItem[]; source: string }> {
  let events: NewsItem[] = [];
  let source = '';
  try {
    events = await nasdaqCalendar();
    source = 'manc-style: Nasdaq economic calendar + RSS bank pusat (via Netlify Function)';
  } catch {
    events = await forexFactoryCalendar();
    source = 'Forex Factory calendar (fallback, via Netlify Function)';
  }
  try {
    const headlines = await rssHeadlines();
    const seen = new Set(events.map((e) => e.id));
    for (const h of headlines) {
      if (!seen.has(h.id)) {
        events.push(h);
        seen.add(h.id);
      }
    }
  } catch {
    // headlines are optional
  }
  return { events, source };
}

/* ------------------------------ Benchmark ------------------------------ */

interface YahooChart {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
    error?: { description?: string };
  };
}

async function fetchBenchmark(): Promise<{
  symbol: string;
  source: string;
  points: Array<{ date: string; close: number }>;
  return12mPct: number;
}> {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=1y&interval=1mo';
  const data = await fetchJson<YahooChart>(url, 9000);
  const result = data.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const points = stamps
    .map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: Number(closes[i]) }))
    .filter((p) => isFinite(p.close) && p.close > 0);
  if (points.length < 2) throw new Error('Yahoo Finance: no ^GSPC data');
  const first = points[0].close;
  const last = points[points.length - 1].close;
  return {
    symbol: '^GSPC',
    source: 'Yahoo Finance (^GSPC, monthly closes)',
    points,
    return12mPct: ((last - first) / first) * 100
  };
}

/* ------------------------------ Router ------------------------------ */

function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type, accept',
      'access-control-max-age': '86400'
    }
  });
}

/** Accept both /api/<route> (Vite dev) and /.netlify/functions/api/<route> (Netlify). */
function routeOf(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '');
  const match = /\/api\/([^/]+)$/.exec(clean);
  if (match) return match[1];
  if (/\/api$/.test(clean) || /\/\.netlify\/functions\/api$/.test(clean)) return '';
  return clean.replace(/^\/+/, '').split('/')[0] ?? '';
}

export default async function handler(request: Request): Promise<Response> {
  const respond = (data: unknown, status = 200, extra: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...JSON_HEADERS, 'access-control-allow-origin': '*', ...extra }
    });

  if (request.method === 'OPTIONS') return preflight();
  if (request.method !== 'GET') return respond({ error: 'Method not allowed' }, 405);

  const url = new URL(request.url);
  const route = routeOf(url.pathname);

  const ip =
    request.headers.get('x-nf-client-connection-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown';
  if (route !== 'health' && rateLimited(ip)) {
    return respond({ error: 'Rate limit exceeded. Cuba sebentar lagi.' }, 429, { 'retry-after': '60' });
  }

  try {
    if (route === 'health') {
      return respond({
        ok: true,
        service: 'tanya-sarah-netlify-fallback',
        secrets: 'none (keyless fallback proxy)',
        twelveData: 'BYOK client-side (spot, candles, signals, backtest)',
        time: new Date().toISOString()
      });
    }

    if (route === 'quote') {
      const quote = await cached('quote', 10, () => getQuote());
      return respond(quote);
    }

    if (route === 'candles') {
      const tf = (url.searchParams.get('tf') ?? 'H1').toUpperCase();
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 500), 50), 5000);
      if (!TF_INTERVAL_MIN[tf]) return respond({ error: 'Invalid tf. Use H4, H1, M15 or M5.' }, 400);
      const data = await cached(`candles:${tf}:${limit}`, 55, async () => {
        const k = await krakenAdjusted(TF_INTERVAL_MIN[tf]);
        return {
          candles: k.candles.slice(0, -1).slice(-limit), // drop the still-forming candle
          source: k.adjusted ? 'Kraken PAXG/USD (dilaraskan, fallback tanpa key)' : 'Kraken PAXG/USD (tanpa pelarasan, fallback)',
          adjusted: k.adjusted,
          factor: k.factor,
          spot: k.spot,
          timestamp: Date.now()
        };
      });
      return respond(data);
    }

    if (route === 'history') {
      const intervalMin = Number(url.searchParams.get('interval') ?? 15);
      const since = Number(url.searchParams.get('since') ?? Math.floor(Date.now() / 1000) - 30 * 86400);
      if (![1, 5, 15, 30, 60, 240].includes(intervalMin)) return respond({ error: 'Invalid interval.' }, 400);
      const data = await cached(`history:${intervalMin}:${since}`, 21600, async () => {
        const k = await krakenAdjusted(intervalMin, since);
        return {
          candles: k.candles.slice(0, -1), // drop the still-forming candle
          last: k.last,
          factor: k.factor,
          spot: k.spot,
          adjusted: k.adjusted,
          source: k.adjusted ? 'Kraken PAXG/USD (dilaraskan, fallback tanpa key)' : 'Kraken PAXG/USD (tanpa pelarasan, fallback)'
        };
      });
      return respond(data);
    }

    if (route === 'news') {
      const data = await cached('news', 300, fetchNews);
      return respond(data);
    }

    if (route === 'benchmark') {
      const data = await cached('benchmark', 3600, fetchBenchmark);
      return respond(data);
    }

    return respond({ error: 'Not found' }, 404);
  } catch (err) {
    return respond({ error: err instanceof Error ? err.message : 'Upstream error' }, 502);
  }
}
