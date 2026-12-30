import { useCallback, useEffect, useState } from 'react';
import { TD_USAGE_EVENT, twelveUsage, type TwelveUsage } from '../lib/twelvedata';
import { useMarket } from '../state/market';
import { formatMyt } from '../lib/time';
import { Pill } from './ui';

type Tone = 'neutral' | 'good' | 'bad' | 'warn' | 'gold';

/**
 * Remaining Twelve Data credits for the user's BYOK key (from /api_usage).
 * Refreshes every 60 s and when credits were spent (TD_USAGE_EVENT).
 */
export function TwelveCredit({ compact = false }: { compact?: boolean }) {
  const { settings } = useMarket();
  const key = settings.twelveDataKey.trim();
  const [usage, setUsage] = useState<TwelveUsage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (force: boolean) => {
      if (!key) {
        setUsage(null);
        setError('');
        return;
      }
      setLoading(true);
      try {
        const next = await twelveUsage(key, force);
        setUsage(next);
        setError('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal menyemak baki kredit Twelve Data.');
      } finally {
        setLoading(false);
      }
    },
    [key]
  );

  useEffect(() => {
    void load(false);
    const onChanged = () => void load(true);
    window.addEventListener(TD_USAGE_EVENT, onChanged);
    const id = window.setInterval(() => void load(false), 60_000);
    return () => {
      window.removeEventListener(TD_USAGE_EVENT, onChanged);
      window.clearInterval(id);
    };
  }, [load]);

  if (!key) {
    return compact ? null : <p className="muted small">Tiada key — baki kredit Twelve Data tidak tersedia.</p>;
  }

  const checkButton = (
    <button className="btn btn-ghost btn-small" type="button" onClick={() => void load(true)} disabled={loading}>
      {loading ? 'Menyemak…' : 'Semak baki'}
    </button>
  );

  if (error) {
    return (
      <div className="credit-line">
        <Pill tone="bad">Baki kredit tidak dapat disemak</Pill>
        {!compact && <span className="muted small">{error}</span>}
        {checkButton}
      </div>
    );
  }

  if (!usage) {
    return (
      <div className="credit-line">
        <span className="muted small">Menyemak baki kredit Twelve Data…</span>
      </div>
    );
  }

  const hasDaily = usage.dailyLimit !== null && usage.dailyUsed !== null;
  const remaining = usage.dailyRemaining;
  const tone: Tone = remaining === null ? 'neutral' : remaining <= 50 ? 'bad' : remaining <= 150 ? 'warn' : 'good';
  const dailyLabel = hasDaily
    ? `Baki kredit Twelve Data hari ini: ${remaining} / ${usage.dailyLimit} (${usage.dailyUsed} digunakan)`
    : usage.dailyLimit !== null
      ? `Had harian Twelve Data: ${usage.dailyLimit} kredit (penggunaan hari ini tidak dilaporkan)`
      : `Pelan ${usage.planCategory}: tiada had harian`;

  if (compact) {
    return (
      <div className="credit-line">
        <Pill tone={tone}>{dailyLabel}</Pill>
        <span className="muted small">
          Seminit: {usage.perMinuteRemaining} / {usage.perMinuteLimit} baki
        </span>
      </div>
    );
  }

  return (
    <div className="credit-box">
      <div className="credit-line">
        <Pill tone={tone}>{dailyLabel}</Pill>
        {checkButton}
      </div>
      <p className="muted small">
        Kredit seminit: {usage.perMinuteRemaining} / {usage.perMinuteLimit} baki ({usage.perMinuteUsed} digunakan) · pelan{' '}
        {usage.planCategory} · dikemas kini {formatMyt(usage.fetchedAt)} MYT. Satu panggilan time_series (maks 5000 candle) = 1
        kredit. Pelan Basic: 8 kredit/min, 800 kredit/hari.
      </p>
    </div>
  );
}
