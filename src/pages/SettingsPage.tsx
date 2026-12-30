import { useEffect, useState } from 'react';
import { useMarket } from '../state/market';
import { Card, Field, NumberInput, Pill, Toggle } from '../components/ui';
import { TwelveCredit } from '../components/TwelveCredit';
import {
  DEFAULT_SETTINGS,
  buildBackup,
  clearSound,
  listJournal,
  loadSound,
  maskKey,
  saveSound
} from '../lib/store';
import { testTwelveKey } from '../lib/twelvedata';
import { sourceLabel } from '../lib/data';
import { playAlertSound, previewSound, requestNotificationPermission } from '../lib/alerts';
import type { Timeframe } from '../lib/types';

export function SettingsPage() {
  const { settings, updateSettings, refresh, newsSource, candles } = useMarket();
  const [soundPreview, setSoundPreview] = useState<string>('');
  const [soundInfo, setSoundInfo] = useState<string>('');
  const [permission, setPermission] = useState<string>('Notification' in window ? Notification.permission : 'unsupported');
  const [message, setMessage] = useState('');
  const [keyDraft, setKeyDraft] = useState(settings.twelveDataKey);
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{ state: 'idle' | 'testing' | 'ok' | 'bad'; message: string }>({
    state: 'idle',
    message: settings.twelveDataKey ? 'Key disimpan pada peranti ini.' : 'Tiada key — Twelve Data tidak digunakan.'
  });

  useEffect(() => {
    void loadSound().then((s) => {
      if (s) {
        setSoundInfo(`${s.name} (${(s.blob.size / 1024).toFixed(1)} KB)`);
        setSoundPreview(URL.createObjectURL(s.blob));
      }
    });
    return () => {
      if (soundPreview) URL.revokeObjectURL(soundPreview);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setKeyDraft(settings.twelveDataKey);
  }, [settings.twelveDataKey]);

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a)$/i.test(file.name)) {
      setMessage('Fail mesti audio (mp3 / wav / ogg / m4a).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setMessage('Saiz fail melebihi 2 MB. Pilih fail lebih kecil.');
      return;
    }
    await saveSound({ name: file.name, blob: file });
    if (soundPreview) URL.revokeObjectURL(soundPreview);
    setSoundPreview(URL.createObjectURL(file));
    setSoundInfo(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
    updateSettings({ soundName: file.name, soundEnabled: true });
    setMessage('Bunyi notifikasi disimpan dalam IndexedDB peranti ini.');
  };

  const onRemoveSound = async () => {
    await clearSound();
    if (soundPreview) URL.revokeObjectURL(soundPreview);
    setSoundPreview('');
    setSoundInfo('');
    updateSettings({ soundName: 'default' });
    setMessage('Bunyi custom dipadam. Bunyi notifikasi Tanya Sarah (default) akan digunakan.');
  };

  const askPermission = async () => {
    const p = await requestNotificationPermission();
    setPermission(p);
  };

  const saveKey = () => {
    const key = keyDraft.trim();
    updateSettings({ twelveDataKey: key });
    setKeyStatus({ state: 'idle', message: key ? 'Key disimpan pada peranti ini sahaja (tidak dieksport).' : 'Key dipadam.' });
  };

  const testKey = async () => {
    const key = keyDraft.trim();
    if (!key) {
      setKeyStatus({ state: 'bad', message: 'Masukkan API key dahulu.' });
      return;
    }
    updateSettings({ twelveDataKey: key });
    setKeyStatus({ state: 'testing', message: 'Menguji key dengan Twelve Data…' });
    const res = await testTwelveKey(key);
    setKeyStatus({ state: res.ok ? 'ok' : 'bad', message: res.message });
    if (res.ok) refresh();
  };

  const removeKey = () => {
    setKeyDraft('');
    updateSettings({ twelveDataKey: '' });
    setKeyStatus({ state: 'idle', message: 'Key dipadam dari peranti ini.' });
  };

  const exportBackup = async () => {
    const journal = await listJournal();
    const backup = buildBackup(settings, journal);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tanya-sarah-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setMessage('Backup dieksport tanpa Twelve Data key. Kongsi fail ini dengan kawan anda dengan selamat.');
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="muted">Tetapan disimpan dalam IndexedDB + localStorage peranti ini sahaja.</p>
        </div>
        <button className="btn btn-ghost" type="button" onClick={() => { refresh(); setMessage('Data disegarkan.'); }}>
          Segarkan data
        </button>
      </div>

      <div className="grid grid-2">
        <Card
          title="Twelve Data API Key (BYOK)"
          subtitle="Wajib untuk spot XAU/USD, candle, isyarat dan backtest — key anda sendiri, disimpan pada peranti ini sahaja."
          actions={
            <Pill tone={settings.twelveDataKey ? 'good' : 'neutral'}>
              {settings.twelveDataKey ? `Disimpan: ${maskKey(settings.twelveDataKey)}` : 'Tiada key'}
            </Pill>
          }
        >
          <Field label="Twelve Data API Key" hint="Dapatkan key percuma di twelvedata.com (8 kredit/min, 800 kredit/hari). Key dimask dan TIDAK dimasukkan dalam export/backup JSON Settings atau Journal.">
            <div className="row gap">
              <input
                type={showKey ? 'text' : 'password'}
                value={keyDraft}
                autoComplete="off"
                spellCheck={false}
                placeholder="cth. 8f3c…"
                onChange={(e) => setKeyDraft(e.target.value)}
              />
              <button className="btn btn-ghost btn-small" type="button" onClick={() => setShowKey((v) => !v)}>
                {showKey ? 'Sembunyi' : 'Tunjuk'}
              </button>
            </div>
          </Field>
          <div className="row gap wrap">
            <button className="btn" type="button" onClick={() => void testKey()} disabled={keyStatus.state === 'testing'}>
              {keyStatus.state === 'testing' ? 'Menguji…' : 'Test Key'}
            </button>
            <button className="btn btn-ghost" type="button" onClick={saveKey}>
              Simpan key
            </button>
            <button className="btn btn-ghost" type="button" onClick={removeKey} disabled={!settings.twelveDataKey && !keyDraft}>
              Padam key
            </button>
          </div>
          {keyStatus.state !== 'idle' && (
            <div className={`alert ${keyStatus.state === 'ok' ? 'alert-good' : keyStatus.state === 'bad' ? 'alert-bad' : 'alert-warn'}`}>
              {keyStatus.message}
            </div>
          )}
          {keyStatus.state === 'idle' && <p className="muted small">{keyStatus.message}</p>}
          <TwelveCredit />
          <ul className="reasons small">
            <li>Spot XAU/USD: Twelve Data /quote (BYOK). Bid/Ask dipaparkan jika tersedia bersama “Spot spread (Twelve Data)”; jika tiada, hanya Last.</li>
            <li>OHLC: Twelve Data XAU/USD dengan cache IndexedDB: M5 = 5 min, M15 = 15 min, H1 = 1 jam, H4 = 4 jam. Hanya timeframe yang dipaparkan / diperlukan mod aktif diambil. Label cache/basi + masa kemas kini dipaparkan.</li>
            <li>Kuota: cache spot 60 s, jadi 800 panggilan/hari dilindungi.</li>
            <li>Backtest: Twelve Data XAU/USD (halaman 5000 candle = 1 kredit, cache IndexedDB 12 jam) → fallback Kraken PAXG/USD dilaraskan. Anggaran kredit & baki kredit dipaparkan di halaman Backtest.</li>
            <li>Tanpa key: prompt jelas dipaparkan. Fallback Kraken PAXG/USD (dilaraskan) sementara untuk chart/backtest sahaja.</li>
            <li>Netlify hanya hos static PWA + fungsi fallback tanpa kunci (Kraken, kalendar berita, S&amp;P 500). Tiada secret/server key. Key tidak pernah dihantar ke Netlify.</li>
          </ul>
        </Card>

        <Card title="Data & sumber" subtitle="Spot, candle, isyarat & backtest: Twelve Data BYOK. Fungsi Netlify tanpa kunci hanya untuk fallback & kalendar.">
          <ul className="checklist">
            <li className={settings.twelveDataKey ? 'ok' : 'bad'}>
              <span>{settings.twelveDataKey ? '✓' : '!'}</span> Twelve Data: {settings.twelveDataKey ? 'aktif (BYOK)' : 'tiada key — masukkan key untuk data XAU/USD'}
            </li>
            <li className={candles.M15 ? 'ok' : 'bad'}>
              <span>{candles.M15 ? '✓' : '!'}</span> OHLC M15: {sourceLabel(candles.M15)}
            </li>
            <li className={newsSource.indexOf('demo') === -1 ? 'ok' : 'bad'}>
              <span>{newsSource.indexOf('demo') === -1 ? '✓' : '!'}</span> Kalendar: {newsSource}
            </li>
          </ul>
          <p className="muted small">
            Fallback tanpa kunci: <b>netlify/functions/api.ts</b> — tiada secret, tiada API key. Laluan: /api/quote (Kraken → CoinGecko),
            /api/candles + /api/history (Kraken PAXG dilaraskan), /api/news (Nasdaq calendar + RSS bank pusat, fallback Forex Factory),
            /api/benchmark (^GSPC untuk perbandingan S&amp;P 500).
          </p>
          <div className="row gap wrap">
            <button className="btn btn-ghost" type="button" onClick={() => void exportBackup()}>
              Export backup JSON (tanpa key)
            </button>
          </div>
          <div className="alert alert-warn">
            Reset tetapan akan memadam tetapan (termasuk key Twelve Data) dan bunyi custom pada peranti ini. Rekod journal dan trade kekal.
          </div>
          <button
            className="btn btn-danger"
            type="button"
            onClick={() => {
              updateSettings({ ...DEFAULT_SETTINGS });
              setMessage('Tetapan dikembalikan kepada default.');
            }}
          >
            Reset tetapan
          </button>
          {message && <div className="alert alert-good">{message}</div>}
        </Card>

        <Card title="Akaun & risiko">
          <div className="form-grid">
            <Field label="Modal / ekuiti (USD)">
              <NumberInput value={settings.accountEquity} onChange={(v) => updateSettings({ accountEquity: v })} step={100} min={0} />
            </Field>
            <Field label="Lot manual" hint="Lot tetap untuk isyarat live & backtest (min 0.01). Tiada auto-lot ikut % risiko.">
              <NumberInput value={settings.manualLot} onChange={(v) => updateSettings({ manualLot: v })} step={0.01} min={0.01} />
            </Field>
            <Field label="SL (pip)" hint="Default 100 pip">
              <select value={[20, 30, 100].includes(settings.slPips) ? settings.slPips : 100} onChange={(e) => updateSettings({ slPips: Number(e.target.value) })}>
                <option value={20}>20 pip</option>
                <option value={30}>30 pip</option>
                <option value={100}>100 pip (default)</option>
              </select>
            </Field>
            <Field label="TP (R)" hint="TP = SL × R. Satu TP sahaja, tutup penuh.">
              <NumberInput value={settings.tp1R} onChange={(v) => updateSettings({ tp1R: v })} step={0.1} min={0.1} />
            </Field>
            <Field label="Risiko per trade (%)" hint="Untuk kalkulator lot sahaja — isyarat guna lot manual">
              <NumberInput value={settings.riskPct} onChange={(v) => updateSettings({ riskPct: v })} step={0.1} min={0} max={5} />
            </Field>
            <Field label="Max total open risk (%)">
              <NumberInput value={settings.maxOpenRiskPct} onChange={(v) => updateSettings({ maxOpenRiskPct: v })} step={0.5} min={0} />
            </Field>
            <Field label="Nilai pip per 1.00 lot (USD)">
              <NumberInput value={settings.pipValuePerLot} onChange={(v) => updateSettings({ pipValuePerLot: v })} step={1} min={1} />
            </Field>
            <Field label="Broker">
              <input value={settings.broker} onChange={(e) => updateSettings({ broker: e.target.value })} />
            </Field>
          </div>
        </Card>

        <Card title="Enjin isyarat">
          <div className="form-grid">
            <Field label="Mod default">
              <select value={settings.mode} onChange={(e) => updateSettings({ mode: e.target.value as 'intraday' | 'scalping' })}>
                <option value="intraday">Intraday (M15)</option>
                <option value="scalping">Scalping (M5)</option>
              </select>
            </Field>
            <Field label="Preset SNR (tetap)" hint="Normal — pivot 20 bar, buffer 0.50 × ATR. Selaras dengan backtest.">
              <input value="Normal — pivot 20 / 0.50 ATR" readOnly />
            </Field>
            <Field label="Broker Spread (JustMarkets, pip)" hint="Manual, default 1.8 pip. Ini yang disemak untuk badge “spread tinggi”, bukan spot spread.">
              <NumberInput value={settings.brokerSpreadPips} onChange={(v) => updateSettings({ brokerSpreadPips: v })} step={0.1} min={0} />
            </Field>
            <Field label="Had broker spread (pip)" hint="Maksimum 3.5 pip. Broker spread melebihi nilai ini = “spread tinggi” / isyarat tidak sah.">
              <NumberInput value={settings.spreadLimitPips} onChange={(v) => updateSettings({ spreadLimitPips: Math.min(3.5, v) })} step={0.1} min={0} max={3.5} />
            </Field>
            <Field label="Data basi selepas (saat)">
              <NumberInput value={settings.staleSeconds} onChange={(v) => updateSettings({ staleSeconds: v })} step={10} min={30} />
            </Field>
          </div>
          <Toggle
            checked={settings.h4MeanReversion}
            onChange={(v) => updateSettings({ h4MeanReversion: v })}
            label="Mean reversion bila H4 sideways"
            hint="Default padam: H4 sideways = tiada trade"
          />
          <Toggle
            checked={settings.newsFilterEnabled}
            onChange={(v) => updateSettings({ newsFilterEnabled: v })}
            label="Penapis berita"
            hint={`Manual override: matikan untuk abaikan blackout. Sumber kalendar: ${newsSource}`}
          />
        </Card>

        <Card title="Trailing & exit alert SOP" subtitle="Parameter untuk halaman Active Trade (default dalam kurungan).">
          <div className="form-grid">
            <Field label="R untuk Stage 1 (1.0R)" hint="Julat 0.8–1.5R">
              <NumberInput value={settings.trailR1} onChange={(v) => updateSettings({ trailR1: v })} step={0.1} min={0.8} max={1.5} />
            </Field>
            <Field label="R untuk Stage 2 (1.2R)" hint="Julat 1.0–1.5R">
              <NumberInput value={settings.trailR2} onChange={(v) => updateSettings({ trailR2: v })} step={0.1} min={1.0} max={1.5} />
            </Field>
            <Field label="R untuk Stage 3 (1.5R)" hint="Julat 1.2–2.0R">
              <NumberInput value={settings.trailR3} onChange={(v) => updateSettings({ trailR3: v })} step={0.1} min={1.2} max={2.0} />
            </Field>
            <Field label="Protected BE buffer (6 pip)" hint="3–10 pip; atau 0.05×ATR H1, mana lebih besar">
              <NumberInput value={settings.protectedBePips} onChange={(v) => updateSettings({ protectedBePips: v })} step={1} min={3} max={10} />
            </Field>
            <Field label="Structure trail buffer (0.25×ATR M15)" hint="0.1–0.5×ATR">
              <NumberInput value={settings.structureTrailAtr} onChange={(v) => updateSettings({ structureTrailAtr: v })} step={0.05} min={0.1} max={0.5} />
            </Field>
            <Field label="Partial exit % (50%)" hint="25–75%">
              <NumberInput value={settings.partialExitPct} onChange={(v) => updateSettings({ partialExitPct: v })} step={5} min={25} max={75} />
            </Field>
            <Field label="TF swing (M15)">
              <select value={settings.swingTf} onChange={(e) => updateSettings({ swingTf: e.target.value as Timeframe })}>
                <option value="M5">M5</option>
                <option value="M15">M15</option>
                <option value="H1">H1</option>
              </select>
            </Field>
            <Field label="Spread tinggi berapa minit (2)" hint="Stage 4 invalidation">
              <NumberInput value={settings.spreadWideMinutes} onChange={(v) => updateSettings({ spreadWideMinutes: v })} step={1} min={1} max={30} />
            </Field>
          </div>
          <p className="muted small">
            Stage 1 &amp; 4 guna bunyi kuat; Stage 2 &amp; 3 bunyi lembut. Sleeping window 23:00–08:00 MYT: alert Stage 2/3 ditahan;
            Stage 1 &amp; 4 tetap dihantar dengan label “SLEEP HOURS”. Invalidation TF: M5 (zon breakout) + M15 (MA50 BBMA).
          </p>
        </Card>

        <Card title="Performance & expectancy" subtitle="Sasaran tahunan rolling 12 bulan, bukan kehendak setiap bulan.">
          <div className="form-grid">
            <Field label="Sasaran tahunan (%)" hint="Default 40% (rolling 12 bulan)">
              <NumberInput value={settings.targetAnnualPct} onChange={(v) => updateSettings({ targetAnnualPct: v })} step={5} min={0} max={200} />
            </Field>
            <Field label="Drawdown guard (%)" hint="Amaran bila drawdown > had; cadang risiko 0.5% atau review">
              <NumberInput value={settings.drawdownGuardPct} onChange={(v) => updateSettings({ drawdownGuardPct: v })} step={1} min={5} max={50} />
            </Field>
            <Field label="Andaian S&P 500 tahunan (%)" hint="Fallback jika ^GSPC live gagal">
              <NumberInput value={settings.benchmarkAnnualPct} onChange={(v) => updateSettings({ benchmarkAnnualPct: v })} step={1} min={0} max={50} />
            </Field>
          </div>
          <p className="muted small">
            Dipaparkan di Dashboard: expectancy R, win rate, profit factor, purata R, max drawdown, rolling 12 bulan vs sasaran, julat
            bulanan rujukan, perbandingan S&amp;P 500, kiraan hari tanpa persediaan, amaran over-trading &amp; sasaran terlalu cepat, dan
            review tahunan.
          </p>
        </Card>

        <Card title="Alert & bunyi notifikasi" subtitle="Browser / PWA sahaja">
          <Toggle
            checked={settings.alertsEnabled}
            onChange={(v) => updateSettings({ alertsEnabled: v })}
            label="Alert isyarat sah & Stage SOP"
            hint="Isyarat: hanya dalam sesi 08:00–23:00 MYT. Stage 1 & 4: juga dalam sleeping window (label SLEEP HOURS)."
          />
          <Toggle
            checked={settings.soundEnabled}
            onChange={(v) => updateSettings({ soundEnabled: v })}
            label="Mainkan bunyi"
            hint={`Bunyi semasa: ${settings.soundName}`}
          />
          <div className="row gap wrap">
            <Pill tone={permission === 'granted' ? 'good' : 'warn'}>Notifikasi: {permission}</Pill>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => void askPermission()}>
              Benarkan notifikasi
            </button>
          </div>
          <Field label="Upload bunyi custom (mp3 / wav, maks 2 MB)" hint={soundInfo || 'Belum ada fail — bunyi notifikasi Tanya Sarah digunakan.'}>
            <input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a" onChange={(e) => void onUpload(e.target.files?.[0])} />
          </Field>
          <div className="row gap wrap">
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={() => (soundPreview ? previewSound(soundPreview, 1) : void playAlertSound(1))}
            >
              Uji bunyi (kuat)
            </button>
            <button
              className="btn btn-ghost btn-small"
              type="button"
              onClick={() => (soundPreview ? previewSound(soundPreview, 0.45) : void playAlertSound(0.45))}
            >
              Uji bunyi (lembut)
            </button>
            <button className="btn btn-ghost btn-small" type="button" onClick={() => void onRemoveSound()} disabled={!soundInfo}>
              Padam bunyi custom
            </button>
          </div>
          <p className="muted small">
            Fail audio disimpan sebagai Blob dalam IndexedDB. Object URL dijana semasa alert dan dimainkan melalui Audio API. Browser
            tidak menyokong fail bunyi terus dalam Notification API, jadi notifikasi dipaparkan senyap sambil bunyi dimainkan. Tanpa
            bunyi custom, bunyi notifikasi Tanya Sarah (fail mp3 terbina dalam app) digunakan. Beep dua tona hanya sebagai fallback jika
            fail itu gagal dimainkan.
          </p>
        </Card>
      </div>
    </div>
  );
}
