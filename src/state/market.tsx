import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fetchCandles, fetchQuote } from '../lib/data';
import { analyzeMarket, configFromSettings, prepare, triggerTimeframe, type MarketAnalysis } from '../lib/engine';
import { newsStatus, type NewsStatus } from '../lib/news';
import { demoNews } from '../lib/demo';
import { notify } from '../lib/alerts';
import { loadSettings, saveSettings } from '../lib/store';
import { sessionInfo, type SessionInfo } from '../lib/time';
import type { CandleSet, NewsEvent, Quote, Settings, Timeframe, TradingMode } from '../lib/types';

export interface MarketValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  quote: Quote | null;
  candles: Record<Timeframe, CandleSet | null>;
  /** Fetch a timeframe on demand (cache-aware) — used by Chart / Active Trade. */
  ensureCandles: (tf: Timeframe) => void;
  analyses: Record<TradingMode, MarketAnalysis | null>;
  news: NewsEvent[];
  newsSource: string;
  newsStatus: NewsStatus;
  session: SessionInfo;
  now: number;
  loading: boolean;
  lastRefresh: number;
  refresh: () => void;
}

const MarketContext = createContext<MarketValue | null>(null);

export function MarketProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [candles, setCandles] = useState<Record<Timeframe, CandleSet | null>>({
    H4: null,
    H1: null,
    M15: null,
    M5: null
  });
  const candlesRef = useRef(candles);
  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);
  const [news, setNews] = useState<NewsEvent[]>([]);
  const [newsSource, setNewsSource] = useState('loading');
  const [now, setNow] = useState(() => Date.now());
  const [tick, setTick] = useState(() => Date.now());
  const [lastRefresh, setLastRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const alerted = useRef<Set<string>>(new Set());

  useEffect(() => {
    void loadSettings().then((s) => {
      setSettings(s);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    const id2 = setInterval(() => setTick(Date.now()), 15000);
    return () => {
      clearInterval(id);
      clearInterval(id2);
    };
  }, []);

  // Spot quote: Twelve Data /quote (BYOK, cached 60 s). Poll every 20 s; the
  // quote function returns the 60 s cache without spending credits.
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    const loadQuote = async () => {
      const q = await fetchQuote(settings.twelveDataKey);
      if (!cancelled) setQuote(q);
    };
    void loadQuote();
    const id = setInterval(loadQuote, 20000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [settings?.staleSeconds, settings?.twelveDataKey, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Candles: only the timeframes needed for the active mode (H4, H1 and the
  // trigger TF: M15 for Intraday, M5 for Scalping). Other timeframes are
  // fetched on demand via ensureCandles() and served from the cache (M5 5m,
  // M15 15m, H1 1h, H4 4h) to protect the 800 calls/day quota.
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    const trigger = triggerTimeframe(settings.mode);
    const tfs: Timeframe[] = ['H4', 'H1', trigger];
    const key = settings.twelveDataKey;
    const load = async () => {
      const results = await Promise.all(tfs.map((tf) => fetchCandles(tf, 500, key)));
      if (cancelled) return;
      setCandles((prev) => {
        const next = { ...prev };
        tfs.forEach((tf, idx) => {
          next[tf] = results[idx];
        });
        return next;
      });
      setLastRefresh(Date.now());
    };
    void load();
    const id = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [refreshKey, settings?.mode, settings?.twelveDataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const ensureCandles = useCallback(
    (tf: Timeframe) => {
      if (!settings) return;
      const key = settings.twelveDataKey;
      void fetchCandles(tf, 500, key).then((set) => {
        setCandles((prev) => ({ ...prev, [tf]: set }));
      });
    },
    [settings]
  );

  useEffect(() => {
    let cancelled = false;
    const loadNews = async () => {
      try {
        const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
        const proxy = (env.VITE_PROXY_URL ?? '').replace(/\/$/, '');
        const res = await fetch(`${proxy}/api/news`, { headers: { accept: 'application/json' } });
        if (!res.ok) throw new Error('news failed');
        const json = (await res.json()) as { events: NewsEvent[]; source?: string };
        if (!json.events || json.events.length === 0) throw new Error('empty calendar');
        if (!cancelled) {
          setNews(json.events);
          setNewsSource(json.source ?? 'calendar proxy');
        }
      } catch {
        if (!cancelled) {
          setNews(demoNews());
          setNewsSource('demo calendar (offline fallback)');
        }
      }
    };
    void loadNews();
    const id = setInterval(loadNews, 300000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [refreshKey]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      void saveSettings(next);
      return next;
    });
  }, []);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const session = useMemo(() => sessionInfo(now), [now]);
  const ns = useMemo(
    () =>
      newsStatus(
        news,
        tick,
        settings?.newsFilterEnabled ?? true,
        settings?.blackoutHighMin ?? 30,
        settings?.blackoutMediumMin ?? 15
      ),
    [news, tick, settings?.newsFilterEnabled, settings?.blackoutHighMin, settings?.blackoutMediumMin]
  );

  const analyses = useMemo(() => {
    const empty: Record<TradingMode, MarketAnalysis | null> = { intraday: null, scalping: null };
    if (!settings || !quote || !candles.H4 || !candles.H1) return empty;
    const cfg = configFromSettings(settings);
    try {
      const h4 = prepare(candles.H4.candles, 'normal');
      const h1 = prepare(candles.H1.candles, 'normal');
      const out: Record<TradingMode, MarketAnalysis | null> = { intraday: null, scalping: null };
      if (candles.M15) {
        const m15 = prepare(candles.M15.candles, 'normal');
        out.intraday = analyzeMarket(h4, h1, m15, 'M15', { ...cfg, mode: 'intraday' }, {
          quote,
          news: ns,
          session,
          dataSource: candles.M15.source,
          now: tick
        });
      }
      if (candles.M5) {
        const m5 = prepare(candles.M5.candles, 'normal');
        out.scalping = analyzeMarket(h4, h1, m5, 'M5', { ...cfg, mode: 'scalping' }, {
          quote,
          news: ns,
          session,
          dataSource: candles.M5.source,
          now: tick
        });
      }
      return out;
    } catch {
      return empty;
    }
  }, [settings, quote, candles, ns, session, tick]);

  useEffect(() => {
    if (!settings?.alertsEnabled || !settings.soundEnabled) return;
    if (session.status !== 'OPEN') return;
    for (const mode of ['intraday', 'scalping'] as TradingMode[]) {
      const s = analyses[mode]?.signal;
      if (!s || s.validity !== 'VALID' || alerted.current.has(s.id)) continue;
      alerted.current.add(s.id);
      void notify(
        `Tanya Sarah — ${s.direction.toUpperCase()} ${s.symbol}`,
        `Entry ${s.entry} | SL ${s.SL} | TP ${s.TP1} | Lot ${s.lot}`,
        'loud'
      );
    }
  }, [analyses, session.status, settings?.alertsEnabled, settings?.soundEnabled]);

  if (!settings) {
    return (
      <div className="boot">
        <div className="boot-logo">TS</div>
        <p>Memuatkan Tanya Sarah…</p>
      </div>
    );
  }

  const value: MarketValue = {
    settings,
    updateSettings,
    quote,
    candles,
    ensureCandles,
    analyses,
    news,
    newsSource,
    newsStatus: ns,
    session,
    now,
    loading,
    lastRefresh,
    refresh
  };

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}

export function useMarket(): MarketValue {
  const ctx = useContext(MarketContext);
  if (!ctx) throw new Error('useMarket must be used inside MarketProvider');
  return ctx;
}
