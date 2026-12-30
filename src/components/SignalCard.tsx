import { useState } from 'react';
import type { Signal } from '../lib/types';
import { signalToText } from '../lib/engine';
import { PIP_SIZE } from '../lib/indicators';
import { fmtDate, fmtPrice } from '../lib/format';
import { useTrades } from '../state/trades';
import { Pill } from './ui';

export function SignalCard({
  signal,
  compact = false,
  onEntered
}: {
  signal: Signal;
  compact?: boolean;
  onEntered?: (tradeId: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const tv = useTrades();
  const valid = signal.validity === 'VALID';
  const buy = signal.direction === 'buy';
  const activeTrade = tv.openTrades.find((t) => t.sourceSignalId === signal.id);
  const slPips = Math.abs(signal.entry - signal.SL) / PIP_SIZE;
  const tpPips = Math.abs(signal.TP1 - signal.entry) / PIP_SIZE;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(signalToText(signal));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const enter = () => {
    const trade = tv.enterTrade(signal);
    if (trade) onEntered?.(trade.id);
  };

  return (
    <div className={`signal-card ${valid ? 'signal-valid' : 'signal-invalid'}`}>
      <div className="signal-head">
        <div>
          <span className="muted small">XAU/USD </span>
          <span className={`direction ${buy ? 'dir-buy' : 'dir-sell'}`}>{buy ? 'BUY' : 'SELL'}</span>
          <span className="muted small"> {signal.mode === 'intraday' ? 'Intraday · H4 → H1 → M15' : 'Scalping · H4 → H1 → M5'}</span>
        </div>
        <div className="pill-row">
          <Pill tone={valid ? 'good' : 'bad'}>{signal.validity}</Pill>
          <Pill tone="gold">{signal.confidence}%</Pill>
          {activeTrade && <Pill tone="warn">Trade aktif</Pill>}
        </div>
      </div>

      <div className="levels">
        <div>
          <small>Pair</small>
          <strong>{signal.symbol}</strong>
        </div>
        <div>
          <small>Arah</small>
          <strong className={buy ? 'tone-good' : 'tone-bad'}>{buy ? 'BUY' : 'SELL'}</strong>
        </div>
        <div>
          <small>Entry</small>
          <strong>{fmtPrice(signal.entry)}</strong>
        </div>
        <div>
          <small>SL ({slPips.toFixed(0)} pip)</small>
          <strong className="tone-bad">{fmtPrice(signal.SL)}</strong>
        </div>
        <div>
          <small>TP ({tpPips.toFixed(0)} pip · {signal.rr_tp1}R)</small>
          <strong className="tone-good">{fmtPrice(signal.TP1)}</strong>
        </div>
        <div>
          <small>Lot manual</small>
          <strong>{signal.lot.toFixed(2)}</strong>
        </div>
        <div>
          <small>Risiko</small>
          <strong>${signal.risk_amount.toFixed(2)}</strong>
        </div>
      </div>

      <div className="signal-meta">
        <span>
          Mod: <b>{signal.mode === 'intraday' ? 'Intraday' : 'Scalping'}</b>
        </span>
        <span>
          TF trigger: <b>{signal.timeframe}</b>
        </span>
        <span>
          H4 bias: <b>{signal.bias_H4}</b>
        </span>
        <span>
          H1 setup: <b>{signal.setup_H1}</b>
        </span>
        <span>
          Trigger {signal.timeframe}: <b>{signal.trigger_TF}</b>
        </span>
        <span>
          Broker spread (JustMarkets): <b>{signal.spread_pips.toFixed(2)} pip</b>
        </span>
        <span>
          News: <b>{signal.news_status}</b>
        </span>
        <span>
          Sesi: <b>{signal.session_status}</b>
        </span>
        <span>
          Sumber: <b>{signal.data_source}</b>
        </span>
        <span>
          Masa: <b>{fmtDate(signal.timestamp)}</b>
        </span>
      </div>

      {signal.min_lot_warning && <div className="alert alert-bad">{signal.min_lot_warning}</div>}
      {!valid && signal.validity_reasons.length > 0 && (
        <div className="alert alert-bad">Tidak sah: {signal.validity_reasons.join(' · ')}</div>
      )}

      {!compact && (
        <ul className="reasons">
          {signal.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}

      <div className="row gap wrap">
        <button className="btn btn-ghost" onClick={copy} type="button">
          {copied ? 'Disalin ✓' : 'Salin isyarat untuk MT4/MT5'}
        </button>
        {valid && (
          <button className="btn" onClick={enter} type="button" disabled={!!activeTrade && !onEntered}>
            {activeTrade ? 'Buka Active Trade' : 'I Entered (rekod Stage 0)'}
          </button>
        )}
        {!valid && <span className="muted small">Butang “I Entered” hanya untuk isyarat sah.</span>}
      </div>
    </div>
  );
}
