# Tanya Sarah — Panduan Pengguna

PWA analisis XAU/USD (emas) berbilang timeframe (MTF). App ini membantu anda membaca pasaran, mencadangkan isyarat untuk dimasukkan secara manual di MT4/MT5, dan merekod prestasi dagangan.

> Amaran: Tanya Sarah ialah alat bantu analisis dan backtest. Ia bukan nasihat pelaburan. Dagangan emas/CFD berisiko tinggi.

---

## 1. Apa yang Tanya Sarah buat

| Bahagian | Fungsi |
|---|---|
| **Dashboard** | Harga spot XAU/USD, status sesi, isyarat aktif, kad Active Trade, ringkasan prestasi (expectancy, win rate, drawdown, benchmark S&P 500). |
| **Chart** | Carta candle H4/H1/M15/M5 dengan EMA, Bollinger, SNR dan trendline. |
| **Signals** | Dua kotak isyarat serentak: **Intraday (M15)** dan **Scalping (M5)**. Setiap kotak ada isyarat sah dan butang **I Entered** untuk rekod trade. |
| **Active Trade** | Trailing & Exit Alert SOP Stage 0–4 untuk trade yang sedang berjalan (harga manual MT4/MT5). |
| **SOP** | Satu halaman menerangkan SOP penuh untuk Intraday dan Scalping: aliran H4→H1→M15/M5, peraturan bias/setup/trigger, tapisan wajib, eksekusi dan Stage 1–4. |
| **Risk Calculator** | Kalkulator rujukan lot berdasarkan ekuiti, % risiko, SL dan nilai pip (JustMarkets). |
| **Backtest** | Ujian strategi dalam browser dengan julat tarikh mula/akhir pilihan anda: lot, SL dan TP manual, satu TP, trailing ON/OFF, dan laporan analisis di bahagian bawah. |
| **News** | Kalendar ekonomi (Nasdaq + RSS bank pusat). Berita impak tinggi menyekat isyarat. |
| **Journal** | Rekod setiap trade manual, keputusan SOP dan ringkasan trade ditutup. |
| **Settings** | Akaun, lot manual, SL/TP, broker spread, Twelve Data API key (BYOK), bunyi alert, backup. |

---

## 2. Peraturan isyarat

- **H4** tentukan bias: bullish, bearish atau sideways. Sideways = tiada isyarat.
- **H1** tentukan setup: engulfing, SNR breakout, trendline breakout, pullback atau mean reversion.
- **M15 / M5** tentukan trigger: CSAK/CSD, re-entry, MA retest, momentum, engulfing atau breakout.
  - Mod **Intraday**: H4 → H1 → M15 — dipaparkan dalam kotak Isyarat Intraday.
  - Mod **Scalping**: H4 → H1 → M5 — dipaparkan dalam kotak Isyarat Scalping.
  - Kedua-dua mod berjalan serentak, jadi kedua-dua kotak dikemas kini pada masa yang sama.
- **SNR** guna preset Normal (20 bar, 0.50 × ATR).
- **Waktu**: isyarat hanya 08:00–23:00 MYT, Isnin–Jumaat. 23:00–08:00 ialah *sleeping window* — tiada isyarat. Hujung minggu = sesi tutup.
- **Berita**: impak tinggi = blackout ±30 min, impak sederhana = ±15 min.
- **Spread**: yang menyekat isyarat ialah **Broker Spread (JustMarkets)** manual (default 1.8 pip) berbanding had 3.5 pip. Spot spread dari Twelve Data hanya maklumat.

---

## 3. Kad isyarat (untuk salin ke MT4/MT5)

Setiap isyarat sah memaparkan:

- Pair: XAU/USD
- Arah: BUY / SELL
- Entry (harga)
- SL (harga + pip; default 100 pip, pilihan 20/30/100)
- TP (harga + pip; TP = 2R, satu TP, tutup penuh)
- Lot manual (default 0.01)
- Mod + TF trigger
- Alasan ringkas (bias H4, setup H1, trigger M15/M5)

Tiada trailing, partial exit atau breakeven automatik pada isyarat. Semua itu dibuat manual di MT4/MT5, dengan bantuan alert di halaman Active Trade.

---

## 4. Trailing & Exit Alert SOP

PWA ini ialah pembantu alert: ia mencadang, anda pilih, tiada penutupan automatik.

| Stage | Bila | Pilihan |
|---|---|---|
| 0 | Anda masuk trade | Rekod entry, SL, TP, lot |
| 1 | Harga +1.0R | A biar SL · B partial 50% · C SL ke Protected BE · D tutup penuh |
| 2 | Harga +1.2R | A Protected BE · B kekal · C BE + 10 pip |
| 3 | Harga +1.5R + swing baharu | A SL ikut struktur · B kekal · C rapat · D longgar |
| 4 | Setup tidak sah | A keluar awal · B kekal · C kecilkan 50% |
| 5 | Trade sudah buka 24 jam dari masa entry dan TP/SL belum kena | A tutup trade (time stop) · B kekalkan trade · C kecilkan 50% |

