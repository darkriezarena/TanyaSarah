import { PIP_SIZE } from './indicators';

export const JUSTMARKETS_XAUUSD = {
  contractSize: 100,
  minLot: 0.01,
  maxLot: 100,
  lotStep: 0.01,
  standardSpreadPips: 1.8,
  rawSpreadPips: 0.9,
  rawCommissionPerLotPerSide: 3.5
};

export const MIN_LOT = JUSTMARKETS_XAUUSD.minLot;

export interface LotInput {
  equity: number;
  riskPct: number;
  slPips: number;
  pipValuePerLot?: number; // USD per pip per 1.00 lot. Default 10 (0.10 move x 100 x 1 lot)
}

export interface LotResult {
  rawLot: number;
  lot: number;
  valid: boolean;
  riskAmount: number;
  riskAtMinLot: number;
  reason?: string;
  slPriceDistance: number;
}

export function roundLotDown(lot: number, step = JUSTMARKETS_XAUUSD.lotStep): number {
  if (!isFinite(lot) || lot <= 0) return 0;
  return Math.floor(lot / step + 1e-9) * step;
}

/**
 * Lot = (Equity x Risk%) / (SL_pip x pip value per lot)
 * Rounded down to the 0.01 lot step. Below min lot 0.01 => invalid.
 */
export function calcLot(input: LotInput): LotResult {
  const pipValue = input.pipValuePerLot ?? 10;
  const riskAmount = (input.equity * input.riskPct) / 100;
  const denominator = input.slPips * pipValue;
  const rawLot = denominator > 0 ? riskAmount / denominator : 0;
  const lot = Math.min(roundLotDown(rawLot), JUSTMARKETS_XAUUSD.maxLot);
  const riskAtMinLot = JUSTMARKETS_XAUUSD.minLot * input.slPips * pipValue;
  const valid = lot >= JUSTMARKETS_XAUUSD.minLot;
  return {
    rawLot,
    lot: valid ? lot : 0,
    valid,
    riskAmount,
    riskAtMinLot,
    reason: valid
      ? undefined
      : `Modal tidak mencukupi untuk min lot ${JUSTMARKETS_XAUUSD.minLot.toFixed(2)}. Risiko pada min lot ialah $${riskAtMinLot.toFixed(2)}, melebihi risiko $${riskAmount.toFixed(2)}.`,
    slPriceDistance: input.slPips * PIP_SIZE
  };
}

export interface PricePlanInput {
  direction: 'buy' | 'sell';
  entry: number;
  sl: number;
  tp1R: number;
  tp2R: number;
}

export interface PricePlan {
  sl: number;
  tp1: number;
  tp2: number;
  slPips: number;
  rr1: number;
  rr2: number;
}

/** Build SL/TP prices from an entry and fixed SL distance in pips. */
export function buildPricePlan(
  direction: 'buy' | 'sell',
  entry: number,
  slPips: number,
  tp1R: number,
  tp2R: number
): PricePlan {
  const dist = slPips * PIP_SIZE;
  const sign = direction === 'buy' ? 1 : -1;
  const sl = entry - sign * dist;
  return {
    sl,
    tp1: entry + sign * dist * tp1R,
    tp2: entry + sign * dist * tp2R,
    slPips,
    rr1: tp1R,
    rr2: tp2R
  };
}

/** Total open risk as a percent of equity. */
export function totalOpenRiskPct(risks: number[], equity: number): number {
  if (equity <= 0) return 0;
  return (risks.reduce((a, b) => a + b, 0) / equity) * 100;
}

export function maxPositionsAtRisk(riskPerTradePct: number, maxTotalPct: number): number {
  if (riskPerTradePct <= 0) return 0;
  return Math.floor(maxTotalPct / riskPerTradePct);
}
