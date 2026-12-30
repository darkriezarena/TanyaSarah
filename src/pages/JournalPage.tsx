import { useEffect, useState } from 'react';
import { Card, Field, NumberInput, Pill } from '../components/ui';
import { JOURNAL_CHANGED_EVENT, deleteJournal, listJournal, saveJournal } from '../lib/store';
import { fmtDate, fmtMoney } from '../lib/format';
import type { Direction, JournalEntry } from '../lib/types';

function emptyForm(): Omit<JournalEntry, 'id' | 'createdAt'> {
  return {
    tradeDate: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
    symbol: 'XAU/USD',
    direction: 'buy',
    entry: 0,
    exit: 0,
    lot: 0.01,
    pnl: 0,
    notes: '',
    tags: []
  };
}

function kindLabel(e: JournalEntry): string {
  if (e.kind === 'summary') return 'Tutup trade';
  if (e.kind === 'stage') return e.stage === 0 ? 'Stage 0' : `Stage ${e.stage ?? ''}`;
  return 'Manual';
}

export function JournalPage() {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [form, setForm] = useState(emptyForm());
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');

  const reload = async () => setEntries(await listJournal());
  useEffect(() => {
    void reload();
    const handler = () => void reload();
    window.addEventListener(JOURNAL_CHANGED_EVENT, handler);
    return () => window.removeEventListener(JOURNAL_CHANGED_EVENT, handler);
  }, []);

  const save = async () => {
    if (!form.notes && form.entry === 0) {
      setError('Isi sekurang-kurangnya harga entry atau nota.');
      return;
    }
    setError('');
    const entry: JournalEntry = {
      ...form,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      notes: form.notes,
      kind: 'manual',
      tags: tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    };
    await saveJournal(entry);
    setForm(emptyForm());
    setTags('');
    await reload();
  };

  const remove = async (id: string) => {
    await deleteJournal(id);
    await reload();
  };

  const tradeEntries = entries.filter((e) => e.kind !== 'stage' || e.choice === 'ENTRY');
  const closedEntries = entries.filter((e) => e.kind === 'summary' || (e.kind !== 'stage' && typeof e.pnl === 'number' && e.pnl !== 0));
  const totalPnl = closedEntries.reduce((a, e) => a + (e.pnl ?? 0), 0);
  const wins = closedEntries.filter((e) => (e.pnl ?? 0) > 0).length;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Journal</h1>
          <p className="muted">Disimpan dalam IndexedDB peranti ini (offline). Semua keputusan Trailing SOP direkod automatik.</p>
        </div>
        <div className="pill-row">
          <Pill tone="neutral">{entries.length} rekod</Pill>
          {closedEntries.length > 0 && <Pill tone={totalPnl >= 0 ? 'good' : 'bad'}>{fmtMoney(totalPnl)}</Pill>}
          {closedEntries.length > 0 && <Pill tone="gold">Win {Math.round((wins / closedEntries.length) * 100)}%</Pill>}
        </div>
      </div>

      <Card title="Tambah rekod trade manual">
        <div className="form-grid">
          <Field label="Tarikh">
            <input type="date" value={form.tradeDate} onChange={(e) => setForm({ ...form, tradeDate: e.target.value })} />
          </Field>
          <Field label="Arah">
            <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>
              <option value="buy">BUY</option>
              <option value="sell">SELL</option>
            </select>
          </Field>
          <Field label="Entry">
            <NumberInput value={form.entry} onChange={(v) => setForm({ ...form, entry: v })} step={0.01} />
          </Field>
          <Field label="Exit">
            <NumberInput value={form.exit ?? 0} onChange={(v) => setForm({ ...form, exit: v })} step={0.01} />
          </Field>
          <Field label="Lot">
            <NumberInput value={form.lot} onChange={(v) => setForm({ ...form, lot: v })} step={0.01} min={0} />
          </Field>
          <Field label="PnL (USD)">
            <NumberInput value={form.pnl ?? 0} onChange={(v) => setForm({ ...form, pnl: v })} step={0.01} />
          </Field>
          <Field label="Tag" hint="Pisahkan dengan koma">
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="csak, h4-bullish" />
          </Field>
          <Field label="Nota">
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Kenapa entry ini diambil…" />
          </Field>
        </div>
        {error && <div className="alert alert-bad">{error}</div>}
        <button className="btn" onClick={() => void save()} type="button">Simpan rekod</button>
      </Card>

      <Card title="Rekod" subtitle={`${tradeEntries.length} trade/log SOP · ${entries.length} jumlah rekod termasuk log stage.`}>
        {entries.length === 0 ? (
          <div className="empty">Belum ada rekod. Tambah trade pertama anda di atas, atau tekan “I Entered” pada isyarat.</div>
        ) : (
          <div className="table-wrap tall">
            <table>
              <thead>
                <tr>
                  <th>Tarikh</th>
                  <th>Jenis</th>
                  <th>Arah</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Lot</th>
                  <th>PnL</th>
                  <th>R</th>
                  <th>Pilihan</th>
                  <th>Nota</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const isStage = e.kind === 'stage' && e.choice !== 'ENTRY';
                  return (
                    <tr key={e.id}>
                      <td title={fmtDate(e.createdAt)}>{e.tradeDate}</td>
                      <td>
                        <Pill tone={e.kind === 'summary' ? 'good' : isStage ? 'gold' : 'neutral'}>{kindLabel(e)}</Pill>
                      </td>
                      <td className={e.direction === 'buy' ? 'tone-good' : 'tone-bad'}>{e.direction.toUpperCase()}</td>
                      <td>{e.entry ? e.entry.toFixed(2) : '—'}</td>
                      <td>{e.exit ? e.exit.toFixed(2) : '—'}</td>
                      <td>{e.lot.toFixed(2)}</td>
                      <td className={isStage ? 'muted' : (e.pnl ?? 0) >= 0 ? 'tone-good' : 'tone-bad'}>
                        {isStage ? '—' : fmtMoney(e.pnl ?? 0)}
                      </td>
                      <td>{e.rMultiple !== undefined && !isStage ? `${e.rMultiple.toFixed(2)}R` : '—'}</td>
                      <td>{e.choice ? `${e.choice}${e.choiceLabel ? ` · ${e.choiceLabel}` : ''}` : '—'}</td>
                      <td className="wrap-cell">{e.notes}</td>
                      <td>
                        <button className="btn btn-ghost btn-small" onClick={() => void remove(e.id)} type="button">Padam</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Rekod terakhir disimpan {entries[0] ? fmtDate(entries[0].createdAt) : '—'} MYT. Ringkasan trade ditutup: stage dicapai, pilihan
          A/B/C/D, PnL akhir vs simulasi SL asal dikekalkan. API key Twelve Data tidak pernah masuk Journal atau backup.
        </p>
      </Card>
    </div>
  );
}
