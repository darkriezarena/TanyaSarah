export type Timeframe = 'H4' | 'H1' | 'M15' | 'M5';
export type TradingMode = 'intraday' | 'scalping';
export type Bias = 'bullish' | 'bearish' | 'sideways';
export type Direction = 'buy' | 'sell';
export type SnrPreset = 'low' | 'normal' | 'extra';
export type NewsImpact = 'high' | 'medium' | 'low' | 'holiday';
export type SetupKind = 'breakout' | 'bbma' | 'other';

export interface Candle {
  time: number; // unix seconds, open time (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface Quote {
  symbol: 'XAU/USD';
  /** Best bid when the source reports it (Twelve Data /quote), otherwise null. */
  bid: number | null;
  ask: number | null;
  /** Last price — always present. */
  last: number;
  /** Spot spread in pips when bid/ask exist; null otherwise. Not used for signal approval. */
  spreadPips: number | null;
  source: string;
  timestamp: number;
  stale: boolean;
  flatline: boolean;
  /** True when the quote came from the 60 s spot cache. */
  cached?: boolean;
}

export interface CandleSet {
  candles: Candle[];
  source: string;
  adjusted: boolean;
  factor: number;
  fetchedAt: number;
  /** True when the candles came from the local IndexedDB cache instead of a fresh request. */
  cached?: boolean;
}

export interface NewsEvent {
  id: string;
  title: string;
  country: string;
  impact: NewsImpact;
  date: string; // ISO UTC
  forecast?: string;
  previous?: string;
  link?: string;
}

export type ValidityCode =
  | 'VALID'
  | 'H4_SIDEWAYS'
  | 'H1_CONFLICT'
  | 'SPREAD_TOO_WIDE'
  | 'STALE_DATA'
  | 'FLATLINE'
  | 'NEWS_BLACKOUT'
  | 'SESSION_CLOSED'
  | 'SLEEPING_WINDOW'
  | 'LOT_TOO_SMALL'
  | 'LOW_CONFIDENCE';

export interface Signal {
  id: string;
  symbol: 'XAU/USD';
  mode: TradingMode;
  timeframe: Timeframe;
  bias_H4: Bias;
  setup_H1: string;
  trigger_TF: string;
  direction: Direction;
  entry: number;
  SL: number;
  /** Single TP (TP = SL × R). Closes the whole lot. */
  TP1: number;
  /** Manual fixed lot (no auto-lot by % risk). */
  lot: number;
  risk_amount: number;
  rr_tp1: number;
  confidence: number;
  reasons: string[];
  timestamp: number;
  data_source: string;
  validity: 'VALID' | 'INVALID';
  validity_reasons: ValidityCode[];
  news_status: string;
  session_status: string;
  /** Broker spread (JustMarkets) used for the "spread tinggi" check — not the spot spread. */
  spread_pips: number;
  min_lot_warning?: string;
  /** Setup kind used by the trailing SOP to pick invalidation rules. */
  setup_kind: SetupKind;
  /** Breakout level (resistance/support/trendline) when the trigger was a breakout. */
  breakout_level?: number;
}

export interface SnrConfig {
  pivotLookback: number;
  atrBuffer: number;
  zoneLow: number;
  zoneHigh: number;
}

export interface Settings {
  accountEquity: number;
  riskPct: number;
  maxOpenRiskPct: number;
  slPips: number;
  tp1R: number;
  tp2R: number;
  pipValuePerLot: number;
  snrPreset: SnrPreset;
  h4MeanReversion: boolean;
  mode: TradingMode;
  newsFilterEnabled: boolean;
  blackoutHighMin: number;
  blackoutMediumMin: number;
  /** Manual JustMarkets spread that is checked against the threshold (default 1.8 pip). */
  brokerSpreadPips: number;
  /** Max broker spread threshold for signal approval (default 3.5 pip). */
  spreadLimitPips: number;
  /** Manual fixed lot for live signals and backtest (no auto-lot by % risk). */
  manualLot: number;
  staleSeconds: number;
  soundEnabled: boolean;
  soundName: string;
  alertsEnabled: boolean;
  broker: string;
  /** Twelve Data BYOK key — device-only, masked in UI, stripped from every export/backup. */
  twelveDataKey: string;
  // Performance tracking
  targetAnnualPct: number;
  drawdownGuardPct: number;
  benchmarkAnnualPct: number;
  // Trailing & exit alert SOP (manual MT4/MT5)
  trailR1: number;
  trailR2: number;
  trailR3: number;
  protectedBePips: number;
  structureTrailAtr: number;
  partialExitPct: number;
  swingTf: Timeframe;
  spreadWideMinutes: number;
}

