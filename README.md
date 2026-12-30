# Tanya Sarah — PWA Trading XAU/USD (Multi-Timeframe)

PWA installable, offline-first, dark mode untuk analisis teknikal XAU/USD: bias H4 → struktur H1 → trigger M15 (Intraday) atau M5 (Scalping), pengurusan risiko JustMarkets, Trailing & Exit Alert SOP (manual MT4/MT5), penapis berita, performance/expectancy tracking, backtest dalam browser, journal dan alert dengan bunyi custom.

> Amaran: projek ini alat bantu analisis dan backtest. Ia bukan nasihat pelaburan. Dagangan emas/CFD berisiko tinggi.

---

## 1. Seni bina sistem dan struktur folder

```
┌──────────────────────────── Browser / PWA ────────────────────────────┐
│ React 18 + Vite + TypeScript + lightweight-charts                      │
│                                                                        │
│  Pages: Dashboard · Chart · Signals · Active Trade · SOP · Risk ·      │
│         Backtest · News · Journal · Settings                           │
│                                                                        │
│  lib/engine.ts      H4 bias → H1 setup → M15 BBMA / M5 trigger         │
│  lib/indicators.ts  EMA, SMA, ATR, ADX, Bollinger, pivots, engulfing   │
│  lib/risk.ts        Lot = (Equity × Risk%) / (SL pip × nilai pip)      │
│  lib/trailing.ts    Trailing SOP Stage 0–4, pilihan A/B/C/D (pure fn)  │
│  lib/performance.ts Expectancy, rolling 12m, drawdown guard, yearly    │
│  lib/backtest.ts    Signal at close → entry at next open, no lookahead │
  lib/report.ts      Laporan analisis backtest (penemuan, exit, tempoh)   │
│  lib/news.ts        Blackout ±30/±15 min, warning, countdown           │
│  lib/time.ts        Asia/Kuala_Lumpur (UTC+8), trading/sleeping window │
│  lib/twelvedata.ts  Twelve Data BYOK: quote/OHLC, kredit, backtest      │
│  lib/data.ts        Data layer, provenance, IndexedDB OHLC cache       │
│  lib/alerts.ts      Audio API (custom upload / beep, kuat/lembut) +    │
│                     Notification API                                    │
│  lib/store.ts       IndexedDB: kv, journal, trades, audio, history     │
│  state/market.tsx   Polling (spot 60s cache, TF aktif 60s, news 5 min)  │
│  state/trades.tsx   Stage alerts, trade actions, journal logging       │
│                                                                        │
│  Service Worker (Workbox, precache aset) + Web App Manifest            │
└───────────────────────────────┬────────────────────────────────────────┘
                                │ spot/candle terus ke Twelve Data (BYOK, dari browser)
                                │ /api/* (same-origin) — fallback & kalendar sahaja
┌───────────────────────────────▼────────────────────────────────────────┐
│ Netlify Function: netlify/functions/api.ts  (KEYLESS — tiada secret)   │
│  /api/quote      → Kraken PAXG ticker → CoinGecko (fallback tanpa key) │
│  /api/candles    → Kraken PAXG (OHLC, dilaraskan — fallback)           │
│  /api/history    → Kraken PAXG (paging "since") — fallback backtest    │
│  /api/news       → Nasdaq economic calendar (pendekatan projek "manc") │
│                    + RSS bank pusat (Fed/ECB/BoE);                     │
│                    fallback: Forex Factory weekly calendar              │
│  /api/benchmark  → S&P 500 (^GSPC) monthly closes (Yahoo Finance)      │
│  Cache dalam memori + rate limit per IP + CORS                         │
└────────────────────────────────────────────────────────────────────────┘
```

Tiada Cloudflare Worker dan tiada Swissquote. Sumber utama XAU/USD (spot, candle, isyarat, backtest) ialah **Twelve Data BYOK** (Bring Your Own Key): key disimpan hanya dalam IndexedDB/localStorage peranti pengguna, dimask, dan tidak dieksport. Netlify hanya hos static PWA + satu fungsi fallback tanpa kunci; tiada API key atau secret di server, dalam repo, atau dalam Netlify Function.

```
.
├── index.html
├── package.json / tsconfig*.json / vite.config.ts
├── netlify.toml                    # build, publish dist, functions, redirect /api/*
├── netlify/functions/api.ts        # SATU proksi CORS keyless (Netlify Functions v2)
├── public/icons/icon-{192,512}.png
├── scripts/make-icons.mjs          # jana ikon PNG tanpa dependency luar
├── scripts/smoke.ts                # ujian lot/sesi/news/backtest
├── scripts/smoke-signal.ts         # ujian enjin isyarat (valid/invalid)
├── scripts/smoke-extra.ts          # ujian BYOK/Trailing SOP/Performance/Function
├── scripts/smoke-td.ts             # ujian Twelve Data: kredit + paging backtest (mock)
├── scripts/smoke-range.ts          # ujian julat tarikh backtest + laporan analisis
└── src/
    ├── main.tsx · App.tsx · styles.css · nav.ts
    ├── state/       market.tsx · trades.tsx
    ├── components/  ui.tsx · PriceBar.tsx · ChartPanel.tsx · SignalCard.tsx ·
    │                PerformancePanel.tsx · TwelveCredit.tsx
    ├── pages/       Dashboard · ChartPage · SignalsPage · ActiveTradePage ·
    │                SopPage · RiskPage · BacktestPage · NewsPage ·
    │                JournalPage · SettingsPage
    └── lib/         types · indicators · engine · risk · trailing · performance ·
                     backtest · news · time · twelvedata · data · demo · alerts ·
                     store · format
```

