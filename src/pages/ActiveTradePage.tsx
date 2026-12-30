import { useState } from 'react';
import { useMarket } from '../state/market';
import { useTrades, type TradesValue } from '../state/trades';
import { Card, Field, NumberInput, Pill, Stat } from '../components/ui';
import {
  STAGE_LABELS,
  TIME_STOP_MS,
  closedPct,
  priceMovePips,
  rPrice,
  stageProgress,
  tradePnl,
  type PendingStage
} from '../lib/trailing';
import { fmtDate, fmtMoney, fmtPrice } from '../lib/format';
import type { PageId } from '../nav';
import type { ActiveTrade, Direction, SetupKind, TradeStage } from '../lib/types';

function StagePrompt({
  trade,
  pending,
  price,
  onChoose
}: {
  trade: ActiveTrade;
  pending: PendingStage;
  price: number;
  onChoose: (stage: TradeStage, choice: string) => void;
}) {
  return (
    <div className={`stage-prompt ${pending.loud ? 'stage-loud' : 'stage-soft'}`}>
      <div className="row wrap gap stage-prompt-head">
        <Pill tone={pending.loud ? 'bad' : 'warn'}>Stage {pending.stage} · {STAGE_LABELS[pending.stage]}</Pill>
        <strong>{pending.title}</strong>
        <span className="muted small">Harga {fmtPrice(price)} · {trade.direction === 'buy' ? 'BUY' : 'SELL'}</span>
      </div>
      <p>{pending.message}</p>
      <div className="stage-options">
        {pending.options.map((o) => (
          <button key={o.id} className="stage-option" type="button" onClick={() => onChoose(pending.stage, o.id)}>
            <b>{o.id}</b>
            <span>
              {o.label}
              {o.hint && <small className="muted"> — {o.hint}</small>}
            </span>
          </button>
        ))}
      </div>
      {pending.note && <p className="muted small">{pending.note}</p>}
      <p className="muted small">PWA cadang sahaja — anda yang ubah SL / tutup posisi di MT4/MT5. Keputusan direkod dalam Journal.</p>
    </div>
  );
}

