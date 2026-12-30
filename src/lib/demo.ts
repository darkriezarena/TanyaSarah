import type { Candle, NewsEvent, Quote } from './types';

/** Deterministic PRNG so offline demo data and backtests are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Generate synthetic 24/7 candles for offline demos and backtests.
 * This data is labelled "demo" everywhere and is never presented as live.
 */
export function generateDemoCandles(
  tfSeconds: number,
  days = 760,
  seed = 42,
  endTime = Math.floor(Date.now() / 1000)
): Candle[] {
  const rand = mulberry32(seed);
  const count = Math.floor((days * 86400) / tfSeconds);
  const start = Math.floor(endTime / tfSeconds) * tfSeconds - count * tfSeconds;
  const candles: Candle[] = [];

  let price = 2350;
  let drift = 0;
  let vol = 0.9;
  let regimeLeft = 500;
  const scale = Math.sqrt(tfSeconds / 3600);

  for (let i = 0; i < count; i++) {
    if (regimeLeft <= 0) {
      regimeLeft = 400 + Math.floor(rand() * 1400);
      const choice = rand();
      drift = choice < 0.38 ? 0.09 : choice < 0.76 ? -0.09 : 0;
      vol = 0.6 + rand() * 1.4;
    }
    regimeLeft--;
    const time = start + i * tfSeconds;
    const hourUtc = new Date(time * 1000).getUTCHours();
    // Thin liquidity outside the London/NY overlap.
    const sessionFactor = hourUtc >= 7 && hourUtc <= 20 ? 1 : 0.45;
    const stepVol = vol * scale * sessionFactor;
    const ret = drift * scale * 0.5 + gaussian(rand) * stepVol;
    const open = price;
    const close = Math.max(300, open + ret);
    const wick = Math.abs(gaussian(rand)) * stepVol * 0.8 + 0.15 * scale;
    const high = Math.max(open, close) + wick * (0.4 + rand());
    const low = Math.min(open, close) - wick * (0.4 + rand());
    const volume = Math.round((400 + rand() * 1600) * sessionFactor);
    candles.push({
      time,
      open: round2(open),
      high: round2(high),
      low: round2(low),
      close: round2(close),
      volume
    });
    price = close;
  }
  return candles;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function demoQuote(candles: Candle[]): Quote {
  const last = candles[candles.length - 1];
  const spread = 0.25;
  return {
    symbol: 'XAU/USD',
    bid: round2(last.close),
    ask: round2(last.close + spread),
    last: round2(last.close),
    spreadPips: 1.8,
    source: 'demo',
    timestamp: Date.now(),
    stale: false,
    flatline: false
  };
}

function nextFriday(now: Date): Date {
  const d = new Date(now);
  const diff = (5 - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + diff);
  d.setUTCHours(12, 30, 0, 0);
  return d;
}

/** Sample calendar, used only when the live calendar proxy fails. Clearly labelled. */
export function demoNews(now = Date.now()): NewsEvent[] {
  const base = new Date(now);
  const at = (offsetHours: number, min = 0): string => {
    const d = new Date(base);
    d.setUTCHours(d.getUTCHours() + offsetHours, min, 0, 0);
    return d.toISOString();
  };
  const nfp = nextFriday(base);
  return [
    {
      id: 'demo-nfp',
      title: 'Non-Farm Payrolls (demo)',
      country: 'USD',
      impact: 'high',
      date: nfp.toISOString(),
      forecast: '180K',
      previous: '175K'
    },
    {
      id: 'demo-cpi',
      title: 'US CPI m/m (demo)',
      country: 'USD',
      impact: 'high',
      date: at(26, 0)
    },
    {
      id: 'demo-claims',
      title: 'US Unemployment Claims (demo)',
      country: 'USD',
      impact: 'medium',
      date: at(5, 0)
    },
    {
      id: 'demo-fomc',
      title: 'FOMC Statement (demo)',
      country: 'USD',
      impact: 'high',
      date: at(52, 0)
    }
  ];
}
