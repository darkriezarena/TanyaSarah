import { useEffect, useState } from 'react';
import { useMarket } from '../state/market';
import { Card, Pill } from '../components/ui';
import { ChartPanel } from '../components/ChartPanel';
import type { Timeframe } from '../lib/types';
import { fmtDate } from '../lib/format';
import { sourceLabel } from '../lib/data';

const TFS: Timeframe[] = ['H4', 'H1', 'M15', 'M5'];

export function ChartPage() {
  const { settings, candles, analyses, ensureCandles } = useMarket();
  const [tf, setTf] = useState<Timeframe>(settings.mode === 'intraday' ? 'M15' : 'M5');

  // Fetch only the timeframe currently displayed (cache-aware: M5 5m / M15 15m / H1 1h / H4 4h).
  useEffect(() => {
    ensureCandles(tf);
  }, [tf, ensureCandles]);
  const [showEma, setShowEma] = useState(true);
  const [showBB, setShowBB] = useState(true);
  const [showSnr, setShowSnr] = useState(true);
  const set = candles[tf];
  const signal = analyses[settings.mode]?.signal ?? null;
  const last = set?.candles[set.candles.length - 1];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Chart</h1>
          <p className="muted">Candle, EMA 20/50/200, Bollinger, SNR dan trendline.</p>
        </div>
        <div className="pill-row">
          <Pill tone="gold">NORMAL SNR</Pill>
          {signal && <Pill tone={signal.validity === 'VALID' ? 'good' : 'bad'}>{signal.validity}</Pill>}
        </div>
      </div>

      <Card
        title={`XAU/USD · ${tf}`}
        subtitle={set ? `${sourceLabel(set)} · ${set.candles.length} candles` : 'Memuatkan…'}
        actions={
          <div className="tabs">
            {TFS.map((t) => (
              <button key={t} className={t === tf ? 'tab active' : 'tab'} onClick={() => setTf(t)} type="button">
                {t}
              </button>
            ))}
          </div>
        }
      >
        <div className="chip-row">
          <button className={`chip ${showEma ? 'on' : ''}`} onClick={() => setShowEma((v) => !v)} type="button">EMA 20/50/200</button>
          <button className={`chip ${showBB ? 'on' : ''}`} onClick={() => setShowBB((v) => !v)} type="button">Bollinger</button>
          <button className={`chip ${showSnr ? 'on' : ''}`} onClick={() => setShowSnr((v) => !v)} type="button">SNR / trendline</button>
          {last && <span className="muted small">Candle terakhir: {fmtDate(last.time * 1000)} MYT · close {last.close.toFixed(2)}</span>}
        </div>
        {set ? (
          <ChartPanel
            candles={set.candles}
            preset="normal"
            showEma={showEma}
            showBB={showBB}
            showSnr={showSnr}
            signal={signal && tf === signal.timeframe ? signal : null}
            height={480}
          />
        ) : (
          <div className="empty">Memuatkan chart…</div>
        )}
        <p className="muted small">
          Marker isyarat hanya dipaparkan pada trigger timeframe yang sepadan. Dengan Twelve Data key (BYOK), OHLC XAU/USD dimuatkan terus
          dari Twelve Data dengan cache M5 5m / M15 15m / H1 1j / H4 4j — hanya timeframe yang dipaparkan diambil. Tanpa key, chart guna
          fallback Kraken PAXG (dilaraskan) sementara. Masukkan key di Settings untuk data XAU/USD.
        </p>
      </Card>
    </div>
  );
}
