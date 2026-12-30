import { Card, Pill } from '../components/ui';

const STAGES = [
  {
    stage: 'Stage 1',
    when: '+1.0R (default)',
    choices: 'A biar SL · B partial exit 50%, baki trail · C SL ke Protected BE · D tutup penuh',
    sound: 'Kuat'
  },
  {
    stage: 'Stage 2',
    when: '+1.2R',
    choices: 'A Protected BE (entry + max(6 pip, 0.05×ATR H1)) · B kekal · C BE + 10 pip',
    sound: 'Lembut'
  },
  {
    stage: 'Stage 3',
    when: '+1.5R dan swing baharu (M15)',
    choices: 'A SL = swing ∓ 0.25×ATR M15 · B kekal · C rapat 0.1×ATR · D longgar 0.5×ATR',
    sound: 'Lembut'
  },
  {
    stage: 'Stage 4',
    when: 'Setup tidak sah (M5/M15/H1 atau spread > had > 2 min)',
    choices: 'A keluar awal · B kekal SL asal · C kecilkan posisi 50%',
    sound: 'Kuat'
  },
  {
    stage: 'Stage 5',
    when: '24 jam selepas entry dan TP/SL belum kena (dikira dari masa entry)',
    choices: 'A tutup trade (time stop) · B kekalkan trade · C kecilkan posisi 50%',
    sound: 'Kuat'
  }
];

