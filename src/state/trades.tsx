import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMarket } from './market';
import { notify } from '../lib/alerts';
import { deleteTradeRecord, listTrades, saveJournal, saveTrade } from '../lib/store';
import {
  applyChoice,
  closeTradeManually,
  createManualTrade,
  createTradeFromSignal,
  evaluateTrade,
  modifySlManually,
  partialCloseManually,
  syncTradeState,
  trailingConfigFromSettings,
  type ManualTradeInput,
  type TradeEvaluation,
  type TrailingMarket
} from '../lib/trailing';
import type { ActiveTrade, CandleSet, JournalEntry, Quote, Signal, Timeframe, TradeStage, TrailingConfig } from '../lib/types';

export interface TradesValue {
  trades: ActiveTrade[];
  openTrades: ActiveTrade[];
  closedTrades: ActiveTrade[];
  evaluations: Record<string, TradeEvaluation>;
  /** Build the market context for a trade (or null when no price is available yet). */
  marketFor: (trade: ActiveTrade) => TrailingMarket | null;
  enterTrade: (signal: Signal) => ActiveTrade | null;
  addManualTrade: (input: Omit<ManualTradeInput, 'pipValue'>) => ActiveTrade | null;
  chooseStage: (tradeId: string, stage: TradeStage, choice: string) => void;
  modifySl: (tradeId: string, newSl: number) => void;
  partialClose: (tradeId: string, pct: number) => void;
  closePosition: (tradeId: string) => void;
  removeTrade: (tradeId: string) => void;
}

const TradesContext = createContext<TradesValue | null>(null);