`vite.config.ts` mengandungi plugin kecil yang melayan `netlify/functions/api.ts` yang **sama** semasa `npm run dev` dan `npm run preview` (laluan `/api/*`), jadi tingkah laku tempatan sama dengan production Netlify.

---

## 2. Skema data dan kontrak API

### 2.1 Objek `Signal` (`src/lib/types.ts`)

| Medan | Jenis | Keterangan |
|---|---|---|
| `id`, `symbol` | string | `mode-tf-triggerTime`, `XAU/USD` |
| `mode` | `intraday \| scalping` | Intraday: H4→H1→M15, Scalping: H4→H1→M5 |
| `timeframe` | `M15 \| M5` | Trigger timeframe |
| `bias_H4` | `bullish \| bearish \| sideways` | Bias H4 |
| `setup_H1` | string | Corak H1 (engulfing, SNR, trendline, pullback, mean reversion) |
| `trigger_TF` | string | Corak trigger (CSAK/CSD, re-entry, MA retest, momentum, engulfing, breakout) |
| `setup_kind` | `bbma \| breakout \| other` | Digunakan oleh Trailing SOP untuk peraturan invalidation |
| `breakout_level` | number? | Aras resistance/support/trendline yang dipecah (untuk Stage 4) |
| `direction` | `buy \| sell` | Arah entry |
| `entry`, `SL`, `TP1` | number | Harga untuk manual entry. Satu TP sahaja (TP = SL × R, tutup penuh); tiada TP2 |
| `rr_tp1` | number | Default 2 (TP = 2R) |
| `lot` | number | Lot manual tetap dari Settings (dibundarkan ke step 0.01, min 0.01) |
| `risk_amount` | number | `lot × SL_pip × nilai pip per lot` |
| `confidence` | number | 0–100 |
| `reasons[]` | string[] | Sebab bias, setup dan trigger |
| `timestamp` | number | ms epoch |
| `data_source` | string | Sumber candle sebenar (contoh `Twelve Data XAU/USD`, `Kraken PAXG/USD (adjusted to spot)`) |
| `validity` | `VALID \| INVALID` | Keputusan akhir |
| `validity_reasons[]` | `ValidityCode[]` | `NEWS_BLACKOUT`, `SPREAD_TOO_WIDE` (broker spread > had), `STALE_DATA`, `FLATLINE`, … |
| `news_status` | `CLEAR \| WARNING \| BLACKOUT` | Status berita |
| `session_status` | `OPEN \| SESSION_CLOSED \| SLEEPING_WINDOW` | Status sesi |
| `spread_pips` | number | Broker spread JustMarkets (manual, default 1.8 pip) — bukan spot spread |
| `min_lot_warning` | string? | “Modal tidak mencukupi untuk min lot 0.01…” |

Dalam **sleeping window / luar sesi**, enjin tidak memulangkan isyarat langsung (`signal = null`, `suppressed = true`).

### 2.2 Tetapan (`Settings`) — IndexedDB `kv/settings` + localStorage

Akaun: `accountEquity`, `manualLot` (0.01, lot tetap isyarat & backtest), `slPips` (100; pilihan 20/30/100), `tp1R` (2, satu TP), `tp2R` (legasi Active Trade SOP), `pipValuePerLot` (10), `broker`; `riskPct`/`maxOpenRiskPct` untuk kalkulator lot sahaja (tiada auto-lot isyarat).
Enjin: `mode`, `snrPreset` (tetap `normal` untuk live), `h4MeanReversion`, `brokerSpreadPips` (1.8, manual JustMarkets), `spreadLimitPips` (3.5, maksimum), `staleSeconds`.
Berita: `newsFilterEnabled`, `blackoutHighMin` (30), `blackoutMediumMin` (15).
Alert: `alertsEnabled`, `soundEnabled`, `soundName`.
Trailing SOP: `trailR1` (1.0), `trailR2` (1.2), `trailR3` (1.5), `protectedBePips` (6), `structureTrailAtr` (0.25), `partialExitPct` (50), `swingTf` (M15), `spreadWideMinutes` (2).
Performance: `targetAnnualPct` (40), `drawdownGuardPct` (15), `benchmarkAnnualPct` (10, fallback andaian).
BYOK: `twelveDataKey` — disimpan dalam slot berasingan (`localStorage ts-td-key` + IndexedDB `kv/td-key`), **tidak** dimasukkan ke `ts-settings`, dimask dalam UI (`••••••••abcd`), dan dibuang oleh `sanitizeSettingsForExport()` / `buildBackup()`.

IndexedDB `tanya-sarah` (v2): `kv` (tetapan, status), `journal` (keyPath `id`), `trades` (Active Trade, keyPath `id`), `audio` (blob bunyi custom), `history` (cache OHLC Twelve Data: `ohlc:<tf>:<limit>`).

`JournalEntry` menyokong `kind: 'manual' | 'stage' | 'summary'`. `stage` = keputusan Trailing SOP (`tradeId, stage, choice, choiceLabel, price, newSl`), `summary` = ringkasan trade ditutup (`pnl, rMultiple, riskAmount, stagesReached, simOriginalSlPnl, closedAt`) yang menjadi input Performance tracker.

### 2.3 Kontrak API Netlify Function (keyless)

