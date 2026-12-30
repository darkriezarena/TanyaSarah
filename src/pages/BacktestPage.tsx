import { useRef, useState } from 'react';
import { useMarket } from '../state/market';
import { Card, Field, NumberInput, Pill, Stat, Toggle } from '../components/ui';
import { TwelveCredit } from '../components/TwelveCredit';
import { downloadCsv, runBacktest, runWalkForward, tradesToCsv, type BacktestData, type SegmentResult } from '../lib/backtest';
import { analyzeBacktest, type ReportTone } from '../lib/report';
import { coverageDays, loadHistory, loadHistoryTwelve, resample, TF_SECONDS } from '../lib/data';
import { estimateTwelveHistory } from '../lib/twelvedata';
import { generateDemoCandles } from '../lib/demo';
import { fmtDateOnly, fmtMoney, fmtPct } from '../lib/format';
import type { BacktestOptions, BacktestResult, Candle, SnrPreset, Timeframe, TradingMode } from '../lib/types';

type BacktestSource = 'auto' | 'twelve' | 'kraken';

const DAY_SEC = 86400;
const WARMUP_DAYS = 45;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** YYYY-MM-DD for a timestamp in Malaysia time (UTC+8). */
function mytDateStr(ms: number): string {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** YYYY-MM-DD (MYT) → unix seconds at 00:00 MYT. */
function parseMytDate(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(`${date}T00:00:00+08:00`);
  return isFinite(t) ? Math.floor(t / 1000) : null;
}

function fmtEta(sec: number): string {
  const total = Math.max(1, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s}s`;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function pillTone(tone: ReportTone): 'neutral' | 'good' | 'bad' | 'warn' {
  return tone === 'info' ? 'neutral' : tone;
}

const FINDING_LABEL: Record<ReportTone, string> = {
  good: 'Baik',
  warn: 'Perhatian',
  bad: 'Risiko',
  info: 'Info'
};

interface FormState {
  fromDate: string;
  toDate: string;
  mode: TradingMode;
  preset: SnrPreset;
  dataSource: BacktestSource;
  equity: number;
  lot: number;
  slPips: number;
  tp1R: number;
  trailing: boolean;
  spreadPips: number;
  slippagePips: number;
  commissionPerLot: number;
  meanReversion: boolean;
  walkForward: boolean;
  demo: boolean;
}

const EXIT_LABEL: Record<string, string> = {
  TP1: 'TP',
  TRAIL: 'Trail SL',
  SL: 'SL',
  TIME: 'Time stop',
  END: 'Hujung data'
};

function EquityCurve({ points }: { points: { time: number; value: number }[] }) {
  if (points.length < 2) return <div className="empty">Tiada trade untuk equity curve.</div>;
  const w = 900;
  const h = 240;
  const pad = 12;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - 2 * pad);
  const y = (v: number) => h - pad - ((v - min) / range) * (h - 2 * pad);
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = `${path} L ${x(points.length - 1)} ${h - pad} L ${x(0)} ${h - pad} Z`;
  const up = points[points.length - 1].value >= points[0].value;

  return (
    <div className="equity">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Equity curve">
        <path d={area} fill={up ? 'rgba(53,196,106,0.12)' : 'rgba(240,85,77,0.12)'} />
        <path d={path} fill="none" stroke={up ? '#35c46a' : '#f0554d'} strokeWidth="2" />
      </svg>
      <div className="equity-labels">
        <span>{fmtMoney(points[0].value)}</span>
        <span className="muted small">{fmtDateOnly(points[0].time * 1000)}</span>
        <span className="muted small">{fmtDateOnly(points[points.length - 1].time * 1000)}</span>
        <span>{fmtMoney(points[points.length - 1].value)}</span>
      </div>
    </div>
  );
}

export function BacktestPage() {
  const { settings } = useMarket();
  const today = mytDateStr(Date.now());
  const [form, setForm] = useState<FormState>({
    fromDate: mytDateStr(Date.now() - 730 * 86400_000),
    toDate: today,
    mode: settings.mode,
    preset: 'normal',
    dataSource: 'auto',
    equity: settings.accountEquity,
    lot: Math.max(0.01, settings.manualLot),
    slPips: settings.slPips,
    tp1R: settings.tp1R,
    trailing: false,
    spreadPips: 3.5,
    slippagePips: 0.3,
    commissionPerLot: 0,
    meanReversion: false,
    walkForward: false,
    demo: false
  });
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [segments, setSegments] = useState<SegmentResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [fallback, setFallback] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const tdKey = settings.twelveDataKey.trim();
  const triggerTf: Timeframe = form.mode === 'intraday' ? 'M15' : 'M5';
  const wantTwelve = !form.demo && (form.dataSource === 'twelve' || (form.dataSource === 'auto' && !!tdKey));

  const fromSecForm = parseMytDate(form.fromDate);
  const toSecFormRaw = parseMytDate(form.toDate);
  const todayEndSec = (parseMytDate(today) ?? 0) + DAY_SEC;
  const toSecForm = toSecFormRaw !== null ? Math.min(toSecFormRaw + DAY_SEC, todayEndSec) : null;
  const rangeDaysForm =
    fromSecForm !== null && toSecForm !== null && toSecForm > fromSecForm ? Math.round((toSecForm - fromSecForm) / DAY_SEC) : 0;
  const tdEstimate = estimateTwelveHistory(triggerTf, Math.max(1, rangeDaysForm) + WARMUP_DAYS);
  const report = result ? analyzeBacktest(result, segments) : null;

  const patch = (p: Partial<FormState>) => setForm((f) => ({ ...f, ...p }));

  const run = async () => {
    setError('');
    setFallback(false);
    if (fromSecForm === null || toSecFormRaw === null) {
      setError('Sila pilih tarikh mula dan tarikh akhir yang sah.');
      return;
    }
    if (toSecForm === null || toSecForm <= fromSecForm) {
      setError('Tarikh akhir mesti selepas tarikh mula.');
      return;
    }
    if (fromSecForm >= todayEndSec) {
      setError('Tarikh mula tidak boleh pada masa hadapan.');
      return;
    }
    const days = Math.round((toSecForm - fromSecForm) / DAY_SEC);
    if (days < 31) {
      setError('Tempoh backtest minimum 31 hari. Pilih tarikh mula yang lebih awal.');
      return;
    }
    const fromSec = fromSecForm;
    const toSec = toSecForm;
    setBusy(true);
    setResult(null);
    setSegments([]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const notes: string[] = [];
    try {
      const interval = form.mode === 'intraday' ? 15 : 5;
      const needDays = days + WARMUP_DAYS;
      const loadRange = { fromSec: fromSec - WARMUP_DAYS * DAY_SEC, toSec };
      let trigger: Candle[] = [];
      let source = '';

      if (!form.demo) {
        if (wantTwelve && !tdKey) {
          notes.push('Tiada key Twelve Data — guna Kraken PAXG/USD.');
        }
        if (wantTwelve && tdKey) {
          try {
            setProgress('Twelve Data XAU/USD: menyemak kredit & memuatkan sejarah…');
            const hist = await loadHistoryTwelve(
              triggerTf,
              needDays,
              tdKey,
              (p) => {
                const eta = p.etaSeconds && p.etaSeconds > 0 ? ` · ~${fmtEta(p.etaSeconds)} lagi` : '';
                setProgress(
                  `Twelve Data XAU/USD: ${p.candles.toLocaleString()} / ±${p.expected.toLocaleString()} candle` +
                    `${p.estimatedPages ? ` · halaman ${p.pages}/${p.estimatedPages}` : ''}${eta}`
                );
              },
              ctrl.signal,
              { range: loadRange }
            );
            if (hist.candles.length < 500) throw new Error(`Data tidak mencukupi (${hist.candles.length} candle)`);
            trigger = hist.candles;
            source = `${hist.source}${hist.cached ? ' · cache 12j (0 kredit)' : ''}`;
          } catch (err) {
            if (ctrl.signal.aborted) throw err;
            notes.push(`Twelve Data gagal (${err instanceof Error ? err.message : 'ralat'}) — fallback Kraken PAXG/USD.`);
          }
        }
        if (trigger.length === 0) {
          try {
            setProgress('Memuatkan candle Kraken PAXG/USD…');
            const perDay = interval === 15 ? 96 : 288;
            const maxPages = Math.min(700, Math.ceil((needDays * perDay) / 700) + 15);
            const hist = await loadHistory(
              interval,
              needDays,
              (p) =>
                setProgress(
                  `Kraken PAXG/USD: ${p.candles.toLocaleString()} candle · ${p.pages} halaman · ${Math.round((p.candles / p.expected) * 100)}%`
                ),
              maxPages,
              loadRange
            );
            if (hist.candles.length < 500) throw new Error(`Data tidak mencukupi (${hist.candles.length} candle)`);
            trigger = hist.candles;
            source = `${hist.source} · factor ${hist.factor.toFixed(4)}`;
          } catch (err) {
            if (ctrl.signal.aborted) throw err;
            notes.push(`Sumber live gagal (${err instanceof Error ? err.message : 'ralat'}); guna data demo.`);
          }
        }
      }

      if (trigger.length === 0) {
        setProgress('Menjana data demo untuk julat dipilih…');
        await new Promise((r) => setTimeout(r, 40));
        trigger = generateDemoCandles(interval * 60, needDays, 77, toSec);
        source = 'demo synthetic (offline) — bukan harga sebenar';
      }

      const inRange = trigger.filter((c) => c.time >= fromSec && c.time < toSec);
      const coveredDays = coverageDays(inRange);
      const coverageNote =
        coveredDays < days * 0.9
          ? `Liputan data hanya ${coveredDays.toFixed(0)} hari daripada ${days} hari dipilih. Keputusan adalah separa.`
          : '';
      if (notes.length > 0 || coverageNote) {
        setFallback(true);
        setError([...notes, coverageNote].filter(Boolean).join(' '));
      }

      setProgress('Mengira isyarat dan trade…');
      await new Promise((r) => setTimeout(r, 40));
      const h1 = resample(trigger, TF_SECONDS.H1);
      const h4 = resample(trigger, TF_SECONDS.H4);
      const options: BacktestOptions = {
        days,
        fromSec,
        toSec,
        initialEquity: form.equity,
        lot: form.lot,
        slPips: form.slPips,
        tp1R: form.tp1R,
        trailing: form.trailing,
        trailStartR: settings.trailR1,
        beBufferPips: settings.protectedBePips,
        spreadPips: form.spreadPips,
        slippagePips: form.slippagePips,
        commissionPerLot: form.commissionPerLot,
        pipValuePerLot: settings.pipValuePerLot,
        mode: form.mode,
        snrPreset: form.preset,
        h4MeanReversion: form.meanReversion,
        walkForward: form.walkForward,
        useSeedDemo: form.demo
      };
      const data: BacktestData = {
        triggerCandles: trigger,
        h1Candles: h1,
        h4Candles: h4,
        source,
        mode: form.mode
      };
      const res = runBacktest(data, options);
      setResult(res);
      if (form.walkForward) setSegments(runWalkForward(data, options, 3));
      setProgress('');
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setError('Backtest dibatalkan.');
        setProgress('');
      } else {
        setError(err instanceof Error ? err.message : 'Backtest gagal');
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Backtest</h1>
          <p className="muted">Pilih julat tarikh. Isyarat pada close, entry pada open lilin seterusnya. Tiada lookahead.</p>
        </div>
        <div className="pill-row">
          <Pill tone="gold">{form.mode === 'intraday' ? 'H4 / H1 / M15' : 'H4 / H1 / M5'}</Pill>
          <Pill tone="neutral">{rangeDaysForm > 0 ? `${rangeDaysForm} hari` : 'Julat tarikh'}</Pill>
        </div>
      </div>

      <Card
        title="Parameter backtest"
        subtitle="Sumber data: Twelve Data XAU/USD (BYOK) → fallback Kraken PAXG/USD dilaraskan jika gagal/tiada key. Kos spread 3.5 pip + slippage 0.3 pip + komisen dikenakan."
      >
        {!tdKey && (
          <div className="alert alert-warn">
            Tiada Twelve Data API key — backtest XAU/USD tidak menggunakan data Twelve Data. Masukkan key di Settings. Untuk sementara,
            backtest boleh guna fallback Kraken PAXG/USD atau data demo.
          </div>
        )}
        <div className="form-grid">
          <Field label="Tarikh mula" hint="Hari pertama yang diuji (waktu MYT).">
            <input
              type="date"
              value={form.fromDate}
              max={today}
              onChange={(e) => patch({ fromDate: e.target.value })}
            />
          </Field>
          <Field label="Tarikh akhir" hint="Hari terakhir yang diuji (waktu MYT). Tidak boleh selepas hari ini.">
            <input
              type="date"
              value={form.toDate}
              min={form.fromDate}
              max={today}
              onChange={(e) => patch({ toDate: e.target.value })}
            />
          </Field>
          <Field label="Mod">
            <select value={form.mode} onChange={(e) => patch({ mode: e.target.value as TradingMode })}>
              <option value="intraday">Intraday (H4→H1→M15)</option>
              <option value="scalping">Scalping (H4→H1→M5)</option>
            </select>
          </Field>
          <Field label="Sumber data" hint={tdKey ? `Key Twelve Data: ${'•'.repeat(4)}${tdKey.slice(-4)}` : 'Tiada key Twelve Data — Auto guna Kraken' }>
            <select value={form.dataSource} onChange={(e) => patch({ dataSource: e.target.value as BacktestSource })}>
              <option value="auto">Auto — Twelve Data jika key ada, jika tidak fallback Kraken</option>
              <option value="twelve">Twelve Data XAU/USD (perlu key, utama)</option>
              <option value="kraken">Kraken PAXG/USD (fallback tanpa key)</option>
            </select>
          </Field>
          <Field label="Preset SNR">
            <select value={form.preset} onChange={(e) => patch({ preset: e.target.value as SnrPreset })}>
              <option value="normal">Normal (20 bar · 0.50 ATR) — disahkan</option>
              <option value="low">Low (10 bar · 0.25 ATR)</option>
              <option value="extra">Extra (50 bar · 1.00 ATR)</option>
            </select>
          </Field>
          <Field label="Modal awal (USD)">
            <NumberInput value={form.equity} onChange={(v) => patch({ equity: v })} step={100} min={100} />
          </Field>
          <Field label="Lot (manual)" hint="Lot tetap setiap trade. Tidak ikut % risiko.">
            <NumberInput value={form.lot} onChange={(v) => patch({ lot: v })} step={0.01} min={0.01} />
          </Field>
          <Field label="SL (pip)">
            <NumberInput value={form.slPips} onChange={(v) => patch({ slPips: v })} step={1} min={1} />
          </Field>
          <Field label="TP (R)" hint="TP = SL × R. Satu TP sahaja, tutup penuh.">
            <NumberInput value={form.tp1R} onChange={(v) => patch({ tp1R: v })} step={0.1} min={0.1} />
          </Field>
          <Field label="Spread (pip)" hint="Default backtest 3.5 pip (konservatif)">
            <NumberInput value={form.spreadPips} onChange={(v) => patch({ spreadPips: v })} step={0.1} min={0} />
          </Field>
          <Field label="Slippage (pip)" hint="Default 0.3 pip">
            <NumberInput value={form.slippagePips} onChange={(v) => patch({ slippagePips: v })} step={0.1} min={0} />
          </Field>
          <Field label="Komisen per lot (USD)" hint="Raw $3.5/side → $7 round turn">
            <NumberInput value={form.commissionPerLot} onChange={(v) => patch({ commissionPerLot: v })} step={0.5} min={0} />
          </Field>
        </div>
        {rangeDaysForm > 0 && (
          <p className="muted small">
            Julat dipilih: {fmtDateOnly((fromSecForm ?? 0) * 1000)} → {fmtDateOnly(((toSecForm ?? 0) - 1) * 1000)} ({rangeDaysForm} hari ≈{' '}
            {(rangeDaysForm / 365).toFixed(1)} tahun). Data {WARMUP_DAYS} hari sebelum tarikh mula diambil untuk pemanasan indikator.
          </p>
        )}
        <div className="grid grid-2 compact">
          <Toggle
            checked={form.trailing}
            onChange={(v) => patch({ trailing: v })}
            label={`Trailing SL — ${form.trailing ? 'ON' : 'OFF'} (isyarat live: tiada trailing)`}
            hint={`OFF = sama dengan isyarat live: SL tetap, satu TP tutup penuh, tiada partial/BE. ON: pada +${settings.trailR1}R SL pindah ke BE + ${settings.protectedBePips} pip, lepas itu trail 1R di belakang harga terbaik.`}
          />
          <Toggle checked={form.meanReversion} onChange={(v) => patch({ meanReversion: v })} label="Mean reversion bila H4 sideways" hint="Default: tiada trade bila sideways" />
          <Toggle checked={form.walkForward} onChange={(v) => patch({ walkForward: v })} label="Walk-forward (3 segmen)" hint="Setiap segmen diuji berasingan" />
          <Toggle checked={form.demo} onChange={(v) => patch({ demo: v })} label="Guna data demo (tanpa rangkaian)" hint="Data sintetik untuk julat dipilih, dilabel jelas" />
        </div>
        {wantTwelve && (
          <div className="credit-box">
            <p className="muted small">
              Twelve Data {triggerTf}: ±{tdEstimate.expected.toLocaleString()} candle ≈ {tdEstimate.pages} kredit (
              {tdEstimate.pages} panggilan × 5000 candle){tdKey ? ` · anggaran ${fmtEta(tdEstimate.pages * 8)} pada pelan Basic (8 kredit/min) · cache 12 jam selepas berjaya` : ' · masukkan API key di Settings'}. Bila kredit habis atau gagal, backtest guna Kraken PAXG/USD.
            </p>
            {tdKey && <TwelveCredit />}
          </div>
        )}
        <div className="row gap wrap">
          <button className="btn" disabled={busy} onClick={() => void run()} type="button">
            {busy ? 'Menjalankan…' : 'Jalankan backtest'}
          </button>
          {busy && (
            <button className="btn btn-ghost" type="button" onClick={() => abortRef.current?.abort()}>
              Batal
            </button>
          )}
          {result && (
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => downloadCsv(`tanya-sarah-backtest-${form.mode}.csv`, tradesToCsv(result.trades))}
            >
              Export CSV
            </button>
          )}
        </div>
        {progress && <p className="muted small">{progress}</p>}
        {error && <div className={`alert ${fallback ? 'alert-warn' : 'alert-bad'}`}>{error}</div>}
      </Card>

      {result && (
        <>
          <Card
            title="Keputusan"
            subtitle={`${result.coverage.source} · ${fmtDateOnly(result.coverage.from * 1000)} → ${fmtDateOnly(result.coverage.to * 1000)} · ${result.coverage.candles.toLocaleString()} candle trigger`}
          >
            <div className="stat-grid">
              <Stat label="Total return" value={fmtPct(result.metrics.totalReturnPct)} tone={result.metrics.totalReturnPct >= 0 ? 'good' : 'bad'} />
              <Stat label="Max drawdown" value={fmtPct(-result.metrics.maxDrawdownPct)} tone="bad" />
              <Stat label="Win rate" value={`${result.metrics.winRate.toFixed(1)}%`} hint={`${result.metrics.wins}W / ${result.metrics.losses}L`} />
              <Stat label="Profit factor" value={Number.isFinite(result.metrics.profitFactor) ? result.metrics.profitFactor.toFixed(2) : '∞'} />
              <Stat label="Expectancy" value={fmtMoney(result.metrics.expectancy)} tone={result.metrics.expectancy >= 0 ? 'good' : 'bad'} />
              <Stat label="Sharpe" value={result.metrics.sharpe.toFixed(2)} />
              <Stat
                label="Untung bersih (USD)"
                value={fmtMoney(result.metrics.finalEquity - result.options.initialEquity)}
                tone={result.metrics.finalEquity >= result.options.initialEquity ? 'good' : 'bad'}
              />
              <Stat label="Trade" value={`${result.metrics.trades}`} hint={`Lot ${result.options.lot} · trailing ${result.options.trailing ? 'ON' : 'OFF'}`} />
              <Stat label="Ekuiti akhir" value={fmtMoney(result.metrics.finalEquity)} />
            </div>
            <EquityCurve points={result.equityCurve} />
          </Card>

          {segments.length > 0 && (
            <Card title="Walk-forward" subtitle="Prestasi setiap segmen — bukan diuji pada data yang sama">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Segmen</th>
                      <th>Tempoh</th>
                      <th>Return</th>
                      <th>Max DD</th>
                      <th>Win rate</th>
                      <th>PF</th>
                      <th>Trade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {segments.map((s) => (
                      <tr key={s.label}>
                        <td>{s.label}</td>
                        <td>
                          {fmtDateOnly(s.from * 1000)} → {fmtDateOnly(s.to * 1000)}
                        </td>
                        <td className={s.metrics.totalReturnPct >= 0 ? 'tone-good' : 'tone-bad'}>{fmtPct(s.metrics.totalReturnPct)}</td>
                        <td>{fmtPct(-s.metrics.maxDrawdownPct)}</td>
                        <td>{s.metrics.winRate.toFixed(1)}%</td>
                        <td>{Number.isFinite(s.metrics.profitFactor) ? s.metrics.profitFactor.toFixed(2) : '∞'}</td>
                        <td>{s.metrics.trades}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card title="Trade list" subtitle="TP tutup penuh (satu TP). Trailing SL (jika ON) hanya naik, tidak turun.">
            <div className="table-wrap tall">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Arah</th>
                    <th>Buka</th>
                    <th>Tutup</th>
                    <th>Entry</th>
                    <th>Exit</th>
                    <th>SL</th>
                    <th>TP</th>
                    <th>Lot</th>
                    <th>PnL</th>
                    <th>R</th>
                    <th>Sebab</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.slice(-200).reverse().map((t) => (
                    <tr key={t.id}>
                      <td>{t.id}</td>
                      <td className={t.direction === 'buy' ? 'tone-good' : 'tone-bad'}>{t.direction.toUpperCase()}</td>
                      <td>{fmtDateOnly(t.openedAt * 1000)}</td>
                      <td>{fmtDateOnly(t.closedAt * 1000)}</td>
                      <td>{t.entry.toFixed(2)}</td>
                      <td>{t.exit.toFixed(2)}</td>
                      <td>{t.sl.toFixed(2)}</td>
                      <td>{t.tp1.toFixed(2)}</td>
                      <td>{t.lot.toFixed(2)}</td>
                      <td className={t.pnl >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(t.pnl)}</td>
                      <td>{t.rMultiple.toFixed(2)}</td>
                      <td>{EXIT_LABEL[t.exitReason] ?? t.exitReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.trades.length === 0 && <div className="empty">Tiada trade dijana. Cuba julat tarikh lain atau preset lain.</div>}
            </div>
          </Card>

          {report && (
            <Card
              title="Laporan analisis"
              subtitle={`Dijana automatik daripada keputusan backtest · ${form.mode === 'intraday' ? 'Intraday (M15)' : 'Scalping (M5)'} · julat ${fmtDateOnly(result.coverage.from * 1000)} → ${fmtDateOnly(result.coverage.to * 1000)}`}
            >
              <div className="row gap wrap">
                <Pill tone={pillTone(report.verdict.tone)}>{report.verdict.label}</Pill>
                <span className="muted small">
                  Trailing {result.options.trailing ? 'ON' : 'OFF'} · Lot {result.options.lot} · SL {result.options.slPips} pip · TP {result.options.tp1R}R · Spread{' '}
                  {result.options.spreadPips} pip · Slippage {result.options.slippagePips} pip
                </span>
              </div>

              <div className="stat-grid">
                <Stat label="Tempoh diuji" value={`${report.days.toFixed(0)} hari`} hint={`${report.tradesPerMonth.toFixed(1)} trade / bulan`} />
                <Stat label="Purata menang" value={`+${report.avgWinR.toFixed(2)}R`} tone="good" hint={`${result.metrics.wins} trade`} />
                <Stat label="Purata kalah" value={`−${report.avgLossR.toFixed(2)}R`} tone="bad" hint={`${result.metrics.losses} trade`} />
                <Stat label="Payoff" value={Number.isFinite(report.payoff) ? `${report.payoff.toFixed(2)} : 1` : '∞'} hint="Purata menang ÷ purata kalah" />
                <Stat label="Rentetan menang" value={`${report.maxConsecWins}`} hint={`Kalah berturut: ${report.maxConsecLosses}`} />
                <Stat label="Anggaran kos" value={fmtMoney(report.estimatedCost)} hint={`${fmtMoney(report.costPerTrade)} / trade`} />
              </div>

              <h3>Long (BUY) vs Short (SELL)</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Arah</th>
                      <th>Trade</th>
                      <th>Menang</th>
                      <th>Kalah</th>
                      <th>Win rate</th>
                      <th>Untung kasar</th>
                      <th>Rugi kasar</th>
                      <th>PnL bersih</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['buy', 'sell'] as const).map((dir) => {
                      const s = report[dir];
                      return (
                        <tr key={dir}>
                          <td className={dir === 'buy' ? 'tone-good' : 'tone-bad'}>{dir === 'buy' ? 'BUY (Long)' : 'SELL (Short)'}</td>
                          <td>{s.trades}</td>
                          <td>{s.wins}</td>
                          <td>{s.losses}</td>
                          <td>{s.winRate.toFixed(1)}%</td>
                          <td className="tone-good">{fmtMoney(s.grossProfit)}</td>
                          <td className="tone-bad">{fmtMoney(-s.grossLoss)}</td>
                          <td className={s.pnl >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(s.pnl)}</td>
                        </tr>
                      );
                    })}
                    <tr>
                      <td><b>Jumlah</b></td>
                      <td>{result.trades.length}</td>
                      <td>{report.buy.wins + report.sell.wins}</td>
                      <td>{report.buy.losses + report.sell.losses}</td>
                      <td>{result.metrics.winRate.toFixed(1)}%</td>
                      <td className="tone-good">{fmtMoney(report.buy.grossProfit + report.sell.grossProfit)}</td>
                      <td className="tone-bad">{fmtMoney(-(report.buy.grossLoss + report.sell.grossLoss))}</td>
                      <td className={report.buy.pnl + report.sell.pnl >= 0 ? 'tone-good' : 'tone-bad'}>
                        {fmtMoney(report.buy.pnl + report.sell.pnl)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                {result.trades.length === 0 && <div className="empty">Tiada trade untuk dipecahkan ikut arah.</div>}
              </div>

              <h3>Penemuan</h3>
              <ul className="report-list">
                {report.findings.map((f, i) => (
                  <li key={i}>
                    <Pill tone={pillTone(f.tone)}>{FINDING_LABEL[f.tone]}</Pill>
                    {f.text}
                  </li>
                ))}
              </ul>

              <h3>Prestasi setiap {report.periodUnit} (MYT)</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{report.periodUnit === 'bulan' ? 'Bulan' : 'Tahun'}</th>
                      <th>Trade</th>
                      <th>Menang</th>
                      <th>Win rate</th>
                      <th>PnL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.label}>
                        <td>{r.label}</td>
                        <td>{r.trades}</td>
                        <td>{r.wins}</td>
                        <td>{r.winRate.toFixed(1)}%</td>
                        <td className={r.pnl >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(r.pnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {report.rows.length === 0 && <div className="empty">Tiada trade untuk dianalisis.</div>}
              </div>

              <h3>Taburan exit</h3>
              <p className="muted small">
                Cara trade ditutup dalam backtest. TP dan SL ialah had asal. Time stop dan Hujung data ialah penutupan paksa bila had itu belum kena.
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Cara keluar</th>
                      <th>Maksud</th>
                      <th>Bilangan</th>
                      <th>Peratus</th>
                      <th>PnL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.exits.map((e) => (
                      <tr key={e.key}>
                        <td>{e.label}</td>
                        <td className="muted small">{e.description}</td>
                        <td>{e.count}</td>
                        <td>{e.pct.toFixed(1)}%</td>
                        <td className={e.pnl >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(e.pnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="muted small">
                Laporan ini dijana automatik daripada statistik backtest. Ia alat bantu keputusan, bukan nasihat pelaburan. Uji julat tarikh lain dan
                walk-forward sebelum menggunakan akaun sebenar.
              </p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
