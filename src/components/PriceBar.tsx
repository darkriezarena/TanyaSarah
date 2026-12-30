import { formatMyt } from '../lib/time';
import { useMarket } from '../state/market';
import { Pill } from './ui';

export function PriceBar() {
  const { quote, settings, newsStatus, session, now } = useMarket();
  const hasBidAsk = !!quote && quote.bid !== null && quote.ask !== null && quote.spreadPips !== null;
  const brokerWide = settings.brokerSpreadPips > settings.spreadLimitPips;
  const health: string[] = [];
  if (!quote) health.push('menunggu harga');
  if (quote?.stale) health.push('data basi');
  if (quote?.flatline) health.push('flatline');
  if (brokerWide) health.push('spread tinggi');
  if (!settings.twelveDataKey.trim()) health.push('tiada key Twelve Data');

  return (
    <div className="price-bar">
      <div className="price-main">
        <span className="symbol">XAU/USD</span>
        <div className="bidask">
          {hasBidAsk ? (
            <>
              <div>
                <small>BID</small>
                <strong>{quote!.bid!.toFixed(2)}</strong>
              </div>
              <div>
                <small>ASK</small>
                <strong>{quote!.ask!.toFixed(2)}</strong>
              </div>
              <div>
                <small>Spot spread (Twelve Data)</small>
                <strong>{quote!.spreadPips!.toFixed(2)} pip</strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <small>LAST</small>
                <strong>{quote ? quote.last.toFixed(2) : '—'}</strong>
              </div>
              <div>
                <small>BID / ASK</small>
                <strong>—</strong>
              </div>
              <div>
                <small>Spot spread</small>
                <strong>tiada</strong>
              </div>
            </>
          )}
          <div>
            <small>Broker spread (JustMarkets)</small>
            <strong className={brokerWide ? 'tone-bad' : undefined}>{settings.brokerSpreadPips.toFixed(2)} pip</strong>
          </div>
        </div>
      </div>
      <div className="price-meta">
        <span className="muted small">
          Sumber: <b>{quote?.source ?? '—'}</b>
          {quote?.cached ? ' · cache 60s' : ''} · Kemas kini {quote ? formatMyt(quote.timestamp) : '—'} · Jam {formatMyt(now)}
        </span>
        <div className="pill-row">
          <Pill tone={session.status === 'OPEN' ? 'good' : 'warn'}>{session.status}</Pill>
          <Pill tone={newsStatus.state === 'BLACKOUT' ? 'bad' : newsStatus.state === 'WARNING' ? 'warn' : 'good'}>
            NEWS {newsStatus.state}
          </Pill>
          {health.length > 0 && <Pill tone="bad">{health.join(' · ')}</Pill>}
        </div>
      </div>
    </div>
  );
}
