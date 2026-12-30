import { useEffect, useRef, useState } from 'react';
import { MarketProvider, useMarket } from './state/market';
import { TradesProvider } from './state/trades';
import { NAV, type PageId } from './nav';
import { PriceBar } from './components/PriceBar';
import { Dashboard } from './pages/Dashboard';
import { ChartPage } from './pages/ChartPage';
import { SignalsPage } from './pages/SignalsPage';
import { ActiveTradePage } from './pages/ActiveTradePage';
import { SopPage } from './pages/SopPage';
import { RiskPage } from './pages/RiskPage';
import { BacktestPage } from './pages/BacktestPage';
import { NewsPage } from './pages/NewsPage';
import { JournalPage } from './pages/JournalPage';
import { SettingsPage } from './pages/SettingsPage';
import { playAlertSound } from './lib/alerts';
import { eventTime } from './lib/news';
import { countdown } from './lib/time';

function Shell() {
  const [page, setPage] = useState<PageId>('dashboard');
  const { newsStatus, session, settings, now, quote } = useMarket();
  const prevNewsState = useRef(newsStatus.state);

  useEffect(() => {
    const prev = prevNewsState.current;
    prevNewsState.current = newsStatus.state;
    if (newsStatus.state === 'WARNING' && prev !== 'WARNING' && settings.soundEnabled && session.status === 'OPEN') {
      void playAlertSound(1);
    }
  }, [newsStatus.state, settings.soundEnabled, session.status]);

  const go = (p: PageId) => {
    setPage(p);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const render = () => {
    switch (page) {
      case 'dashboard':
        return <Dashboard onNavigate={go} />;
      case 'chart':
        return <ChartPage />;
      case 'signals':
        return <SignalsPage onNavigate={go} />;
      case 'trade':
        return <ActiveTradePage onNavigate={go} />;
      case 'sop':
        return <SopPage />;
      case 'risk':
        return <RiskPage />;
      case 'backtest':
        return <BacktestPage />;
      case 'news':
        return <NewsPage />;
      case 'journal':
        return <JournalPage />;
      case 'settings':
        return <SettingsPage />;
    }
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">TS</span>
          <div>
            <strong>Tanya Sarah</strong>
            <small className="muted">XAU/USD · MTF</small>
          </div>
        </div>
        <nav className="side-nav">
          {NAV.map((n) => (
            <button key={n.id} className={page === n.id ? 'nav-btn active' : 'nav-btn'} onClick={() => go(n.id)} type="button">
              <span className="nav-icon">{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <small className="muted">Signal engine: H4 → H1 → M15/M5</small>
          <small className="muted">Twelve Data BYOK · Netlify static PWA · v1.2</small>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <PriceBar />
        </header>

        {newsStatus.state === 'WARNING' && (
          <div className="banner banner-warn">
            ⚠ {newsStatus.label}
            {newsStatus.warningEvent && ` · ${countdown(eventTime(newsStatus.warningEvent), now)} lagi`}
          </div>
        )}
        {newsStatus.state === 'BLACKOUT' && <div className="banner banner-bad">⛔ {newsStatus.label} — isyarat tidak sah</div>}
        {session.status !== 'OPEN' && (
          <div className="banner banner-neutral">
            {session.status === 'SLEEPING_WINDOW'
              ? 'Sleeping window 23:00–08:00 MYT — tiada isyarat dan tiada alert Stage 2/3 dihantar.'
              : 'Di luar trading hours (08:00–23:00 MYT) — isyarat disekat.'}
          </div>
        )}
        {quote?.stale && <div className="banner banner-warn">Data harga basi atau fallback ({quote.source}). Semak sambungan.</div>}
        {quote?.source.includes('demo') && <div className="banner banner-warn">Harga demo digunakan — bukan harga pasaran sebenar.</div>}
        {settings.brokerSpreadPips > settings.spreadLimitPips && (
          <div className="banner banner-warn">
            Broker spread (JustMarkets) {settings.brokerSpreadPips.toFixed(2)} pip melebihi had {settings.spreadLimitPips} pip — isyarat ditanda “spread tinggi”.
          </div>
        )}
        {!settings.twelveDataKey && (
          <div className="banner banner-warn">
            Tiada Twelve Data API key — masukkan key di <b>Settings</b> untuk harga spot XAU/USD, candle, isyarat dan backtest. Tanpa key, app guna
            fallback Kraken PAXG (dilaraskan) sementara untuk chart/backtest.
          </div>
        )}

        <main className="content">{render()}</main>
      </div>

      <nav className="bottom-nav">
        {NAV.map((n) => (
          <button key={n.id} className={page === n.id ? 'bottom-btn active' : 'bottom-btn'} onClick={() => go(n.id)} type="button">
            <span>{n.icon}</span>
            <small>{n.short}</small>
          </button>
        ))}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <MarketProvider>
      <TradesProvider>
        <Shell />
      </TradesProvider>
    </MarketProvider>
  );
}
