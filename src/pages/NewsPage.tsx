import { useMarket } from '../state/market';
import { Card, Field, NumberInput, Pill, Toggle } from '../components/ui';
import { eventTime, upstreamEvents } from '../lib/news';
import { countdown, formatMytDate, formatMytShort } from '../lib/time';
import type { NewsImpact } from '../lib/types';

function impactTone(impact: NewsImpact): 'bad' | 'warn' | 'neutral' {
  if (impact === 'high') return 'bad';
  if (impact === 'medium') return 'warn';
  return 'neutral';
}

export function NewsPage() {
  const { news, newsSource, newsStatus, now, settings, updateSettings } = useMarket();
  const upcoming = upstreamEvents(news, now).filter((e) => eventTime(e) > now - 3600_000);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>News Filter</h1>
          <p className="muted">High impact: blackout ±{settings.blackoutHighMin} min · Medium: ±{settings.blackoutMediumMin} min · Cache 5 min</p>
        </div>
        <Pill tone={newsStatus.state === 'BLACKOUT' ? 'bad' : newsStatus.state === 'WARNING' ? 'warn' : 'good'}>
          {newsStatus.state}
        </Pill>
      </div>

      {newsStatus.state === 'BLACKOUT' && (
        <div className="alert alert-bad">
          <strong>NEWS_BLACKOUT aktif.</strong> {newsStatus.label}. Semua isyarat ditanda tidak sah sehingga blackout tamat.
        </div>
      )}
      {newsStatus.state === 'WARNING' && (
        <div className="alert alert-warn">
          <strong>WARNING:</strong> {newsStatus.label}. Siapkan posisi sebelum berita.
        </div>
      )}
      {newsStatus.state === 'CLEAR' && (
        <div className="alert alert-good">
          {newsStatus.label}
          {newsStatus.nextHigh && ` · ${countdown(eventTime(newsStatus.nextHigh), now)} lagi (${formatMytShort(eventTime(newsStatus.nextHigh))} MYT)`}
        </div>
      )}

      <div className="grid grid-2">
        <Card title="Kalendar ekonomi" subtitle={`Sumber: ${newsSource}`}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Masa MYT</th>
                  <th>Mata wang</th>
                  <th>Peristiwa</th>
                  <th>Impak</th>
                  <th>Kiraan</th>
                </tr>
              </thead>
              <tbody>
                {upcoming.map((e) => (
                  <tr key={e.id}>
                    <td title={formatMytDate(eventTime(e))}>{formatMytShort(eventTime(e))}</td>
                    <td>{e.country}</td>
                    <td>{e.title}</td>
                    <td>
                      <Pill tone={impactTone(e.impact)}>{e.impact.toUpperCase()}</Pill>
                    </td>
                    <td>{eventTime(e) > now ? countdown(eventTime(e), now) : 'lepas'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {upcoming.length === 0 && <div className="empty">Tiada peristiwa dalam kalendar.</div>}
          </div>
          <p className="muted small">
            Sumber: kalendar ekonomi Nasdaq + RSS bank pusat (pendekatan projek opensource “manc”); fallback: kalendar Forex Factory.
            Semua melalui satu Netlify Function tanpa kunci, cache 5 min. Jika semua gagal, kalendar demo digunakan dan dilabel. Berita RSS
            (impak rendah) tidak mencetuskan blackout.
          </p>
        </Card>

        <div className="stack">
          <Card title="Tetapan penapis">
            <Toggle
              checked={settings.newsFilterEnabled}
              onChange={(v) => updateSettings({ newsFilterEnabled: v })}
              label="Aktifkan penapis berita"
              hint="Matikan untuk manual override (tidak disyorkan)"
            />
            <div className="form-grid">
              <Field label="Blackout high impact (± min)">
                <NumberInput value={settings.blackoutHighMin} onChange={(v) => updateSettings({ blackoutHighMin: v })} step={5} min={0} max={120} />
              </Field>
              <Field label="Blackout medium impact (± min)">
                <NumberInput value={settings.blackoutMediumMin} onChange={(v) => updateSettings({ blackoutMediumMin: v })} step={5} min={0} max={60} />
              </Field>
            </div>
            <p className="muted small">
              WARNING muncul satu tetingkap sebelum blackout (contoh 60 min sebelum NFP untuk high impact). Semasa blackout, isyarat
              ditanda NEWS_BLACKOUT dan tidak sah untuk trade.
            </p>
          </Card>

          <Card title="Cara ia berfungsi">
            <ul className="reasons">
              <li>High impact: sekat isyarat dari −{settings.blackoutHighMin} hingga +{settings.blackoutHighMin} min.</li>
              <li>Medium impact: sekat isyarat dari −{settings.blackoutMediumMin} hingga +{settings.blackoutMediumMin} min.</li>
              <li>Banner WARNING + bunyi pilihan apabila berita hampir (contoh “NFP dalam 30 min”).</li>
              <li>Manual override: matikan “Aktifkan penapis berita” di atas.</li>
              <li>Status berita dipaparkan pada setiap objek isyarat (news_status).</li>
              {newsSource.indexOf('demo') !== -1 && <li className="tone-warn">Kalendar demo sedang digunakan — bukan berita sebenar.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