export interface TrailingConfig {
  r1: number;
  r2: number;
  r3: number;
  protectedBePips: number;
  protectedBeAtrMult: number;
  structureTrailAtr: number;
  partialExitPct: number;
  swingTf: Timeframe;
  spreadLimitPips: number;
  /** Broker spread (JustMarkets) — used for the "spread tinggi" invalidation. */
  brokerSpreadPips: number;
  spreadWideMinutes: number;
}

/* ------------------------- Trailing SOP (Active Trade) ------------------------- */

export type TradeStage = 0 | 1 | 2 | 3 | 4 | 5;

export interface StageLogEntry {
  at: number;
  stage: TradeStage;
  choice: string;
  label: string;
  price: number;
  newSl: number | null;
  note: string;
}

export interface SwingPoint {
  at: number;
  price: number;
  kind: 'low' | 'high';
}

export interface PartialExit {
  at: number;
  price: number;
  pct: number;
  reason: string;
}

export interface ActiveTrade {
  id: string;
  createdAt: number;
  mode: TradingMode;
  sourceSignalId?: string;
  direction: Direction;
  entry: number;
  initialSl: number;
  sl: number;
  tp1: number;
  tp2: number;
  lot: number;
  pipValue: number;
  riskPips: number;
  setupKind: SetupKind;
  breakoutLevel?: number;
  breakoutBuffer?: number;
  h4BiasAtEntry?: Bias;
  status: 'open' | 'closed';
  /** Stages whose trigger was reached (historical record). s5 = 24 hour time stop. */
  reached: { s1: boolean; s2: boolean; s3: boolean; s4: boolean; s5: boolean };
  /** Choice picked by the user at each stage (undefined = pending). */
  decisions: { s1?: string; s2?: string; s3?: string; s4?: string; s5?: string };
  /** Swing timestamp last actioned at Stage 3 (so each new swing asks again). */
  s3ActedSwingAt?: number;
  /** Invalidation-reason key last acknowledged at Stage 4. */
  s4AckKey?: string;
  partials: PartialExit[];
  slHistory: { at: number; sl: number; reason: string }[];
  swings: SwingPoint[];
  lastStage3At?: number;
  noisyStage3?: boolean;
  spreadWideSince: number | null;
  log: StageLogEntry[];
  closedAt?: number;
  exitPrice?: number;
  realizedPnl?: number;
  simOriginalSlPnl?: number;
}

export type JournalKind = 'manual' | 'stage' | 'summary';

export interface JournalEntry {
  id: string;
  createdAt: number;
  tradeDate: string;
  symbol: string;
  direction: Direction;
  entry: number;
  exit?: number;
  lot: number;
  pnl?: number;
  notes: string;
  tags: string[];
  /** manual = user-written record; stage = trailing SOP decision; summary = closed trade recap. */
  kind?: JournalKind;
  tradeId?: string;
  stage?: number;
  choice?: string;
  choiceLabel?: string;
  price?: number;
  newSl?: number | null;
  rMultiple?: number;
  riskAmount?: number;
  stagesReached?: number[];
  simOriginalSlPnl?: number;
  closedAt?: number;
  mode?: TradingMode;
}

export interface BacktestOptions {
  days: number;
  /** Start of the tested range (unix seconds). Warm-up candles before it stay in the data. */
  fromSec?: number;
  /** Exclusive end of the tested range (unix seconds). */
  toSec?: number;
  initialEquity: number;
  /** Fixed lot entered by hand for every trade (no % risk sizing). */
  lot: number;
  slPips: number;
  /** TP distance in R multiples of SL (single TP). */
  tp1R: number;
  spreadPips: number;
  slippagePips: number;
  commissionPerLot: number;
  pipValuePerLot: number;
  mode: TradingMode;
  snrPreset: SnrPreset;
  h4MeanReversion: boolean;
  walkForward: boolean;
  useSeedDemo: boolean;
  /** Automatic trailing SL: protected BE at +trailStartR, then 1R behind the best price. */
  trailing: boolean;
  trailStartR: number;
  beBufferPips: number;
}

export interface Trade {
  id: number;
  direction: Direction;
  openedAt: number;
  closedAt: number;
  entry: number;
  exit: number;
  sl: number;
  tp1: number;
  lot: number;
  pnl: number;
  rMultiple: number;
  exitReason: 'TP1' | 'TRAIL' | 'SL' | 'TIME' | 'END';
  balanceAfter: number;
  mode: TradingMode;
  confidence: number;
}

export interface Metrics {
  totalReturnPct: number;
  maxDrawdownPct: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  sharpe: number;
  trades: number;
  wins: number;
  losses: number;
  skippedSignals: number;
  finalEquity: number;
}

export interface EquityPoint {
  time: number;
  value: number;
}

export interface BacktestResult {
  trades: Trade[];
  metrics: Metrics;
  equityCurve: EquityPoint[];
  coverage: { from: number; to: number; candles: number; source: string };
  options: BacktestOptions;
}
