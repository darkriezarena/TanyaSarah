import { useMarket } from '../state/market';
import { useTrades } from '../state/trades';
import { Card, Pill, Stat } from '../components/ui';
import { SignalCard } from '../components/SignalCard';
import { ChartPanel } from '../components/ChartPanel';
import { PerformancePanel } from '../components/PerformancePanel';
import { TwelveCredit } from '../components/TwelveCredit';
import { countdown, formatMyt, formatMytShort } from '../lib/time';
import { eventTime } from '../lib/news';
import { sourceLabel } from '../lib/data';
import { fmtMoney } from '../lib/format';
import { priceToR, tradePnl } from '../lib/trailing';
import type { PageId } from '../nav';

export function Dashboard({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings, quote, analyses, candles, newsStatus, session, now, lastRefresh } = useMarket();
  const tv = useTrades();
  const manualLot = Math.max(0.01, Math.round(settings.manualLot * 100) / 100);
  const riskAmount = manualLot * settings.slPips * settings.pipValuePerLot;
  const brokerWide = settings.brokerSpreadPips > settings.spreadLimitPips;
  const nextHigh = newsStatus.nextHigh;
  const modeTf = settings.mode === 'intraday' ? 'M15' : 'M5';
  const chartSet = candles[modeTf];
  const active = analyses[settings.mode];
  const activeTrade = tv.openTrades[0];
  const activeEval = activeTrade ? tv.evaluations[activeTrade.id] : undefined;
  const activeMarket = activeTrade ? tv.marketFor(activeTrade) : null;

  const checks = [
    { ok: !!quote && !quote.stale, label: quote?.stale ? 'Data harga basi' : 'Data spot segar' },
    { ok: !!quote && !quote.flatline, label: quote?.flatline ? 'Flatline dikesan' : 'Tiada flatline' },
    {
      ok: !brokerWide,
      label: `Broker spread (JustMarkets) ${settings.brokerSpreadPips.toFixed(2)} pip (had ${settings.spreadLimitPips})`
    },
    { ok: session.status === 'OPEN', label: session.label },
    { ok: newsStatus.state !== 'BLACKOUT', label: newsStatus.label },
    { ok: !!quote && quote.source.indexOf('demo') === -1, label: `Sumber spot: ${quote?.source ?? '—'}` }
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted">XAU/USD multi-timeframe · semua masa MYT (UTC+8)</p>
        </div>
        <div className="clock-block">
          <span className="clock">{formatMyt(now)}</span>
          <Pill tone={session.status === 'OPEN' ? 'good' : 'warn'}>{session.status}</Pill>
        </div>
      </div>

      <div className="grid grid-2">
        <Card title="Ringkasan sesi" subtitle="Trading hours 08:00–23:00 MYT, Isnin–Jumaat">
          <div className="stat-grid">
            <Stat label="Akaun" value={fmtMoney(settings.accountEquity, 0)} hint={settings.broker} />
            <Stat label="Lot manual" value={manualLot.toFixed(2)} hint="Tetap — tiada auto-lot" tone="gold" />
            <Stat label="SL / TP" value={`${settings.slPips} pip / ${settings.tp1R}R`} hint="Satu TP, tutup penuh" />
            <Stat label="Risiko pada lot" value={fmtMoney(riskAmount)} hint={`${manualLot.toFixed(2)} lot × ${settings.slPips} pip`} tone="gold" />
          </div>
          <div className="next-news">
            <small className="muted">High-impact seterusnya</small>
            {nextHigh ? (
              <strong>
                {countdown(eventTime(nextHigh), now)} · {nextHigh.title} ({formatMytShort(eventTime(nextHigh))} MYT)
              </strong>
            ) : (
              <strong>Tiada dalam kalendar</strong>
            )}
          </div>
          <div className="row gap wrap">
            <button className="btn" onClick={() => onNavigate('signals')}>Lihat isyarat</button>
            <button className="btn btn-ghost" onClick={() => onNavigate('risk')}>Kalkulator lot</button>
            <button className="btn btn-ghost" onClick={() => onNavigate('trade')}>Active Trade ({tv.openTrades.length})</button>
          </div>
        </Card>

        <Card title="Kesihatan data" subtitle={`Kemas kini terakhir ${lastRefresh ? formatMyt(lastRefresh) : '—'}`}>
          <ul className="checklist">
            {checks.map((c) => (
              <li key={c.label} className={c.ok ? 'ok' : 'bad'}>
                <span>{c.ok ? '✓' : '!'}</span> {c.label}
              </li>
            ))}
            <li className={settings.twelveDataKey ? 'ok' : 'bad'}>
              <span>{settings.twelveDataKey ? '✓' : '!'}</span>{' '}
              {settings.twelveDataKey
                ? 'Twelve Data key: ditetapkan (BYOK)'
                : 'Twelve Data key: TIADA — masukkan key di Settings untuk spot & candle XAU/USD'}
            </li>
          </ul>
          <p className="muted small">
            Spot XAU/USD: Twelve Data /quote (BYOK, cache 60s). OHLC {modeTf}: {sourceLabel(candles[modeTf])}.
            {quote && quote.bid !== null ? ` Bid/Ask tersedia; spot spread ${quote.spreadPips?.toFixed(2)} pip (maklumat sahaja).` : ' Bid/Ask tiada — hanya Last dipaparkan.'}
          </p>
          <TwelveCredit compact />
          {!settings.twelveDataKey && (
            <p className="alert alert-warn">
              Tiada key Twelve Data. Harga spot dan candle XAU/USD tidak live. Tanpa key, app guna fallback Kraken PAXG (dilaraskan)
              sementara untuk chart/backtest.{' '}
              <button className="btn btn-ghost btn-small" type="button" onClick={() => onNavigate('settings')}>Masukkan key di Settings</button>
            </p>
          )}
        </Card>
      </div>

      <Card
        title="Active Trade"
        subtitle={
          activeTrade
            ? `${activeTrade.direction.toUpperCase()} ${activeTrade.entry.toFixed(2)} · SL ${activeTrade.sl.toFixed(2)} · lot ${activeTrade.lot.toFixed(2)}`
            : 'Tiada trade aktif. Tekan “I Entered” pada isyarat sah untuk mula Stage 0.'
        }
        actions={
          <>
            {activeTrade && activeEval && <Pill tone={activeEval.priceR >= 0 ? 'good' : 'bad'}>{priceToR(activeTrade, activeMarket?.price ?? activeTrade.entry).toFixed(2)}R</Pill>}
            {activeEval && activeEval.pending.length > 0 && <Pill tone="warn">{activeEval.pending.length} tindakan menunggu</Pill>}
            <button className="btn btn-ghost" onClick={() => onNavigate('trade')}>{activeTrade ? 'Buka Active Trade' : 'Active Trade'}</button>
          </>
        }
      >
        {activeTrade ? (
          <div className="stat-grid">
            <Stat label="Entry" value={activeTrade.entry.toFixed(2)} hint={activeTrade.direction.toUpperCase()} />
            <Stat label="SL semasa" value={activeTrade.sl.toFixed(2)} tone="bad" />
            <Stat label="TP" value={activeTrade.tp1.toFixed(2)} hint={`${settings.tp1R}R · satu TP`} tone="good" />
            <Stat label="PnL anggaran" value={fmtMoney(tradePnl(activeTrade, activeMarket?.price ?? activeTrade.entry))} tone={(activeMarket ? tradePnl(activeTrade, activeMarket.price) : 0) >= 0 ? 'good' : 'bad'} />
            <Stat
              label="Seterusnya"
              value={activeEval?.nextTarget ? `Stage ${activeEval.nextTarget.stage}` : 'Trail'}
              hint={activeEval?.nextTarget ? `${activeEval.nextTarget.pips.toFixed(1)} pip → ${activeEval.nextTarget.price.toFixed(2)}` : 'Ikut swing'}
            />
          </div>
        ) : (
          <p className="muted small">Semua cadangan SL dipapar dengan harga tepat + sebab; setiap stage bagi pilihan A/B/C/D dan direkod dalam Journal.</p>
        )}
      </Card>

      <Card
        title={`Isyarat ${settings.mode === 'intraday' ? 'Intraday' : 'Scalping'}`}
        subtitle={active ? active.note : 'Menunggu data'}
        actions={
          <button className="btn btn-ghost" onClick={() => onNavigate('signals')}>Semua isyarat</button>
        }
      >
        {active?.signal ? (
          <SignalCard signal={active.signal} compact onEntered={() => onNavigate('trade')} />
        ) : (
          <div className="empty">
            <strong>Tiada isyarat sah sekarang.</strong>
            <p className="muted">{active ? active.note : 'Menunggu data H4/H1/trigger.'}</p>
            {active && (
              <p className="small muted">
                H4 bias: <b>{active.bias}</b> · Setup H1: <b>{active.setup ?? 'tiada'}</b>
              </p>
            )}
          </div>
        )}
      </Card>

      <Card title={`Chart ${modeTf}`} subtitle={chartSet ? sourceLabel(chartSet) : ''}>
        {chartSet ? (
          <ChartPanel candles={chartSet.candles} preset="normal" signal={active?.signal ?? null} height={340} />
        ) : (
          <div className="empty">Memuatkan chart…</div>
        )}
      </Card>

      <PerformancePanel />
    </div>
  );
}