| Route | Query | Respons |
|---|---|---|
| `GET /api/health` | — | `{ ok, service, secrets: "none (keyless fallback proxy)", twelveData: "BYOK client-side (spot, candles, signals, backtest)", time }` |
| `GET /api/quote` | — | `{ bid, ask, last, source, timestamp }` — fallback tanpa key sahaja (Kraken PAXG ticker → CoinGecko) |
| `GET /api/candles` | `tf=H4\|H1\|M15\|M5`, `limit≤5000` | `{ candles:[{time,open,high,low,close,volume}], source, adjusted, factor, spot, timestamp }` |
| `GET /api/history` | `interval=1\|5\|15\|30\|60\|240`, `since=<unix s>` | `{ candles[], last, factor, spot, adjusted, source }` (maks 720 candle/call; paging guna `last`) |
| `GET /api/news` | — | `{ events:[{id,title,country,impact,date,forecast,previous,link?}], source }` |
| `GET /api/benchmark` | — | `{ symbol:"^GSPC", source, points:[{date,close}], return12mPct }` |

Ralat: `{ "error": "..." }` dengan status 400/405/429/502. CORS `*` (tiada kredensial/secret). Cache dalam memori per instance: quote 10 s, candles 55 s, history 6 j, news 300 s (5 min), benchmark 1 j. Netlify: `netlify.toml` redirect `/api/*` → `/.netlify/functions/api/:splat` (status 200) dan SPA fallback `/*` → `/index.html`.

### 2.4 Sumber data & formula pelarasan

- **Spot XAU/USD**: Twelve Data `/quote?symbol=XAU/USD` (BYOK), cache 60 s. Jika bid/ask tersedia → papar Bid, Ask dan “Spot spread (Twelve Data)”; jika tiada → papar Last sahaja. Spot spread hanyalah maklumat dan **tidak** digunakan untuk kelulusan isyarat. Tanpa key: prompt jelas “masukkan key di Settings”; fallback Kraken PAXG (tanpa key) ditanda, atau demo offline.
- **OHLC teknikal (H4/H1/M15/M5)**:
  - Dengan Twelve Data key: `time_series` XAU/USD terus dari browser, cache IndexedDB **M5 = 5 min, M15 = 15 min, H1 = 1 jam, H4 = 4 jam**. Hanya timeframe yang diperlukan mod aktif (H4, H1 + trigger M15/M5) di-poll setiap 60 s; timeframe lain diambil bila dipaparkan (Chart/Active Trade). Label `cache` / `basi` + masa kemas kini dipaparkan.
  - Tanpa key / jika Twelve Data gagal: `/api/candles` → Kraken PAXG/USD (memo 45 s), `Harga Dilaraskan = PAXG × (Spot XAU/USD / PAXG semasa)` — fallback sementara untuk chart/backtest.
- **Lilin backtest (≥ 2 tahun)**:
  - Dengan Twelve Data key (`Sumber data`: Auto / Twelve Data / Kraken): `time_series` XAU/USD, paging ke belakang guna `end_date` — **5000 candle = 1 kredit setiap panggilan** (M15 2 tahun + 45 hari ≈ 11 kredit, M5 ≈ 32 kredit). Permintaan dijarakkan ikut had kredit seminit pelan (`/api_usage`; Basic = 8/min → 8 s), cuba semula selepas had seminit, dan cache IndexedDB **12 jam** (`backtest:twelve:v1:<tf>:<days>`) supaya ulangan = 0 kredit. Butang **Batal** menghentikan muat turun.
  - Tanpa key, kredit habis, key tidak sah atau sejarah tidak cukup: fallback automatik ke Kraken PAXG/USD melalui `/api/history`, dilaraskan ke spot (sama seperti di atas).
- **Baki kredit Twelve Data**: `GET https://api.twelvedata.com/api_usage?apikey=…` → `plan_limit` (had kredit seminit), `current_usage` (digunakan seminit), `daily_usage` (digunakan hari ini; pelan Basic sahaja, had 800/hari), `plan_category`. Dipaparkan oleh komponen `TwelveCredit` di **Dashboard**, **Backtest** dan **Settings**: “Baki kredit Twelve Data hari ini: X / 800 (Y digunakan)”, disegarkan setiap 60 s, selepas kredit digunakan, dan dengan butang **Semak baki**.
- **Berita**: kalendar ekonomi Nasdaq (`api.nasdaq.com/api/calendar/economicevents`; importance daripada regex mengikut pendekatan projek opensource `sbOogway/manc`) + RSS bank pusat (Fed, ECB, BoE; impak rendah, tidak mencetuskan blackout). Jika kalendar Nasdaq gagal → fallback kalendar Forex Factory (`ff_calendar_thisweek/nextweek.json`). Cache 5 min. Jika semua gagal → kalendar demo dilabel.
- **S&P 500**: ^GSPC monthly closes (Yahoo Finance) melalui `/api/benchmark`; jika gagal → andaian `benchmarkAnnualPct` dilabel.

---

## 3. Peraturan enjin & modul (ringkasan pelaksanaan)

