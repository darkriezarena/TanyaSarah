import { useEffect, useMemo, useState } from 'react';
import { useMarket } from '../state/market';
import { Card, Pill, Stat } from './ui';
import { JOURNAL_CHANGED_EVENT, listJournal } from '../lib/store';
import { computePerformance, perfTradesFromJournal } from '../lib/performance';
import { fetchBenchmark } from '../lib/data';
import { fmtMoney, fmtPct } from '../lib/format';
import type { JournalEntry } from '../lib/types';

export function PerformancePanel() {
  const { settings } = useMarket();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [benchmark, setBenchmark] = useState<{ pct: number; source: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const reload = () => void listJournal().then((list) => {
      setEntries(list);
      setLoaded(true);
    });
    reload();
    window.addEventListener(JOURNAL_CHANGED_EVENT, reload);
    return () => window.removeEventListener(JOURNAL_CHANGED_EVENT, reload);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchBenchmark()
      .then((b) => {
        if (!cancelled) setBenchmark({ pct: b.return12mPct, source: b.source });
      })
      .catch(() => {
        if (!cancelled) setBenchmark(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const report = useMemo(
    () =>
      computePerformance(entries, {
        equity: settings.accountEquity,
        targetAnnualPct: settings.targetAnnualPct,
        drawdownGuardPct: settings.drawdownGuardPct,
        benchmarkAnnualPct: settings.benchmarkAnnualPct,
        benchmarkPct: benchmark?.pct ?? null,
        benchmarkSource: benchmark?.source
      }),
    [entries, settings.accountEquity, settings.targetAnnualPct, settings.drawdownGuardPct, settings.benchmarkAnnualPct, benchmark]
  );

  const perfTrades = perfTradesFromJournal(entries);
  const hasTrades = perfTrades.length > 0;

  return (
    <Card
      title="Performance & expectancy"
      subtitle="Dikira daripada trade yang ditutup dalam Journal (termasuk ringkasan Trailing SOP)."
      actions={
        <div className="pill-row">
          <Pill tone={report.targetHit ? 'good' : 'neutral'}>
            Rolling 12m {fmtPct(report.rolling12mReturnPct)} / sasaran {report.targetAnnualPct}%
          </Pill>
          <Pill tone={report.noTradeStreak >= 2 ? 'gold' : 'neutral'}>No-trade streak {report.noTradeStreak} hari</Pill>
        </div>
      }
    >
      {report.drawdownWarning && <div className="alert alert-bad">{report.drawdownWarning}</div>}
      {report.overTradingWarning && <div className="alert alert-warn">{report.overTradingWarning}</div>}
      {report.fastTargetWarning && <div className="alert alert-warn">{report.fastTargetWarning}</div>}

      <div className="stat-grid">
        <Stat label="Expectancy" value={`${report.expectancyR.toFixed(2)}R`} hint={`${report.winRate.toFixed(0)}% × ${report.avgWinR.toFixed(2)}R − ${(100 - report.winRate).toFixed(0)}% × ${report.avgLossR.toFixed(2)}R`} tone={report.expectancyR >= 0 ? 'good' : 'bad'} />
        <Stat label="Win rate" value={`${report.winRate.toFixed(1)}%`} hint={`${report.wins}W / ${report.losses}L`} />
        <Stat label="Purata R" value={`${report.avgR.toFixed(2)}R`} hint={`${report.trades} trade ditutup`} />
        <Stat label="Profit factor" value={Number.isFinite(report.profitFactor) ? report.profitFactor.toFixed(2) : '∞'} />
        <Stat label="Max drawdown" value={fmtPct(-report.maxDrawdownPct)} hint={`Had amaran ${report.drawdownGuardPct}%`} tone={report.drawdownBreached ? 'bad' : 'good'} />
        <Stat label="Jumlah PnL" value={fmtMoney(report.totalPnl)} hint={`${fmtPct(report.totalReturnPct)} atas ekuiti mula`} tone={report.totalPnl >= 0 ? 'good' : 'bad'} />
        <Stat label="Rolling 12 bulan" value={fmtPct(report.rolling12mReturnPct)} hint={`${fmtMoney(report.totalPnl)} terkumpul`} tone={report.targetHit ? 'good' : undefined} />
        <Stat label="Julat bulanan (rujukan)" value={`${report.monthlyRangePct.low.toFixed(1)}–${report.monthlyRangePct.high.toFixed(1)}%`} hint="Bukan kuota setiap bulan" />
        <Stat label="S&P 500 (perbandingan)" value={fmtPct(report.benchmarkPct ?? 0)} hint={report.benchmarkSource} />
        <Stat label="Lebihan vs S&P 500" value={report.excessVsBenchmarkPct === null ? '—' : `${report.excessVsBenchmarkPct >= 0 ? '+' : ''}${report.excessVsBenchmarkPct.toFixed(2)}%`} tone={(report.excessVsBenchmarkPct ?? 0) >= 0 ? 'good' : 'bad'} />
        <Stat label="Hari tanpa persediaan" value={`${report.noTradeDays}`} hint="Isnin–Jumaat, 30 hari terakhir — tanda disiplin" />
        <Stat label="Trade hari ini" value={`${report.tradesToday}`} hint={`Purata ${report.avgTradesPerDay.toFixed(1)}/hari`} tone={report.overTrading ? 'bad' : undefined} />
      </div>

      {!loaded && <p className="muted small">Memuatkan journal…</p>}
      {loaded && !hasTrades && (
        <p className="muted small">
          Belum ada trade ditutup. Tekan “I Entered” pada isyarat, kemudian tutup trade dalam halaman Active Trade — ringkasannya akan
          muncul di sini.
        </p>
      )}
      <p className="muted small">
        Expectancy = (Win% × AvgWinR) − (Loss% × AvgLossR). Rolling 12 bulan dikira atas modal pada awal tempoh. Sasaran {settings.targetAnnualPct}%
        ialah sasaran rolling 12 bulan, bukan kehendak setiap bulan. Benchmark S&amp;P 500 diambil daripada ^GSPC (Yahoo Finance) bila tersedia;
        jika gagal, andaian {settings.benchmarkAnnualPct}%/tahun digunakan dan dilabel.
      </p>

      {report.yearly.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tahun (review)</th>
                <th>Trade</th>
                <th>Win rate</th>
                <th>Pulangan</th>
                <th>Max DD</th>
                <th>Expectancy</th>
                <th>Purata R</th>
                <th>PnL</th>
              </tr>
            </thead>
            <tbody>
              {report.yearly.map((y) => (
                <tr key={y.year}>
                  <td>{y.year}</td>
                  <td>{y.trades}</td>
                  <td>{y.winRate.toFixed(1)}%</td>
                  <td className={y.returnPct >= 0 ? 'tone-good' : 'tone-bad'}>{fmtPct(y.returnPct)}</td>
                  <td>{fmtPct(-y.maxDrawdownPct)}</td>
                  <td>{y.expectancyR.toFixed(2)}R</td>
                  <td>{y.avgR.toFixed(2)}R</td>
                  <td className={y.totalPnl >= 0 ? 'tone-good' : 'tone-bad'}>{fmtMoney(y.totalPnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