function TradeCard({ trade, tv }: { trade: ActiveTrade; tv: TradesValue }) {
  const { settings, candles, session } = useMarket();
  const ev = tv.evaluations[trade.id];
  const market = tv.marketFor(trade);
  const price = market?.price ?? trade.entry;
  const [slInput, setSlInput] = useState('');
  const [manage, setManage] = useState(false);
  const pnl = tradePnl(trade, price);
  const rNow = ev?.priceR ?? priceMovePips(trade, price) / trade.riskPips;
  const reached = ev?.reached ?? trade.reached;
  const progress = stageProgress({ ...trade, reached });
  const remainingPct = Math.max(0, 100 - closedPct(trade));
  const next = ev?.nextTarget ?? null;
  const nonOpen = session.status !== 'OPEN';
  const hiddenSoftAlerts = nonOpen && ev ? ev.pending.filter((p) => p.stage === 2 || p.stage === 3) : [];
  const timeStopAt = trade.createdAt + TIME_STOP_MS;
  const timeStopLeft = timeStopAt - (market?.now ?? Date.now());
  const fmtLeft = (ms: number) => {
    const m = Math.max(0, Math.round(ms / 60000));
    const h = Math.floor(m / 60);
    return h > 0 ? `${h}j ${m % 60}m` : `${m}m`;
  };

  const applySl = () => {
    const n = Number(slInput);
    if (!isFinite(n) || n <= 0) return;
    tv.modifySl(trade.id, n);
    setSlInput('');
  };

  return (
    <Card
      title={`Active trade · ${trade.direction.toUpperCase()} XAU/USD`}
      subtitle={`Dibuka ${fmtDate(trade.createdAt)} MYT · ${trade.mode === 'intraday' ? 'Intraday' : 'Scalping'} · setup ${trade.setupKind}${trade.breakoutLevel !== undefined ? ` @ ${trade.breakoutLevel.toFixed(2)}` : ''} · lot ${trade.lot.toFixed(2)}`}
      actions={
        <div className="pill-row">
          <Pill tone={rNow >= 0 ? 'good' : 'bad'}>{rNow.toFixed(2)}R</Pill>
          {trade.noisyStage3 && <Pill tone="warn">Stage 3 noisy</Pill>}
          {trade.partials.length > 0 && <Pill tone="gold">Partial {closedPct(trade)}%</Pill>}
        </div>
      }
    >
      <div className="stat-grid">
        <Stat label="Entry" value={fmtPrice(trade.entry)} hint={trade.direction === 'buy' ? 'BUY' : 'SELL'} />
        <Stat label="SL semasa" value={fmtPrice(trade.sl)} hint={`SL asal ${fmtPrice(trade.initialSl)}`} tone="bad" />
        <Stat label="TP (satu TP)" value={fmtPrice(trade.tp1)} hint={`${settings.tp1R}R · tutup penuh`} tone="good" />
        <Stat label="Harga semasa" value={fmtPrice(price)} hint={`${priceMovePips(trade, price).toFixed(1)} pip`} />
        <Stat label="PnL anggaran" value={fmtMoney(pnl)} hint={`Baki ${remainingPct}% · ${(remainingPct / 100 * trade.lot).toFixed(2)} lot`} tone={pnl >= 0 ? 'good' : 'bad'} />
        <Stat label="Risiko asal" value={fmtMoney(trade.lot * trade.riskPips * trade.pipValue)} hint={`${trade.riskPips.toFixed(0)} pip SL`} />
      </div>

      <div className="stage-progress">
        {([1, 2, 3] as const).map((s) => {
          const key = (`s${s}` as 's1' | 's2' | 's3');
          const reachedIt = progress[key];
          const r = s === 1 ? settings.trailR1 : s === 2 ? settings.trailR2 : settings.trailR3;
          return (
            <div key={s} className={`stage-step ${reachedIt ? 'done' : ''}`}>
              <div className="stage-bar">
                <span style={{ width: `${Math.max(0, Math.min(100, (Math.max(0, rNow) / r) * 100))}%` }} />
              </div>
              <small>
                Stage {s} · {r}R <b>{rPrice(trade, r).toFixed(2)}</b> {reachedIt ? '✓' : ''}
              </small>
            </div>
          );
        })}
        <div className="stage-step">
          <div className="stage-bar">
            <span style={{ width: `${Math.max(0, Math.min(100, (Math.max(0, rNow) / settings.trailR3) * 100))}%` }} />
          </div>
          <small>
            {next
              ? `Seterusnya: Stage ${next.stage} dalam ${next.pips.toFixed(1)} pip → ${next.price.toFixed(2)}`
              : 'Semua sasaran R dicapai — trail ikut swing sehingga TP2 / invalidation.'}
          </small>
        </div>
      </div>
      <p className="muted small">
        {timeStopLeft > 0
          ? `Time stop 24 jam (dari masa entry): ${fmtLeft(timeStopLeft)} lagi, pada ${fmtDate(timeStopAt)} MYT.`
          : `Time stop 24 jam sudah tiba (${fmtDate(timeStopAt)} MYT) — semak alert Stage 5.`}
      </p>

      {ev && ev.pending.length > 0 && (
        <div className="stack">
          {ev.pending.map((p) => (
            <StagePrompt key={p.alertKey} trade={trade} pending={p} price={price} onChoose={(stage, choice) => tv.chooseStage(trade.id, stage, choice)} />
          ))}
          {hiddenSoftAlerts.length > 0 && (
            <p className="muted small">
              {session.status === 'SLEEPING_WINDOW'
                ? 'Sleeping window 23:00–08:00 MYT: alert Stage 2/3 ditahan. Pilihan masih boleh dibuat di sini.'
                : 'Di luar trading hours: alert Stage 2/3 ditahan.'}
            </p>
          )}
        </div>
      )}

      <div className="row gap wrap">
        <button className="btn btn-ghost btn-small" type="button" onClick={() => setManage((v) => !v)}>
          {manage ? 'Tutup panel urus' : 'Urus trade'}
        </button>
        <button className="btn btn-ghost btn-small" type="button" onClick={() => tv.partialClose(trade.id, settings.partialExitPct)} disabled={remainingPct <= 0}>
          Partial close {settings.partialExitPct}%
        </button>
        <button className="btn btn-danger btn-small" type="button" onClick={() => tv.closePosition(trade.id)}>
          Close trade
        </button>
      </div>

      {manage && (
        <div className="manage-panel">
          <div className="row gap wrap">
            <Field label="SL baharu" hint={`Hanya arah lebih selamat (${trade.direction === 'buy' ? 'lebih tinggi' : 'lebih rendah'} daripada ${fmtPrice(trade.sl)})`}>
              <NumberInput value={Number(slInput) || 0} onChange={(v) => setSlInput(String(v))} step={0.01} />
            </Field>
            <button className="btn btn-ghost btn-small" type="button" onClick={applySl} disabled={!slInput}>
              Modify SL
            </button>
          </div>
          <p className="muted small">
            Selepas SL diubah di MT4/MT5, rekod SL baharu di sini. Semua perubahan disimpan dalam trade &amp; Journal.
            {candles.M15 ? ` Data M15: ${candles.M15.source}${candles.M15.cached ? ' (cache)' : ''}.` : ''}
          </p>
        </div>
      )}

      {trade.slHistory.length > 1 && (
        <p className="muted small">
          SL history: {trade.slHistory.map((h) => `${h.sl.toFixed(2)} (${h.reason})`).join(' → ')}
        </p>
      )}

      <div>
        <strong className="small">Log keputusan stage</strong>
        {trade.log.length === 0 ? (
          <p className="muted small">Belum ada keputusan stage. Alert akan muncul apabila 1R / 1.2R / 1.5R+swing / invalidation tercapai.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Masa MYT</th>
                  <th>Stage</th>
                  <th>Pilihan</th>
                  <th>Harga</th>
                  <th>SL baharu</th>
                  <th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {trade.log.slice().reverse().map((l, i) => (
                  <tr key={`${l.at}-${i}`}>
                    <td>{fmtDate(l.at)}</td>
                    <td>{l.stage === 0 ? '0 · Entry/Urus' : `${l.stage} · ${STAGE_LABELS[l.stage]}`}</td>
                    <td>
                      <b>{l.choice}</b> {l.label}
                    </td>
                    <td>{l.price.toFixed(2)}</td>
                    <td>{l.newSl === null ? '—' : l.newSl.toFixed(2)}</td>
                    <td className="wrap-cell">{l.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {nonOpen && (
        <p className="muted small">
          {session.status === 'SLEEPING_WINDOW'
            ? 'SLEEP HOURS: Stage 1, 4 & 5 masih dihantar dengan label SLEEP HOURS; alert Stage 2/3 ditahan sehingga 08:00 MYT.'
            : 'Sesi ditutup: alert Stage 1, 4 & 5 masih dihantar; alert Stage 2/3 ditahan.'}
        </p>
      )}
    </Card>
  );
}

export function ActiveTradePage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings } = useMarket();
  const tv = useTrades();
  const [form, setForm] = useState({
    direction: 'buy' as Direction,
    entry: 0,
    sl: 0,
    tp1: 0,
    tp2: 0,
    lot: 0.01,
    mode: settings.mode,
    setupKind: 'bbma' as SetupKind,
    breakoutLevel: 0
  });
  const [formMsg, setFormMsg] = useState('');

  const submitManual = () => {
    if (!(form.entry > 0) || !(form.sl > 0)) {
      setFormMsg('Isi entry dan SL yang sah.');
      return;
    }
    if (form.sl === form.entry) {
      setFormMsg('SL tidak boleh sama dengan entry.');
      return;
    }
    if (!(form.lot > 0)) {
      setFormMsg('Lot mesti > 0.');
      return;
    }
    const dist = Math.abs(form.entry - form.sl);
    const tp1 = form.tp1 > 0 ? form.tp1 : form.direction === 'buy' ? form.entry + dist * settings.tp1R : form.entry - dist * settings.tp1R;
    const tp2 = form.tp2 > 0 ? form.tp2 : form.direction === 'buy' ? form.entry + dist * settings.tp2R : form.entry - dist * settings.tp2R;
    tv.addManualTrade({
      direction: form.direction,
      entry: form.entry,
      sl: form.sl,
      tp1,
      tp2,
      lot: form.lot,
      mode: form.mode,
      setupKind: form.setupKind,
      breakoutLevel: form.setupKind === 'breakout' && form.breakoutLevel > 0 ? form.breakoutLevel : undefined
    });
    setFormMsg('Trade direkod. Alert Stage 1/2/3/4 aktif untuk trade ini.');
    setForm({ ...form, entry: 0, sl: 0, tp1: 0, tp2: 0 });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Active Trade</h1>
          <p className="muted">Trailing &amp; exit alert SOP untuk manual entry MT4/MT5. PWA cadang, anda pilih A/B/C/D.</p>
        </div>
        <div className="pill-row">
          <Pill tone={tv.openTrades.length > 0 ? 'gold' : 'neutral'}>{tv.openTrades.length} terbuka</Pill>
          <Pill tone="neutral">{tv.closedTrades.length} ditutup</Pill>
        </div>
      </div>

      {tv.openTrades.length === 0 ? (
        <div className="empty">
          <strong>Tiada trade aktif.</strong>
          <p className="muted">
            Buka <b>Signals</b> dan tekan <b>I Entered</b> pada isyarat sah, atau rekod trade manual di bawah.
          </p>
          <button className="btn btn-ghost btn-small" type="button" onClick={() => onNavigate('signals')}>
            Pergi ke Signals
          </button>
        </div>
      ) : (
        tv.openTrades.map((t) => <TradeCard key={t.id} trade={t} tv={tv} />)
      )}

      <Card title="Rekod trade manual (sudah entry di MT4/MT5)" subtitle="Stage 0: rekod entry, SL, TP dan lot manual.">
        <div className="form-grid">
          <Field label="Arah">
            <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
              <option value="buy">BUY</option>
              <option value="sell">SELL</option>
            </select>
          </Field>
          <Field label="Mod">
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as 'intraday' | 'scalping' })}>
              <option value="intraday">Intraday (M15)</option>
              <option value="scalping">Scalping (M5)</option>
            </select>
          </Field>
          <Field label="Setup">
            <select value={form.setupKind} onChange={(e) => setForm({ ...form, setupKind: e.target.value as SetupKind })}>
              <option value="bbma">BBMA M15 (invalidasi: M15 MA50)</option>
              <option value="breakout">Breakout SNR/trendline (invalidasi: M5 dalam zon)</option>
              <option value="other">Lain-lain</option>
            </select>
          </Field>
          {form.setupKind === 'breakout' && (
            <Field label="Aras breakout" hint="Contoh: resistance yang dipecah">
              <NumberInput value={form.breakoutLevel} onChange={(v) => setForm({ ...form, breakoutLevel: v })} step={0.01} />
            </Field>
          )}
          <Field label="Entry">
            <NumberInput value={form.entry} onChange={(v) => setForm({ ...form, entry: v })} step={0.01} />
          </Field>
          <Field label="SL">
            <NumberInput value={form.sl} onChange={(v) => setForm({ ...form, sl: v })} step={0.01} />
          </Field>
          <Field label="TP1" hint={`Kosong = ${settings.tp1R}R`}>
            <NumberInput value={form.tp1} onChange={(v) => setForm({ ...form, tp1: v })} step={0.01} />
          </Field>
          <Field label="TP2" hint={`Kosong = ${settings.tp2R}R`}>
            <NumberInput value={form.tp2} onChange={(v) => setForm({ ...form, tp2: v })} step={0.01} />
          </Field>
          <Field label="Lot">
            <NumberInput value={form.lot} onChange={(v) => setForm({ ...form, lot: v })} step={0.01} min={0.01} />
          </Field>
        </div>
        {formMsg && <div className="alert alert-good">{formMsg}</div>}
        <div className="row gap">
          <button className="btn" type="button" onClick={submitManual}>
            Rekod trade (Stage 0)
          </button>
        </div>
      </Card>

      <Card title="Trade ditutup" subtitle="Ringkasan PnL vs simulasi SL asal dikekalkan. Semua keputusan ada dalam Journal.">
        {tv.closedTrades.length === 0 ? (
          <div className="empty">Belum ada trade ditutup.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Dibuka</th>
                  <th>Arah</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Lot</th>
                  <th>PnL</th>
                  <th>Simulasi SL asal</th>
                  <th>Stage</th>
                  <th>Pilihan</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {tv.closedTrades.map((t) => (
                  <tr key={t.id}>
                    <td>{fmtDate(t.createdAt)}</td>
                    <td className={t.direction === 'buy' ? 'tone-good' : 'tone-bad'}>{t.direction.toUpperCase()}</td>
                    <td>{t.entry.toFixed(2)}</td>
                    <td>{t.exitPrice?.toFixed(2) ?? '—'}</td>
                    <td>{t.lot.toFixed(2)}</td>
                    <td className={(t.realizedPnl ?? 0) >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(t.realizedPnl ?? 0)}</td>
                    <td className={(t.simOriginalSlPnl ?? 0) >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(t.simOriginalSlPnl ?? 0)}</td>
                    <td>{([1, 2, 3, 4, 5] as const).filter((s) => t.reached[`s${s}`]).join(', ') || '—'}</td>
                    <td>{(['s1', 's2', 's3', 's4', 's5'] as const).filter((k) => t.decisions[k]).map((k) => `${k.toUpperCase()}:${t.decisions[k]}`).join(' ') || '—'}</td>
                    <td>
                      <button className="btn btn-ghost btn-small" type="button" onClick={() => tv.removeTrade(t.id)}>
                        Padam
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