### 3.1 Enjin isyarat MTF (`src/lib/engine.ts`)
- **H4 bias**: `close > EMA200 && EMA20 > EMA50` = bullish; `close < EMA200 && EMA20 < EMA50` = bearish; sideways jika `ADX < 20` atau `BB width < 0.20%` atau `ATR% < 0.03%` atau susunan EMA bercampur. Sideways → tiada isyarat (default) atau mean reversion H1 (configurable).
- **H1 setup**: engulfing (body > 40% range), SNR breakout (pivot + buffer ATR, zon SNR), trendline breakout (2 pivot disahkan + buffer), pullback EMA20 atau zon Fibonacci 38.2–61.8% dengan rejection. Wajib selari dengan bias H4.
- **M15 BBMA Oma Ally**: BB(20,2) + MA5/MA10/MA50. CSAK/CSD, re-entry, MA retest, momentum body kuat.
- **M5**: engulfing atau SNR/trendline breakout dengan body ratio > 35% (tapis wick palsu) + buffer ATR.
- **Preset SNR (live)**: Normal tetap — 20 bar / 0.50×ATR, zon 0.35–1.15×ATR. Selaras dengan backtest yang disahkan.
- **Tiada lookahead**: pivot pada index `j` disahkan pada `j + lookback`; H4/H1 mesti sudah tutup sebelum candle trigger tutup.
- **Kewangan (live)**: lot **manual tetap** `manualLot` (min 0.01) — tiada auto-lot ikut % risiko. SL default 100 pip (pilihan 20/30/100), TP = 2R (satu TP, tutup penuh). Tiada trailing, tiada partial exit, tiada BE automatik — trade manual di MT4/MT5. Kad isyarat & butang salin memaparkan Pair, Arah, Entry, SL (harga + pip), TP (harga + pip), Lot manual, Mod + TF trigger dan alasan ringkas (H4 bias, H1 setup, M15/M5 trigger).
- **Waktu (MYT)**: trading 08:00–23:00 Isnin–Jumaat; sleeping window 23:00–08:00 → tiada isyarat, tiada alert Stage 2/3; hujung minggu → `SESSION_CLOSED`.
- **Spread**: kelulusan isyarat guna **Broker Spread (JustMarkets)** manual (default 1.8 pip) berbanding had 3.5 pip → `SPREAD_TOO_WIDE` + badge “spread tinggi”. Spot spread tidak pernah menyekat isyarat.

### 3.2 Trailing & Exit Alert SOP (`src/lib/trailing.ts` + `state/trades.tsx` + `ActiveTradePage.tsx`)
PWA ialah “alert assistant”: ia cadang dengan harga tepat + sebab, pengguna pilih butang, tiada penutupan automatik.

| Stage | Trigger | Pilihan | Bunyi |
|---|---|---|---|
| 0 | “I Entered” pada isyarat sah atau rekod manual | Rekod entry, SL, TP1, TP2, lot | — |
| 1 | Harga +1.0R (`trailR1`, 0.8–1.5R) | A biar SL · B partial exit 50%, baki trail · C SL ke Protected BE · D tutup penuh | Kuat |
| 2 | Harga +1.2R (`trailR2`, 1.0–1.5R) | A Protected BE = entry + max(5–8 pip, 0.05×ATR H1) · B kekal · C BE + 10 pip | Lembut |
| 3 | Harga +1.5R (`trailR3`, 1.2–2.0R) **dan** swing baharu (M15 default; M5/M15/H1 configurable) | A SL = swing ∓ 0.25×ATR M15 · B kekal · C rapat 0.1×ATR · D longgar 0.5×ATR | Lembut |
| 4 | Invalidation: M5 close kembali dalam zon breakout (setup breakout) · M15 close lawan MA50 (setup BBMA) · H1 close lawan bias H4 asal (EMA50 H1) · spread > had selama > 2 min | A keluar awal · B kekal SL asal · C kecilkan posisi 50% | Kuat |
| 5 | Time stop 24 jam dari masa entry (`TIME_STOP_MS`), TP/SL belum kena — sama seperti backtest | A tutup trade (time stop) · B kekalkan trade · C kecilkan posisi 50% | Kuat |

- SL hanya dibenarkan bergerak ke arah lebih selamat (BUY lebih tinggi, SELL lebih rendah).
- Stage 3 berulang untuk setiap swing baharu; amaran “noisy” jika < 5 minit antara swing.
- **Sleeping window**: alert Stage 2/3 ditahan; Stage 1, 4 & 5 tetap dihantar dengan label `[SLEEP HOURS]` (luar sesi lain: `[SESSION CLOSED]`). Pilihan masih boleh dibuat di halaman Active Trade.
- **Bunyi lalai**: `public/sounds/notify.mp3` (fail mp3 terbina dalam app, di-precache service worker). `playAlertSound()` guna bunyi custom yang dimuat naik jika ada; jika tiada, bunyi lalai ini; beep dua tona hanya fallback. Stage 5 guna bunyi kuat.
- Kad Active Trade: entry, SL semasa, TP1/TP2, lot, PnL anggaran (termasuk partial), progress bar Stage 1/2/3, kiraan pip & harga ke stage seterusnya, butang pantas Modify SL / Partial close / Close trade, log keputusan stage, sejarah SL & swing.
- Journal: setiap pilihan direkod (`kind: 'stage'`), dan ringkasan trade ditutup (`kind: 'summary'`) menyimpan stage dicapai, pilihan, PnL akhir, R, dan `simOriginalSlPnl` (simulasi SL asal dikekalkan tanpa partial/SL move).

Halaman **SOP** (`src/pages/SopPage.tsx`, nav `sop`) menerangkan keseluruhan SOP Intraday & Scalping dalam satu halaman: aliran H4→H1→M15/M5, peraturan bias/setup/trigger, tapisan wajib, peraturan eksekusi dan kewangan, Stage 1–4 serta amalan backtest.

