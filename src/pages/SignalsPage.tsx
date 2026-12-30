import { useEffect } from 'react';
import { useMarket } from '../state/market';
import { Card, Pill } from '../components/ui';
import { SignalCard } from '../components/SignalCard';
import { fmtMoney } from '../lib/format';
import { sourceLabel } from '../lib/data';
import type { PageId } from '../nav';

export function SignalsPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings, quote, analyses, newsStatus, session, candles, ensureCandles } = useMarket();
  const mode = settings.mode;
  const analysis = analyses[mode];
  const otherMode = mode === 'intraday' ? 'scalping' : 'intraday';
  const other = analyses[otherMode];
  const trigTf = mode === 'intraday' ? 'M15' : 'M5';
  const otherTf = otherMode === 'intraday' ? 'M15' : 'M5';
  const manualLot = Math.max(0.01, Math.round(settings.manualLot * 100) / 100);
  const riskAmount = manualLot * settings.slPips * settings.pipValuePerLot;
  const brokerOk = settings.brokerSpreadPips <= settings.spreadLimitPips;

  // Only fetch the other mode's trigger TF when this page needs it.
  useEffect(() => {
    if (!candles[trigTf]) ensureCandles(trigTf);
    if (!candles[otherTf]) ensureCandles(otherTf);
  }, [candles, trigTf, otherTf, ensureCandles]);

  const rules = [
    { ok: session.status === 'OPEN', text: 'Dalam trading hours 08:00–23:00 MYT (bukan sleeping window)' },
    { ok: analysis ? analysis.bias !== 'sideways' || settings.h4MeanReversion : false, text: 'H4 bukan sideways (atau mean reversion diaktifkan)' },
    { ok: !!analysis?.setup, text: 'Setup H1 selari dengan bias H4' },
    { ok: !!analysis?.trigger, text: `Trigger ${trigTf} disahkan` },
    {
      ok: brokerOk,
      text: `Broker spread (JustMarkets) ${settings.brokerSpreadPips.toFixed(2)} pip ≤ ${settings.spreadLimitPips} pip`
    },
    { ok: !!quote && !quote.stale && !quote.flatline, text: 'Data spot tidak basi / flatline' },
    { ok: !newsStatus.blackout, text: 'Bukan news blackout' },
    { ok: settings.twelveDataKey.trim().length > 0, text: 'Twelve Data key ditetapkan (BYOK)' }
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Signals</h1>
          <p className="muted">
            Enjin MTF: H4 bias → H1 struktur → M15 BBMA / M5 trigger. SNR Normal (pivot 20 / 0.50 ATR), SL {settings.slPips} pip, TP {settings.tp1R}R
            (satu TP, tutup penuh), lot manual {manualLot.toFixed(2)}. Entry manual di MT4/MT5.
          </p>
        </div>
        <div className="pill-row">
          <Pill tone={mode === 'intraday' ? 'gold' : 'neutral'}>{mode.toUpperCase()}</Pill>
          <Pill tone={session.status === 'OPEN' ? 'good' : 'warn'}>{session.status}</Pill>
        </div>
      </div>

      {!settings.twelveDataKey.trim() && (
        <div className="alert alert-warn">
          Tiada Twelve Data API key — harga spot XAU/USD (Twelve Data /quote) tidak tersedia. Masukkan key di{' '}
          <button className="btn btn-ghost btn-small" type="button" onClick={() => onNavigate('settings')}>
            Settings
          </button>{' '}
          untuk spot, candle dan isyarat XAU/USD.
        </div>
      )}

      <div className="grid grid-2">
        <Card
          title="Isyarat langsung"
          subtitle={analysis ? analysis.note : 'Menunggu data'}
          actions={<Pill tone={analysis?.signal?.validity === 'VALID' ? 'good' : 'warn'}>{analysis?.signal?.validity ?? 'TIADA'}</Pill>}
        >
          {analysis?.signal ? (
            <SignalCard signal={analysis.signal} onEntered={() => onNavigate('trade')} />
          ) : (
            <div className="empty">
              <strong>Tiada isyarat dijana.</strong>
              <p className="muted">{analysis?.note ?? 'Data belum lengkap.'}</p>
              {session.status !== 'OPEN' && <p className="alert alert-bad">Sleeping window / luar sesi: isyarat disekat sepenuhnya.</p>}
            </div>
          )}
        </Card>

        <div className="stack">
          <Card title="Semakan peraturan" subtitle="Semua mesti lulus untuk isyarat sah">
            <ul className="checklist">
              {rules.map((r) => (
                <li key={r.text} className={r.ok ? 'ok' : 'bad'}>
                  <span>{r.ok ? '✓' : '✕'}</span> {r.text}
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Struktur pasaran" subtitle="Bias H4 dan setup H1">
            <div className="kv"><span>Bias H4</span><b>{analysis?.bias ?? '—'}</b></div>
            <div className="kv"><span>Setup H1</span><b>{analysis?.setup ?? 'tiada'}</b></div>
            <div className="kv"><span>Trigger {trigTf}</span><b>{analysis?.trigger ?? 'tiada'}</b></div>
            <div className="kv"><span>Confidence</span><b>{analysis?.confidence ? `${analysis.confidence}%` : '—'}</b></div>
            <div className="kv"><span>Lot manual</span><b>{manualLot.toFixed(2)}</b></div>
            <div className="kv"><span>SL / TP</span><b>{settings.slPips} pip / {settings.tp1R}R (satu TP)</b></div>
            <div className="kv"><span>Risiko pada lot manual</span><b>{fmtMoney(riskAmount)}</b></div>
            <div className="kv"><span>Broker spread (JustMarkets)</span><b>{settings.brokerSpreadPips.toFixed(2)} pip (had {settings.spreadLimitPips})</b></div>
            <div className="kv"><span>Spot XAU/USD</span><b>{quote ? `${quote.last.toFixed(2)} · ${quote.source}` : '—'}</b></div>
            <div className="kv"><span>OHLC {trigTf}</span><b>{sourceLabel(candles[trigTf])}</b></div>
            {analysis && analysis.biasReasons.length > 0 && (
              <ul className="reasons small">
                {analysis.biasReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={`Mod lain: ${mode === 'intraday' ? 'Scalping M5' : 'Intraday M15'}`}>
            {other?.signal ? (
              <SignalCard signal={other.signal} compact onEntered={() => onNavigate('trade')} />
            ) : (
              <p className="muted small">{other?.note ?? 'Tiada isyarat.'}</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
