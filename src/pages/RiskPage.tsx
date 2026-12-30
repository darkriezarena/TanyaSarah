import { useState } from 'react';
import { useMarket } from '../state/market';
import { Card, Field, NumberInput, Pill, Stat } from '../components/ui';
import { buildPricePlan, calcLot, JUSTMARKETS_XAUUSD, maxPositionsAtRisk } from '../lib/risk';
import { fmtMoney, fmtPrice } from '../lib/format';
import type { Direction } from '../lib/types';

export function RiskPage() {
  const { settings, updateSettings, quote } = useMarket();
  const [direction, setDirection] = useState<Direction>('buy');
  const liveEntry = (dir: Direction) => (quote ? (dir === 'buy' ? quote.ask ?? quote.last : quote.bid ?? quote.last) : 2400);
  const [entry, setEntry] = useState<number>(() => liveEntry(direction));
  const [manualEntry, setManualEntry] = useState(false);

  // Single TP (TP = SL × R, closes the whole lot).
  const plan = buildPricePlan(direction, entry, settings.slPips, settings.tp1R, settings.tp1R);
  const lot = calcLot({
    equity: settings.accountEquity,
    riskPct: settings.riskPct,
    slPips: settings.slPips,
    pipValuePerLot: settings.pipValuePerLot
  });
  const maxPos = maxPositionsAtRisk(settings.riskPct, settings.maxOpenRiskPct);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Risk Calculator</h1>
          <p className="muted">JustMarkets XAUUSD · contract 100 · min lot {JUSTMARKETS_XAUUSD.minLot.toFixed(2)} · step 0.01</p>
        </div>
        <Pill tone="gold">Kalkulator rujukan — isyarat live guna lot manual {settings.manualLot.toFixed(2)}</Pill>
      </div>

      <div className="grid grid-2">
        <Card title="Parameter akaun" subtitle="Perubahan disimpan ke Settings">
          <div className="form-grid">
            <Field label="Ekuiti akaun (USD)">
              <NumberInput value={settings.accountEquity} onChange={(v) => updateSettings({ accountEquity: v })} step={100} min={0} />
            </Field>
            <Field label="Risiko per trade (%)" hint="0.5% – 2%">
              <NumberInput value={settings.riskPct} onChange={(v) => updateSettings({ riskPct: v })} step={0.1} min={0} max={5} />
            </Field>
            <Field label="Max total open risk (%)">
              <NumberInput value={settings.maxOpenRiskPct} onChange={(v) => updateSettings({ maxOpenRiskPct: v })} step={0.5} min={0} />
            </Field>
            <Field label="SL (pip)">
              <NumberInput value={settings.slPips} onChange={(v) => updateSettings({ slPips: v })} step={1} min={1} />
            </Field>
            <Field label="TP (R)" hint="TP = SL × R, satu TP sahaja">
              <NumberInput value={settings.tp1R} onChange={(v) => updateSettings({ tp1R: v })} step={0.1} min={0.1} />
            </Field>
            <Field label="Nilai pip per 1.00 lot (USD)" hint="Default $10 untuk XAUUSD (0.10 move × 100)">
              <NumberInput value={settings.pipValuePerLot} onChange={(v) => updateSettings({ pipValuePerLot: v })} step={1} min={1} />
            </Field>
          </div>

          {!lot.valid ? (
            <div className="alert alert-bad">
              <strong>Modal tidak mencukupi untuk min lot.</strong>
              <p>{lot.reason}</p>
            </div>
          ) : (
            <div className="alert alert-good">
              Lot sah: <b>{lot.lot.toFixed(2)}</b> · risiko sebenar {fmtMoney(lot.lot * settings.slPips * settings.pipValuePerLot)} ·
              baki risiko ceiling {fmtMoney(Math.max(0, (settings.accountEquity * settings.maxOpenRiskPct) / 100 - settings.riskPct * settings.accountEquity / 100))}
            </div>
          )}

          <div className="stat-grid">
            <Stat label="Risiko diminta" value={fmtMoney(lot.riskAmount)} />
            <Stat label="Risiko pada min lot" value={fmtMoney(lot.riskAtMinLot)} tone={lot.valid ? 'good' : 'bad'} />
            <Stat label="Max posisi pada ceiling" value={`${maxPos}`} hint={`${settings.riskPct}% × ${maxPos} = ${(settings.riskPct * maxPos).toFixed(1)}%`} />
          </div>
        </Card>

        <Card title="Pelan harga" subtitle={`Entry, SL, TP untuk ${direction.toUpperCase()}`}>
          <div className="chip-row">
            <button className={`chip ${direction === 'buy' ? 'on' : ''}`} onClick={() => setDirection('buy')} type="button">BUY</button>
            <button className={`chip ${direction === 'sell' ? 'on' : ''}`} onClick={() => setDirection('sell')} type="button">SELL</button>
            {quote && (
              <button className="chip" type="button" onClick={() => { setManualEntry(false); setEntry(liveEntry(direction)); }}>
                Guna harga live
              </button>
            )}
          </div>
          <Field label="Entry price" hint={manualEntry ? 'Input manual' : 'Dari quote semasa'}>
            <NumberInput value={entry} onChange={(v) => { setManualEntry(true); setEntry(v); }} step={0.01} />
          </Field>
          <div className="levels">
            <div><small>Entry</small><strong>{fmtPrice(entry)}</strong></div>
            <div><small>SL ({plan.slPips} pip)</small><strong className="tone-bad">{fmtPrice(plan.sl)}</strong></div>
            <div><small>TP ({settings.tp1R}R, satu TP)</small><strong className="tone-good">{fmtPrice(plan.tp1)}</strong></div>
            <div><small>Lot (kalkulator)</small><strong>{lot.valid ? lot.lot.toFixed(2) : '—'}</strong></div>
            <div><small>Profit TP</small><strong className="tone-good">{lot.valid ? fmtMoney(lot.lot * settings.slPips * settings.pipValuePerLot * settings.tp1R) : '—'}</strong></div>
          </div>
          <p className="muted small">
            SL distance {fmtPrice(plan.slPips * 0.1)} harga. Isyarat tidak sah jika lot bulat &lt; 0.01. Contoh $100 dengan SL 20 pip:
            0.005 lot diminta → TIDAK SAH.
          </p>
        </Card>
      </div>

      <Card title="Jadual lot" subtitle={`Nilai pip $${settings.pipValuePerLot} per 1.00 lot · JustMarkets min 0.01`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Modal</th>
                <th>Risk %</th>
                <th>Risiko $</th>
                <th>SL 20 pip</th>
                <th>Status</th>
                <th>SL 30 pip</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {[100, 1000, 10000].map((equity) => {
                const r = calcLot({ equity, riskPct: settings.riskPct, slPips: 20, pipValuePerLot: settings.pipValuePerLot });
                const r30 = calcLot({ equity, riskPct: settings.riskPct, slPips: 30, pipValuePerLot: settings.pipValuePerLot });
                return (
                  <tr key={equity}>
                    <td>{fmtMoney(equity, 0)}</td>
                    <td>{settings.riskPct}%</td>
                    <td>{fmtMoney(r.riskAmount)}</td>
                    <td>
                      {r.valid ? r.lot.toFixed(2) : `${r.rawLot.toFixed(4)} → TIDAK SAH`}
                    </td>
                    <td>{r.valid ? <Pill tone="good">SAH</Pill> : <Pill tone="bad">MIN LOT</Pill>}</td>
                    <td>
                      {r30.valid ? r30.lot.toFixed(2) : `${r30.rawLot.toFixed(4)} → TIDAK SAH`}
                    </td>
                    <td>{r30.valid ? <Pill tone="good">SAH</Pill> : <Pill tone="bad">MIN LOT</Pill>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