### 3.3 Performance & expectancy (`src/lib/performance.ts` + `PerformancePanel.tsx` di Dashboard)
- `Expectancy = (Win% × AvgWinR) − (Loss% × AvgLossR)`; win rate, profit factor, purata R, max drawdown.
- Sasaran tahunan default **40% rolling 12 bulan**, dipapar sebagai julat bulanan rujukan (3.3–8.0%) — bukan kuota setiap bulan.
- Benchmark S&P 500 (^GSPC live 12m jika tersedia; fallback andaian dilabel) + lebihan vs benchmark.
- Drawdown guard: amaran bila max DD > 15% → cadang turunkan risiko ke 0.5% atau berhenti review.
- “No-trade day” counter (Isnin–Jumaat tanpa trade ditutup, 30 hari terakhir) + streak semasa — tanda disiplin.
- Amaran over-trading (≥ 4 trade sehari atau > 2× purata harian) dan sasaran dicapai terlalu cepat (< 6 bulan).
- Yearly review: pulangan, max DD, expectancy, bilangan trade, WR, purata R, PnL per tahun (MYT).

### 3.4 Backtest (`src/lib/backtest.ts` + `BacktestPage.tsx`)
- **Julat tarikh**: pengguna pilih **Tarikh mula** dan **Tarikh akhir** (input date, waktu MYT; default 2 tahun lepas → hari ini; minimum 31 hari; tarikh akhir tidak selepas hari ini). Data 45 hari sebelum tarikh mula diambil untuk pemanasan indikator; dagangan hanya dibuka dalam julat dipilih (`BacktestOptions.fromSec`/`toSec`). Cache Twelve Data ikut julat (`backtest:twelve:v2:<tf>:<from>:<to>`).
- Sumber data (`Sumber data`): **Auto** (Twelve Data jika key ada, jika tidak Kraken) / **Twelve Data XAU/USD** / **Kraken PAXG/USD**. Twelve Data: paging `end_date` 5000 candle/panggilan (1 kredit), kadar ikut pelan, cache 12 jam; anggaran kredit & baki kredit dipaparkan sebelum jalan. Jika gagal → fallback Kraken PAXG 24/7 dilaraskan ke spot. → resample H1/H4 → trigger M15 atau M5.
- Isyarat pada **close**; entry pada **open candle seterusnya** (+slippage). Tiada lookahead.
- Kos: spread (default **3.5 pip**), slippage (default **0.3 pip**), komisen per lot (0 = spread akaun Standard; 7 = Raw round-turn).
- **Lot manual tetap** (`Lot (manual)`, langkah 0.01, minimum 0.01): setiap trade guna lot yang sama, tidak ikut % risiko. Tujuannya supaya anda nampak sama ada akaun membesar atau mengecil. Jika ekuiti ≤ 0, backtest berhenti membuka trade.
- **SL manual** (`SL (pip)`) dan **satu TP sahaja** (`TP (R)`): TP = SL × R, tutup penuh. Tiada TP2 dan tiada partial exit.
- **Trailing SL ON/OFF** (`trailing`): OFF = SL tetap sepanjang trade. ON = bila harga capai +`trailR1`R (default 1.0R), SL pindah ke Protected BE (entry + `protectedBePips`, default 6 pip); selepas itu SL trail 1R di belakang harga terbaik. SL hanya bergerak ke arah untung. Exit ditanda `TRAIL` jika kena trailing SL, `TP1` jika kena TP.
- Time stop 24 jam; SL diutamakan jika SL & TP dalam candle sama; trailing dikemas kini selepas semakan SL/TP candle itu (tiada lookahead).
- Metrik: total return %, max DD %, win rate, profit factor, expectancy, Sharpe, untung bersih (USD), bilangan trade (lot & status trailing dipaparkan), trade list, equity curve, walk-forward 3 segmen, CSV (tiada lajur TP2).
- **Laporan analisis** di bahagian bawah keputusan (`src/lib/report.ts`, `analyzeBacktest`): verdict, purata menang/kalah R, payoff, rentetan menang/kalah, anggaran kos, penemuan (sampel, expectancy, drawdown, arah BUY/SELL, trailing, kos, walk-forward), jadual **Long (BUY) vs Short (SELL)** (trade, menang, kalah, win rate, untung kasar, rugi kasar, PnL bersih), prestasi setiap bulan (≤540 hari) atau tahun (MYT), dan taburan exit dengan maksud + PnL (TP / Trail SL / SL / Time stop / Hujung data).
- **Dua mod serentak**: `state/market.tsx` sentiasa memuatkan H4, H1, M15 dan M5, jadi `analyses.intraday` (M15) dan `analyses.scalping` (M5) dikira bersamaan. Halaman **Signals** memaparkan dua kotak berasingan — **Isyarat Intraday (M15)** dan **Isyarat Scalping (M5)** — masing-masing dengan SignalCard dan semakan peraturan sendiri.
- Offline/demo: data demo sintetik untuk julat dipilih (sentiasa dilabel).

### 3.5 Berita (`src/lib/news.ts` + `NewsPage.tsx`)
- High impact: blackout ±30 min; medium ±15 min; cache 5 min.
- WARNING satu tetingkap sebelum blackout (contoh “NFP dalam 30 min”) — banner + bunyi. Semasa blackout: `NEWS_BLACKOUT` → isyarat tidak sah.
- Countdown ke high-impact seterusnya di Dashboard/News.
- Manual override: toggle “Aktifkan penapis berita”.

---

## 4. Deploy ke Netlify & tetapan

### 4.1 Deploy (tiada secret diperlukan)
1. Tolak repo ini ke GitHub/GitLab.
2. Netlify → **Add new site → Import an existing project** → pilih repo.
3. Netlify membaca `netlify.toml`:
   - Build command: `npm run build`
   - Publish directory: `dist`
   - Functions directory: `netlify/functions`
   - Redirect `/api/*` → `/.netlify/functions/api/:splat` (200) dan `/*` → `/index.html` (200)