function mytDate(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function buildMarket(
  trade: ActiveTrade,
  cfg: TrailingConfig,
  quote: Quote | null,
  candles: Record<Timeframe, CandleSet | null>,
  now: number
): TrailingMarket | null {
  const m5 = candles.M5?.candles ?? [];
  const m15 = candles.M15?.candles ?? [];
  const h1 = candles.H1?.candles ?? [];
  const fallbackClose = m5[m5.length - 1]?.close ?? m15[m15.length - 1]?.close ?? 0;
  const price = quote ? (trade.direction === 'buy' ? quote.ask ?? quote.last : quote.bid ?? quote.last) : fallbackClose;
  if (!isFinite(price) || price <= 0) return null;
  const swingCandles = cfg.swingTf === 'M5' ? m5 : cfg.swingTf === 'H1' ? h1 : cfg.swingTf === 'H4' ? candles.H4?.candles ?? [] : m15;
  return { price, now, quote, m5, m15, h1, swingCandles, config: cfg };
}

function entryJournalEntry(trade: ActiveTrade, label: string): JournalEntry {
  return {
    id: `journal-${trade.id}-entry`,
    createdAt: trade.createdAt,
    tradeDate: mytDate(trade.createdAt),
    symbol: 'XAU/USD',
    direction: trade.direction,
    entry: trade.entry,
    lot: trade.lot,
    pnl: 0,
    notes: `${label}: entry ${trade.entry.toFixed(2)} · SL ${trade.initialSl.toFixed(2)} · TP ${trade.tp1.toFixed(2)} · lot manual ${trade.lot.toFixed(2)} · risiko ${(trade.lot * trade.riskPips * trade.pipValue).toFixed(2)} USD`,
    tags: ['sop', 'stage-0', 'entry'],
    kind: 'stage',
    tradeId: trade.id,
    stage: 0,
    choice: 'ENTRY',
    choiceLabel: label,
    price: trade.entry,
    newSl: trade.initialSl,
    mode: trade.mode
  };
}

export function TradesProvider({ children }: { children: ReactNode }) {
  const { settings, quote, candles, session } = useMarket();
  const [trades, setTrades] = useState<ActiveTrade[]>([]);
  const [ready, setReady] = useState(false);
  const [evalTick, setEvalTick] = useState(() => Date.now());
  const alerted = useRef<Set<string>>(new Set());
  const cfg = useMemo(() => trailingConfigFromSettings(settings), [settings]);

  useEffect(() => {
    void listTrades().then((list) => {
      setTrades(list);
      setReady(true);
    });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setEvalTick(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const marketFor = useCallback(
    (trade: ActiveTrade): TrailingMarket | null => buildMarket(trade, cfg, quote, candles, evalTick),
    [cfg, quote, candles, evalTick]
  );

  const evaluations = useMemo(() => {
    const out: Record<string, TradeEvaluation> = {};
    for (const t of trades) {
      if (t.status !== 'open') continue;
      const m = buildMarket(t, cfg, quote, candles, evalTick);
      if (m) out[t.id] = evaluateTrade(t, m);
    }
    return out;
  }, [trades, cfg, quote, candles, evalTick]);

  // Persist reached flags, swing history and the spread-wide timer.
  useEffect(() => {
    if (!ready) return;
    let changed = false;
    const next = trades.map((t) => {
      if (t.status !== 'open') return t;
      const ev = evaluations[t.id];
      if (!ev) return t;
      const m = buildMarket(t, cfg, quote, candles, evalTick);
      if (!m) return t;
      const synced = syncTradeState(t, m, ev);
      if (JSON.stringify(synced) !== JSON.stringify(t)) {
        changed = true;
        void saveTrade(synced);
        return synced;
      }
      return t;
    });
    if (changed) setTrades(next);
  }, [evaluations, ready, trades, cfg, quote, candles, evalTick]);

  // Stage alerts. Stage 1 & 4 are loud and still delivered in the sleeping window
  // with the label "SLEEP HOURS". Stage 2 & 3 are soft and NOT delivered outside trading hours.
  useEffect(() => {
    if (!settings.alertsEnabled) return;
    const nonOpen = session.status !== 'OPEN';
    for (const t of trades) {
      if (t.status !== 'open') continue;
      const ev = evaluations[t.id];
      if (!ev) continue;
      for (const p of ev.pending) {
        if (alerted.current.has(p.alertKey)) continue;
        if (nonOpen && (p.stage === 2 || p.stage === 3)) continue;
        alerted.current.add(p.alertKey);
        const mkt = marketFor(t);
        const prefix = nonOpen ? (session.status === 'SLEEPING_WINDOW' ? '[SLEEP HOURS] ' : '[SESSION CLOSED] ') : '';
        const level = !settings.soundEnabled ? 'none' : p.loud ? 'loud' : 'soft';
        void notify(
          `${prefix}Stage ${p.stage} — ${p.title}`,
          `${t.direction.toUpperCase()} ${t.entry.toFixed(2)} @ ${mkt ? mkt.price.toFixed(2) : '—'} · ${p.message}`,
          level
        );
      }
    }
  }, [evaluations, trades, session.status, settings.alertsEnabled, settings.soundEnabled, marketFor]);

  const commit = useCallback((trade: ActiveTrade, entries: JournalEntry[]) => {
    setTrades((prev) => prev.map((x) => (x.id === trade.id ? trade : x)));
    void saveTrade(trade);
    for (const e of entries) void saveJournal(e);
  }, []);

  const enterTrade = useCallback(
    (signal: Signal): ActiveTrade | null => {
      if (signal.validity !== 'VALID') return null;
      const existing = trades.find((t) => t.status === 'open' && t.sourceSignalId === signal.id);
      if (existing) return existing;
      const trade = createTradeFromSignal(signal, settings);
      setTrades((prev) => [trade, ...prev]);
      void saveTrade(trade);
      void saveJournal(entryJournalEntry(trade, 'I Entered'));
      return trade;
    },
    [trades, settings]
  );

  const addManualTrade = useCallback(
    (input: Omit<ManualTradeInput, 'pipValue'>): ActiveTrade | null => {
      const trade = createManualTrade({ ...input, pipValue: settings.pipValuePerLot });
      setTrades((prev) => [trade, ...prev]);
      void saveTrade(trade);
      void saveJournal(entryJournalEntry(trade, 'Entry manual'));
      return trade;
    },
    [settings.pipValuePerLot]
  );

  const act = useCallback(
    (tradeId: string, fn: (trade: ActiveTrade, market: TrailingMarket) => { trade: ActiveTrade; journal: JournalEntry[] }) => {
      const trade = trades.find((t) => t.id === tradeId);
      if (!trade) return;
      const m = buildMarket(trade, cfg, quote, candles, Date.now());
      if (!m) return;
      const result = fn(trade, m);
      commit(result.trade, result.journal);
    },
    [trades, cfg, quote, candles, commit]
  );

  const chooseStage = useCallback(
    (tradeId: string, stage: TradeStage, choice: string) => {
      act(tradeId, (trade, market) => applyChoice(trade, stage, choice, market));
    },
    [act]
  );

  const modifySl = useCallback(
    (tradeId: string, newSl: number) => {
      act(tradeId, (trade, market) => modifySlManually(trade, newSl, market.price, market.now));
    },
    [act]
  );

  const partialClose = useCallback(
    (tradeId: string, pct: number) => {
      act(tradeId, (trade, market) => partialCloseManually(trade, market.price, pct, market.now));
    },
    [act]
  );

  const closePosition = useCallback(
    (tradeId: string) => {
      act(tradeId, (trade, market) => closeTradeManually(trade, market.price, market.now));
    },
    [act]
  );

  const removeTrade = useCallback((tradeId: string) => {
    setTrades((prev) => prev.filter((t) => t.id !== tradeId));
    void deleteTradeRecord(tradeId);
  }, []);

  const value: TradesValue = {
    trades,
    openTrades: trades.filter((t) => t.status === 'open'),
    closedTrades: trades.filter((t) => t.status === 'closed'),
    evaluations,
    marketFor,
    enterTrade,
    addManualTrade,
    chooseStage,
    modifySl,
    partialClose,
    closePosition,
    removeTrade
  };

  return <TradesContext.Provider value={value}>{children}</TradesContext.Provider>;
}

export function useTrades(): TradesValue {
  const ctx = useContext(TradesContext);
  if (!ctx) throw new Error('useTrades must be used inside TradesProvider');
  return ctx;
}
