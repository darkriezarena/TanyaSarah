import { useMarket } from '../state/market';
import { Card, Pill } from '../components/ui';
import { SignalCard } from '../components/SignalCard';
import { fmtMoney } from '../lib/format';
import { sourceLabel } from '../lib/data';
import type { MarketAnalysis } from '../lib/engine';
import type { Timeframe, TradingMode } from '../lib/types';
import type { PageId } from '../nav';

const MODES: Array<{ mode: TradingMode; title: string; tf: Timeframe; flow: string }> = [
  { mode: 'intraday', title: 'Isyarat Intraday', tf: 'M15', flow: 'H4 → H1 → M15' },
  { mode: 'scalping', title: 'Isyarat Scalping', tf: 'M5', flow: 'H4 → H1 → M5' }
];

export function SignalsPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings, quote, analyses, newsStatus, session, candles } = useMarket();
  const manualLot = Math.max(0.01, Math.round(settings.manualLot * 100) / 100);
  const riskAmount = manualLot * settings.slPips * settings.pipValuePerLot;
  const brokerOk = settings.brokerSpreadPips <= settings.spreadLimitPips;
  const intraday = analyses.intraday;
  const scalping = analyses.scalping;

  const rulesFor = (tf: Timeframe, analysis: MarketAnalysis | null) => [
    { ok: session.status === 'OPEN', text: 'Dalam trading hours 08:00–23:00 MYT (bukan sleeping window)' },
    { ok: analysis ? analysis.bias !== 'sideways' || settings.h4MeanReversion : false, text: 'H4 bukan sideways (atau mean reversion diaktifkan)' },
    { ok: !!analysis?.setup, text: 'Setup H1 selari dengan bias H4' },
    { ok: !!analysis?.trigger, text: `Trigger ${tf} disahkan` },
    {
      ok: brokerOk,
      text: `Broker spread (JustMarkets) ${settings.brokerSpreadPips.toFixed(2)} pip ≤ ${settings.spreadLimitPips} pip`
    },
    { ok: !!quote && !quote.stale && !quote.flatline, text: 'Data spot tidak basi / flatline' },
    { ok: !newsStatus.blackout, text: 'Bukan news blackout' },
    { ok: settings.twelveDataKey.trim().length > 0, text: 'Twelve Data key ditetapkan (BYOK)' }
  ];

  const biasReasons = intraday?.biasReasons?.length ? intraday.biasReasons : scalping?.biasReasons ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Signals</h1>
          <p className="muted">
            Dua mod berjalan serentak: Intraday (H4 → H1 → M15) dan Scalping (H4 → H1 → M5). SNR Normal (pivot 20 / 0.50 ATR), SL{' '}
            {settings.slPips} pip, TP {settings.tp1R}R (satu TP, tutup penuh), lot manual {manualLot.toFixed(2)}. Entry manual di MT4/MT5.
          </p>
        </div>
        <div className="pill-row">
          <Pill tone="gold">INTRADAY M15</Pill>
          <Pill tone="gold">SCALPING M5</Pill>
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
        {MODES.map((m) => {
          const analysis = analyses[m.mode];
          return (
            <div key={m.mode} id={`signal-${m.mode}`} className="stack">
              <Card
                title={`${m.title} (${m.tf})`}
                subtitle={analysis ? analysis.note : `Menunggu data ${m.flow}`}
                actions={
                  <>
                    {settings.mode === m.mode && <Pill tone="gold">Mod aktif</Pill>}
                    <Pill tone={analysis?.signal?.validity === 'VALID' ? 'good' : 'warn'}>
                      {analysis?.signal?.validity ?? 'TIADA'}
                    </Pill>
                  </>
                }
              >
                {analysis?.signal ? (
                  <SignalCard signal={analysis.signal} onEntered={() => onNavigate('trade')} />
                ) : (
                  <div className="empty">
                    <strong>Tiada isyarat dijana.</strong>
                    <p className="muted">{analysis?.note ?? 'Data belum lengkap.'}</p>
                    {session.status !== 'OPEN' && (
                      <p className="alert alert-bad">Sleeping window / luar sesi: isyarat disekat sepenuhnya.</p>
                    )}
                  </div>
                )}
              </Card>
            </div>
          );
        })}
      </div>

      <div className="grid grid-2">
        {MODES.map((m) => {
          const analysis = analyses[m.mode];
          const rules = rulesFor(m.tf, analysis);
          return (
            <Card
              key={m.mode}
              title={`Semakan peraturan — ${m.title.replace('Isyarat ', '')} (${m.tf})`}
              subtitle="Semua mesti lulus untuk isyarat sah"
            >
              <ul className="checklist">
                {rules.map((r) => (
                  <li key={r.text} className={r.ok ? 'ok' : 'bad'}>
                    <span>{r.ok ? '✓' : '✕'}</span> {r.text}
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      <Card title="Struktur pasaran & tetapan" subtitle={`Bias H4: ${intraday?.bias ?? scalping?.bias ?? '—'}`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Perkara</th>
                <th>Intraday (M15)</th>
                <th>Scalping (M5)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Bias H4</td>
                <td>{intraday?.bias ?? '—'}</td>
                <td>{scalping?.bias ?? '—'}</td>
              </tr>
              <tr>
                <td>Setup H1</td>
                <td>{intraday?.setup ?? 'tiada'}</td>
                <td>{scalping?.setup ?? 'tiada'}</td>
              </tr>
              <tr>
                <td>Trigger</td>
                <td>{intraday?.trigger ?? 'tiada'}</td>
                <td>{scalping?.trigger ?? 'tiada'}</td>
              </tr>
              <tr>
                <td>Confidence</td>
                <td>{intraday?.confidence ? `${intraday.confidence}%` : '—'}</td>
                <td>{scalping?.confidence ? `${scalping.confidence}%` : '—'}</td>
              </tr>
              <tr>
                <td>OHLC</td>
                <td>{sourceLabel(candles.M15)}</td>
                <td>{sourceLabel(candles.M5)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="kv"><span>Lot manual</span><b>{manualLot.toFixed(2)}</b></div>
        <div className="kv"><span>SL / TP</span><b>{settings.slPips} pip / {settings.tp1R}R (satu TP)</b></div>
        <div className="kv"><span>Risiko pada lot manual</span><b>{fmtMoney(riskAmount)}</b></div>
        <div className="kv"><span>Broker spread (JustMarkets)</span><b>{settings.brokerSpreadPips.toFixed(2)} pip (had {settings.spreadLimitPips})</b></div>
        <div className="kv"><span>Spot XAU/USD</span><b>{quote ? `${quote.last.toFixed(2)} · ${quote.source}` : '—'}</b></div>
        {biasReasons.length > 0 && (
          <ul className="reasons small">
            {biasReasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