Dalam sleeping window, alert Stage 2/3 ditahan. Stage 1, 4 dan 5 tetap dihantar dengan label `[SLEEP HOURS]`.

**Time stop 24 jam** dikira dari masa entry, sama seperti backtest: entry 14:00 → alert berbunyi selepas 14:00 keesokan harinya jika TP/SL belum kena. PWA cadang sahaja; anda tutup atau kekalkan trade secara manual di MT4/MT5.

**Bunyi alert:** semua alert menggunakan bunyi notifikasi Tanya Sarah (fail mp3 terbina dalam app, berfungsi offline). Bunyi custom masih boleh dimuat naik di Settings.

---

## 5. Backtest

- Pilih **Tarikh mula** dan **Tarikh akhir** (contohnya setahun atau dua tahun; minimum 31 hari; tarikh akhir tidak selepas hari ini). Data 45 hari sebelum tarikh mula diambil untuk pemanasan indikator. Isyarat pada close candle, entry pada open candle seterusnya — tiada lookahead.
- **Lot manual** tetap (langkah 0.01). **SL manual** (cuba 20/30/100 pip). **Satu TP** = SL × R, tutup penuh.
- **Trailing ON/OFF**: ON memindahkan SL ke Protected BE selepas +1R, kemudian trail 1R di belakang harga terbaik.
- Kos: spread 3.5 pip + slippage 0.3 pip (boleh ubah).
- Metrik: pulangan, max drawdown, win rate, profit factor, expectancy, Sharpe, untung bersih USD, trade list, equity curve, walk-forward, CSV.
- **Laporan analisis** di bahagian bawah selepas backtest: verdict, purata menang/kalah R, payoff, rentetan menang/kalah, anggaran kos, penemuan dan cadangan, jadual **Long (BUY) vs Short (SELL)** (bilangan trade, menang, kalah, untung kasar, rugi kasar, PnL bersih), prestasi setiap bulan (julat ≤ 1.5 tahun) atau tahun (MYT), serta taburan cara keluar dengan maksud dan PnL.
- **Cara keluar**: TP (harga capai take profit, untung penuh) · SL (harga capai stop loss asal, rugi) · Trail SL (kena trailing stop bila Trailing ON) · Time stop (trade buka 24 jam dan TP/SL belum kena, ditutup pada harga close) · Hujung data (backtest tamat ketika trade masih terbuka).

---

## 6. Twelve Data (BYOK — bawa key sendiri)

Tanya Sarah tidak menyimpan API key di pelayan. Setiap pengguna guna key Twelve Data sendiri.

1. Daftar percuma di [twelvedata.com](https://twelvedata.com) dan salin API key.
2. Buka **Settings → Twelve Data API Key (BYOK)**.
3. Tampal key → **Test Key** → **Simpan key**.
4. Baki kredit dipaparkan di Settings, Dashboard dan Backtest.

Nota:
- Key disimpan hanya dalam browser peranti itu, dimask (`••••••••abcd`) dan tidak dimasukkan ke backup/export.
- Pelan percuma: 8 kredit/min, 800 kredit/hari. Backtest 2 tahun ≈ 11 kredit (M15) atau ≈ 32 kredit (M5), sekali setiap 12 jam; ulangan guna cache = 0 kredit.
- Tanpa key: app memaparkan prompt untuk masukkan key. Fallback Kraken PAXG (dilaraskan ke spot) hanya untuk carta/backtest sementara.

---

## 7. Deploy dan kongsi

- Hos: Netlify (static PWA + satu fungsi fallback tanpa kunci). Tiada secret perlu ditetapkan di Netlify.
- Kongsi URL Netlify sahaja. Tetapan, journal, trade dan bunyi setiap pengguna kekal dalam browser masing-masing.
- Backup: **Settings → Export backup JSON** (tanpa key).

---

## 8. Pemasangan PWA

1. Buka URL app di Chrome/Edge (desktop atau Android).
2. Pilih **Install app** dari menu pelayar.
3. App boleh dibuka offline selepas lawatan pertama (aset dicache oleh service worker).

---

## 9. Belum disahkan

Perkara berikut belum diuji hujung-ke-hujung:

- Twelve Data dengan key sah (spot, OHLC, backtest data sebenar).
- Backtest 2 tahun dengan data sebenar (Twelve Data / Kraken).
- Bunyi alert dan popup notifikasi sebenar.
- PWA offline dan pemasangan di peranti.
- Deploy sebenar ke Netlify.

Untuk butiran teknikal (seni bina, kontrak API, formula), lihat [README.md](README.md).