export function SopPage() {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>SOP Tanya Sarah</h1>
          <p className="muted">
            Prosedur operasi standard untuk isyarat live dan pengurusan trade. App mencadang; anda eksekusi secara manual di MT4/MT5.
          </p>
        </div>
        <div className="pill-row">
          <Pill tone="gold">Intraday · H4 → H1 → M15</Pill>
          <Pill tone="gold">Scalping · H4 → H1 → M5</Pill>
        </div>
      </div>

      <Card title="1. Aliran kerja (dua-dua mod)" subtitle="Bias H4 → setup H1 → trigger M15/M5 → eksekusi manual → pengurusan Active Trade">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Langkah</th>
                <th>Peranan</th>
                <th>Intraday</th>
                <th>Scalping</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>1. Bias</td>
                <td>Tentukan arah pasaran.</td>
                <td>H4</td>
                <td>H4</td>
              </tr>
              <tr>
                <td>2. Setup</td>
                <td>Cari corak selari dengan bias.</td>
                <td>H1</td>
                <td>H1</td>
              </tr>
              <tr>
                <td>3. Trigger</td>
                <td>Masa masuk trade.</td>
                <td>M15 (BBMA Oma Ally)</td>
                <td>M5 (engulfing / breakout)</td>
              </tr>
              <tr>
                <td>4. Eksekusi</td>
                <td>Salin Pair, Arah, Entry, SL, TP, Lot ke MT4/MT5.</td>
                <td>Manual</td>
                <td>Manual</td>
              </tr>
              <tr>
                <td>5. Pengurusan</td>
                <td>Alert Stage 1–5 di halaman Active Trade.</td>
                <td>SOP Stage 1–5</td>
                <td>SOP Stage 1–5</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted small">
          <b>Intraday</b> sesuai untuk trade yang dipegang beberapa jam hingga sehari. <b>Scalping</b> guna trigger M5 untuk
          kemasukan lebih pantas; bias dan setup tetap dari H4 dan H1. Time stop 24 jam (Stage 5) dikira dari masa entry, sama seperti backtest: alert berbunyi bila trade sudah buka 24 jam dan TP/SL belum kena.
        </p>
      </Card>

      <div className="grid grid-2">
        <Card title="2. Peraturan bias H4" subtitle="Arah besar pasaran">
          <ul className="report-list">
            <li>
              <Pill tone="good">Bullish</Pill> Close &gt; EMA200 dan EMA20 &gt; EMA50.
            </li>
            <li>
              <Pill tone="bad">Bearish</Pill> Close &lt; EMA200 dan EMA20 &lt; EMA50.
            </li>
            <li>
              <Pill tone="neutral">Sideways</Pill> ADX &lt; 20, lebar Bollinger &lt; 0.20%, ATR% &lt; 0.03%, atau susunan EMA bercampur.
            </li>
          </ul>
          <p className="muted small">Bila H4 sideways, tiada isyarat (default). Pilihan mean reversion H1 boleh dihidupkan di Backtest.</p>
        </Card>

        <Card title="3. Peraturan setup H1" subtitle="Mesti selari dengan bias H4">
          <ul className="report-list">
            <li>Engulfing: body &gt; 40% julat candle.</li>
            <li>SNR breakout: pivot + buffer ATR, zon SNR. Preset live: Normal (20 bar, 0.50×ATR).</li>
            <li>Trendline breakout: 2 pivot disahkan + buffer ATR.</li>
            <li>Pullback EMA20 atau zon Fibonacci 38.2–61.8% dengan rejection.</li>
            <li>Mean reversion H1 (pilihan, bila H4 sideways).</li>
          </ul>
        </Card>

        <Card title="4. Peraturan trigger" subtitle="Masa masuk trade">
          <p className="muted small">
            <b>M15 — BBMA Oma Ally (Intraday):</b> Bollinger(20,2) + MA5/MA10/MA50. Corak: CSAK/CSD, re-entry, MA retest, momentum body kuat.
          </p>
          <p className="muted small">
            <b>M5 — Scalping:</b> engulfing atau SNR/trendline breakout dengan body ratio &gt; 35% (tapis wick palsu) + buffer ATR.
          </p>
          <p className="muted small">Tiada lookahead: pivot disahkan selepas lookback; H4 dan H1 mesti sudah tutup sebelum candle trigger tutup.</p>
        </Card>

        <Card title="5. Tapisan wajib" subtitle="Isyarat ditolak bila mana-mana gagal">
          <ul className="report-list">
            <li>
              <Pill tone="warn">Sesi</Pill> Hanya 08:00–23:00 MYT, Isnin–Jumaat. Sleeping window 23:00–08:00 = tiada isyarat. Hujung minggu = sesi tutup.
            </li>
            <li>
              <Pill tone="warn">Berita</Pill> Impak tinggi: blackout ±30 min. Impak sederhana: ±15 min.
            </li>
            <li>
              <Pill tone="warn">Spread</Pill> Broker Spread (JustMarkets) manual (default 1.8 pip) mesti ≤ had 3.5 pip. Spot spread hanya maklumat.
            </li>
            <li>
              <Pill tone="warn">Data</Pill> Data basi, flatline atau tidak sah = isyarat ditolak.
            </li>
          </ul>
        </Card>
      </div>

      <Card title="6. Peraturan eksekusi dan kewangan" subtitle="Sama untuk Intraday dan Scalping">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Perkara</th>
                <th>Peraturan</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Lot</td>
                <td>Lot manual tetap (Settings, default 0.01, langkah 0.01). Tiada auto-lot ikut % risiko.</td>
              </tr>
              <tr>
                <td>SL</td>
                <td>Default 100 pip; pilihan 20 / 30 / 100 pip (Settings).</td>
              </tr>
              <tr>
                <td>TP</td>
                <td>Satu TP sahaja: TP = SL × 2R (default). Tutup penuh. Tiada TP2 dan tiada partial automatik.</td>
              </tr>
              <tr>
                <td>Trailing</td>
                <td>Isyarat live: tiada trailing dan tiada breakeven automatik. Semua ubah SL dibuat manual di MT4/MT5 dengan panduan Active Trade.</td>
              </tr>
              <tr>
                <td>Arah entry</td>
                <td>BUY pada Ask (atau Last jika Ask tiada); SELL pada Bid (atau Last jika Bid tiada).</td>
              </tr>
              <tr>
                <td>Kadar risiko</td>
                <td>Risiko setiap trade = Lot × SL pip × nilai pip per lot. Pastikan jumlah risiko terbuka terkawal.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="7. Pengurusan trade — Trailing & Exit Alert SOP"
        subtitle="Alert sahaja. Tiada penutupan automatik. Pilihan dibuat di halaman Active Trade. Dalam sleeping window, Stage 2/3 ditahan; Stage 1, 4 dan 5 dihantar dengan label [SLEEP HOURS]."
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Stage</th>
                <th>Bila</th>
                <th>Pilihan</th>
                <th>Bunyi</th>
              </tr>
            </thead>
            <tbody>
              {STAGES.map((s) => (
                <tr key={s.stage}>
                  <td>{s.stage}</td>
                  <td>{s.when}</td>
                  <td>{s.choices}</td>
                  <td>{s.sound}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          SL hanya boleh bergerak ke arah lebih selamat (BUY lebih tinggi, SELL lebih rendah). Stage 3 berulang untuk setiap swing
          baharu; amaran “noisy” jika kurang 5 minit antara swing. Stage 4 mengikut jenis setup: breakout M5 close kembali dalam zon,
          BBMA M15 close lawan MA50, atau H1 close lawan EMA50 H1. Stage 5 (time stop) mengira 24 jam dari masa entry; dalam backtest trade ditutup pada harga close, dalam live anda pilih untuk tutup, kekalkan atau kecilkan 50%.
        </p>
      </Card>

      <Card title="8. Backtest dan semakan prestasi" subtitle="Uji dahulu sebelum dagangan sebenar">
        <ul className="report-list">
          <li>Pilih julat tarikh mula dan tarikh akhir (contohnya setahun atau dua tahun). Data diambil sebelum tarikh mula untuk pemanasan indikator.</li>
          <li>Isyarat pada close candle; entry pada open candle seterusnya (+slippage). Tiada lookahead.</li>
          <li>Default: spread 3.5 pip, slippage 0.3 pip. Kos dikenakan pada setiap trade.</li>
          <li>Trailing OFF = sama dengan isyarat live (SL tetap, satu TP, tutup penuh). Trailing ON = SL pindah ke Protected BE pada +1R, kemudian trail 1R di belakang harga terbaik.</li>
          <li>Baca Laporan analisis di bahagian bawah keputusan: ringkasan, taburan exit, prestasi setiap tempoh, dan cadangan.</li>
          <li>Matlamat disiplin: setiap trade direkod dalam Journal; semak expectancy, win rate, profit factor dan max drawdown.</li>
        </ul>
      </Card>
    </div>
  );
}