4. Deploy. Tiada environment variable, tiada API key, tiada secret perlu ditetapkan di Netlify.
5. Uji: `https://<site>.netlify.app/api/health` → `{ "ok": true, "secrets": "none (keyless fallback proxy)", ... }`; buka PWA → masukkan Twelve Data key di Settings → Dashboard memaparkan spot XAU/USD.

Atau guna Netlify CLI: `npx netlify deploy --build --prod` (perlu log masuk Netlify anda sendiri).

### 4.2 Jalankan tempatan
```bash
npm install
npm run dev        # http://localhost:3000 — Vite + plugin melayan netlify/functions/api.ts pada /api/*
npm run build      # tsc -b && vite build → dist/ (sw.js, manifest.webmanifest, ikon)
npm run preview    # serve dist/ di port 3000, /api/* juga dilayan fungsi yang sama
```
`.env` tidak diperlukan (`VITE_PROXY_URL` hanya jika mahu memanggil proksi di origin lain; lihat `.env.example`).

### 4.3 Cara kawan kongsi & masukkan Twelve Data key sendiri (BYOK)
- Kongsi URL Netlify sahaja. Setiap pengguna guna app secara berasingan; data mereka (tetapan, journal, trade, bunyi) kekal dalam browser peranti masing-masing.
- Untuk OHLC spot XAU/USD dan backtest Twelve Data: daftar percuma di twelvedata.com → salin API key → **Settings → Twelve Data API Key (BYOK)** → tampal → **Test Key** → **Simpan key**. Baki kredit terus dipaparkan di kad yang sama (dan di Dashboard/Backtest).
- Pelan percuma Basic: 8 kredit/min, 800 kredit/hari. Satu backtest penuh 2 tahun ≈ 11 kredit (M15) atau ≈ 32 kredit (M5), sekali sahaja setiap 12 jam; ulangan guna cache = 0 kredit. Semak baki sebelum backtest panjang.
- Key disimpan hanya dalam IndexedDB/localStorage peranti itu, dimask (`••••••••wxyz`), tidak dihantar ke proksi Netlify, dan tidak dimasukkan ke backup/export JSON. Tanpa key, app memaparkan prompt untuk masukkan key; fallback Kraken PAXG (dilaraskan) sementara hanya untuk chart/backtest.
- Backup: **Settings → Export backup JSON** menghasilkan fail tetapan (tanpa key) + journal untuk dipindahkan ke peranti lain.

---

## 5. Langkah ujian

### 5.1 Ujian logik (tanpa rangkaian)
```bash
npx esbuild scripts/smoke.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke.mjs && node /tmp/smoke.mjs
npx esbuild scripts/smoke-signal.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke-signal.mjs && node /tmp/smoke-signal.mjs
npx esbuild scripts/smoke-extra.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke-extra.mjs && node /tmp/smoke-extra.mjs
npx esbuild scripts/smoke-td.ts --bundle --platform=node --format=esm --outfile=/tmp/smoke-td.mjs && node /tmp/smoke-td.mjs
npm run typecheck && npm run build
```
Keputusan dijangka (telah dilihat):
- **Lot**: `$100` SL 20 → raw `0.0050` tidak sah; SL 30 → `0.0033` tidak sah; `$10,000` → `0.50` / `0.33`.
- **Sesi**: 12:00 MYT Selasa `OPEN`; 23:30 & 07:30 `SLEEPING_WINDOW`; Sabtu 12:00 `SESSION_CLOSED`.
- **News**: high 20 min → `BLACKOUT`; high 45 min → `WARNING`; medium 20 min → `WARNING`; high 3 j → `CLEAR`; filter off → `CLEAR`.
- **Backtest demo** 760 hari / 72,960 candle M15, lot manual 0.5, SL 20, TP 1.5R, spread 1.8 (seed 77): trailing OFF → 926 trade, pulangan 27.23%, untung bersih $2,723.50, maxDD 36.62%, WR 45.6%, PF 1.05; trailing ON → 1,028 trade, pulangan −40.36%, untung bersih −$4,036.00, maxDD 56.67%, WR 56.3%, PF 0.92.
- **Enjin**: isyarat sah → `VALID` lot manual 0.01, SL 100 pip, TP 2R, broker spread 1.8 pip; spot spread besar diabaikan untuk kelulusan; broker spread 4 pip → `SPREAD_TOO_WIDE`; blackout → `NEWS_BLACKOUT`; 23:30 MYT → `null` + suppressed.
- **smoke-extra** (semua PASS):
  - BYOK: export/backup tiada key; `maskKey`; TTL cache M5 5m / M15 15m / H1 1j / H4 4j; quote TTL ≥ 60 s.
  - Trailing SOP: Stage 1 (1R) 4 pilihan A–D, Protected BE = entry + max(6 pip, 0.05×ATR H1) bukan entry tepat; partial 50%; tutup penuh + summary; Stage 2 (1.2R) A/B/C (BE, BE+10 pip); Stage 3 (1.5R + swing) A/B/C/D structure SL swing ∓ 0.25×ATR, tidak berulang untuk swing sama, amaran noisy < 5 min; Stage 4: BBMA M15 MA50, breakout M5 dalam zon, H1 lawan bias, spread > 3.5 pip > 2 min (1 min belum); Stage 4 A/B/C; Modify SL ditolak jika menambah risiko; partial & close manual; PnL dari partial + exit akhir; simulasi SL asal.
  - Performance: expectancy 0.875R untuk 3W/1L (1.5R/1R), PF 4.5, rolling 12m mengecualikan trade lama, julat bulanan 3.33–8.0%, benchmark live/andaian, drawdown guard > 15% + cadangan 0.5%/review, over-trading, fast-target, yearly review, log stage dikecualikan.
  - Function: `/api/health` OK (keyless), laluan rewrite `/.netlify/functions/api/*`, 404, 405, OPTIONS 204, tf tidak sah 400.
- **smoke-td** (semua PASS, fetch Twelve Data di-mock):
  - `/api_usage`: Basic `daily_usage 120` → baki 680/800, seminit 5/8; pelan berbayar tiada had harian; `daily_usage` tiada → had 800 tetapi penggunaan tidak diketahui; nilai string diterima.
  - Anggaran: M15 2t+45h ≈ 11 kredit, M5 ≈ 32 kredit, M15 3t ≈ 16 kredit.
  - `twelveHistory` M5 20 hari: 2 halaman `end_date` (5000 candle, UTC, ASC, `apikey`), ±5,760 candle tersusun, candle belum tutup dibuang, label sumber betul, progress anggaran halaman + ETA; had seminit → tunggu & cuba semula; key salah → ralat auth tanpa cuba semula; pacing default membaca `/api_usage` dahulu; liputan tidak cukup → ralat (fallback Kraken); isyarat batal → AbortError.

### 5.2 Ujian manual (selepas `npm run dev` atau Netlify preview)
1. **Dashboard**: bid/ask, label sumber + masa, jam MYT, status sesi, banner sleeping/spread/BYOK, kad Active Trade, Performance & expectancy (metrik, benchmark S&P 500, review tahunan).
2. **Chart**: H4/H1/M15/M5; candle, EMA 20/50/200, Bollinger, SNR, trendline, marker isyarat; label sumber + `cache`/`basi`.
3. **Signals**: dalam sesi 08:00–23:00 MYT semak dua kotak isyarat serentak — Intraday (M15) dan Scalping (M5) — masing-masing dengan butang **I Entered**; di luar sesi: “Isyarat disekat”.
4. **Active Trade**: tambah trade manual (atau I Entered) → alert/progress Stage 1/2/3/4 → pilih A/B/C/D → SL berubah/log/journal; Modify SL, Partial close, Close trade; trade ditutup menunjukkan PnL vs simulasi SL asal.
5. **Risk**: jadual lot $100/$1,000/$10,000; amaran min lot.
6. **Backtest**: 2 tahun Intraday/Normal (demo atau live Kraken); isi Lot / SL / TP manual, cuba Trailing OFF dan ON; metrik (termasuk untung bersih), equity curve, walk-forward, trade list, CSV.
7. **News**: kalendar Nasdaq + RSS, kiraan detik, WARNING/BLACKOUT, toggle manual override.
8. **Journal**: rekod manual + log stage + summary; padam; kekal selepas reload.
9. **Settings**: Test Key dengan key sah/tidak sah; key dimask; reload → masih tersimpan; Export backup tiada key; upload bunyi custom → Uji bunyi kuat/lembut → reload; parameter Trailing & Performance.
10. **PWA**: `npm run build && npm run preview` → DevTools → Application → Manifest/Service Worker → Install app → Offline → reload.

---

## 6. Senarai semak penerimaan

| # | Kriteria | Status | Bukti / nota |
|---|---|---|---|
| 1 | PWA installable; UI offline | Dibina | `vite build` menjana `sw.js`, `manifest.webmanifest`, ikon 192/512, precache 9 aset. Offline penuh & install belum diuji dalam browser tanpa rangkaian. |
| 2 | Harga spot Twelve Data (Bid/Ask atau Last) + chart dengan label sumber/masa | Sebahagian | Kod + mock disemak (`tsc`, `smoke-*`); UI tanpa key menunjukkan prompt. Twelve Data key **sah** tidak tersedia dalam chat ini, jadi Bid/Ask/Last sebenar dari `/quote` tidak diuji hujung-ke-hujung. |
| 3 | App tanpa key: prompt jelas + fallback Kraken; dengan key: spot/OHLC/backtest Twelve Data | Sebahagian | Tanpa key: prompt di banner, Dashboard, Signals, Backtest; fallback Kraken proxy. Dengan key: logik diuji dengan mock (`smoke-td`), key palsu → “API key Twelve Data tidak sah”. |
| 4 | Isyarat MTF ikut peraturan & tidak bercanggah H4 | Disahkan (logik) | `smoke-signal` lulus. |
| 5 | Kalkulator lot $100/$10,000, SL 20/30, TP 1.5R/2R + amaran min lot | Disahkan | `smoke.ts` + paparan Risk. |
| 6 | Trailing SOP Stage 0–4 dengan A/B/C/D, Protected BE, Structure Trail, Invalidation, Journal log | Disahkan | `smoke-extra` semua lulus + ujian browser: trade manual BUY 3400/SL 3398 → Stage 1 C (SL 3398 → 3400.60) → Stage 2 A → Close trade (PnL $7,159.95, exit 3543.20) → Journal (Stage 0/1/2 + ringkasan) → Dashboard Performance (expectancy 71.60R, rolling 252.11%, S&P 500 6.55% live, review tahunan). |
| 7 | Performance tracking: expectancy, 40% rolling 12m, drawdown guard 15%, no-trade counter | Disahkan (logik + UI) | `smoke-extra` + panel Dashboard. Amaran drawdown/over-trading/fast-target diuji dalam `smoke-extra`. |
| 8 | Backtest ≥ 2 tahun tanpa lookahead, metrik + trade list; lot/SL/TP manual, satu TP, trailing ON/OFF; sumber Twelve Data (jika key) → Kraken | Sebahagian | 760 hari / 72,960 candle demo; entry pada open candle seterusnya; lot manual tetap, satu TP (tutup penuh), trailing ON/OFF (BE + 1R trail), untung bersih USD; metrik, trade list, equity curve, CSV. `smoke.ts` menguji trailing OFF vs ON; halaman Backtest belum diuji semula dalam browser untuk medan baharu. Paging/kadar/fallback Twelve Data diuji dengan fetch mock (`smoke-td`); aliran live Kraken/Twelve Data 2 tahun dengan data sebenar tidak diuji hujung-ke-hujung dari chat ini. |
| 9 | News filter: warning + sekat semasa blackout; sumber manc-style + fallback | Disahkan | `smoke.ts` + `/api/news` tempatan: sumber “manc-style: Nasdaq economic calendar + RSS bank pusat” (65 peristiwa: 7 high, 46 medium, 12 RSS). Fallback Forex Factory tidak dicetuskan dalam ujian ini. |
| 10 | Tiada isyarat 23:00–08:00 MYT; alert Stage 2/3 ditahan, Stage 1/4 label SLEEP HOURS | Disahkan (logik) | `smoke.ts` / `smoke-signal`; logik provider `trades.tsx`. Ujian browser dijalankan dalam sleeping window (isyarat disekat dipaparkan). |
| 11 | Custom sound upload & mainkan; kuat (1&4) / lembut (2&3) | Sebahagian | Upload/ujian bunyi telah disahkan dalam versi sebelumnya; mainan bunyi sebenar tidak dapat didengar/disahkan. |
| 12 | Tiada API key terdedah; tiada Swissquote; fungsi Netlify tiada secret | Disahkan | Function keyless (`secrets: none`); kod Swissquote dibuang; key hanya dalam localStorage/IndexedDB peranti; backup/export diuji tanpa key; `ts-settings` tiada key. |
| 13 | Deploy Netlify | Belum | `netlify.toml` + function sedia; tidak di-deploy dari chat ini. |

**Had / belum disahkan:**
- Deploy sebenar ke Netlify dan egress rangkaian Netlify (Kraken, Nasdaq, Yahoo) tidak diuji; ia diuji melalui pelayan dev Vite tempatan yang menjalankan fungsi yang sama. Jika Nasdaq disekat dari Netlify, fallback Forex Factory mengambil alih secara automatik.
- Twelve Data dengan key sah belum diuji hujung-ke-hujung (kuota, bentuk respons `/api_usage` untuk pelan Basic); `Test Key` dengan key palsu disahkan mendapat respons Twelve Data, dan `api_usage` dengan key `demo` mengembalikan `plan_limit`/`current_usage`/`plan_category`. Semakan baki untuk pelan Basic bergantung pada medan `daily_usage`; jika tiada, UI memaparkan had harian 800 tanpa nilai baki. Backtest/OHLC Twelve Data diuji dengan mock sahaja.
- Mainan bunyi sebenar dan popup Notification tidak dapat disahkan secara auditori.
- PWA offline/install dan paparan setiap saiz skrin tidak diuji; hanya paparan desktop 1280×900 dan mudah alih 408×659 dilihat.
- Kelajuan: Kraken OHLC memulangkan maksimum 720 candle/call; 2 tahun M15 ≈ 100 panggilan (M5 ≈ 290) melalui `/api/history`. Twelve Data: 5000 candle/panggilan (2 tahun M15 ≈ 10–11 panggilan, M5 ≈ 30–32), tetapi pelan Basic dihadkan 8 kredit/min → anggaran ±1.5 min (M15) / ±4.5 min (M5) untuk muatan pertama; ulangan dalam 12 jam guna cache.
- Benchmark S&P 500 bergantung pada Yahoo Finance; jika gagal, andaian tahunan dilabel.
- Stage 4 “H1 close bertentangan bias H4 asal” dilaksanakan sebagai close H1 melawan EMA50 H1; “noisy” Stage 3 = < 5 min antara keputusan swing.
- Trailing SOP menganggap satu posisi per trade; partial dan SL move direkod manual (pengguna masih perlu ubah di MT4/MT5).
- Data demo adalah sintetik dan bukan harga sebenar. Backtest tidak menapis sesi/berita dan menganggap satu posisi pada satu masa.
- Rate limiting Function ialah pembilang dalam memori per instance; cache juga dalam memori (bukan global).
- Hormati Terms of Service setiap sumber (Twelve Data free tier, Kraken public API, Nasdaq/Forex Factory calendar, Yahoo Finance, RSS bank pusat, CoinGecko).

---

## 7. Keselamatan

- Tiada API key, token atau rahsia dalam repo, frontend atau `/api`. Twelve Data key ialah input pengguna (BYOK) yang disimpan pada peranti sendiri dan tidak dihantar ke proksi.
- `.env`, `.env.*`, `.netlify`, `dev-dist` di-gitignore; hanya `.env.example` dijejak.
- Semua panggilan sumber awam melalui satu Netlify Function tanpa kunci; tiada kredensial.
- Backup/export JSON menggunakan `sanitizeSettingsForExport()` yang sentiasa membuang `twelveDataKey`.
