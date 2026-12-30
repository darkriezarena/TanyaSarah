import type { NewsEvent } from './types';
import { countdown } from './time';

export interface NewsStatus {
  state: 'CLEAR' | 'WARNING' | 'BLACKOUT';
  label: string;
  blackout: boolean;
  activeEvent: NewsEvent | null;
  warningEvent: NewsEvent | null;
  nextHigh: NewsEvent | null;
  minutesToNextHigh: number | null;
  blockReason: string | null;
}

export function eventTime(ev: NewsEvent): number {
  return new Date(ev.date).getTime();
}

export function upstreamEvents(events: NewsEvent[], now: number): NewsEvent[] {
  return events
    .filter((e) => eventTime(e) > now - 2 * 3600_000)
    .sort((a, b) => eventTime(a) - eventTime(b));
}

/**
 * High impact: +/- 30 min blackout. Medium: +/- 15 min.
 * Warning starts one extra window before the blackout.
 */
export function newsStatus(
  events: NewsEvent[],
  now: number,
  enabled: boolean,
  highMin = 30,
  mediumMin = 15
): NewsStatus {
  const sorted = [...events].sort((a, b) => eventTime(a) - eventTime(b));
  const nextHigh = sorted.find((e) => e.impact === 'high' && eventTime(e) > now) ?? null;

  if (!enabled) {
    return {
      state: 'CLEAR',
      label: 'News filter off (manual override)',
      blackout: false,
      activeEvent: null,
      warningEvent: null,
      nextHigh,
      minutesToNextHigh: nextHigh ? Math.round((eventTime(nextHigh) - now) / 60000) : null,
      blockReason: null
    };
  }

  const relevant = sorted.filter((e) => e.impact === 'high' || e.impact === 'medium');
  for (const e of relevant) {
    const diffMin = (eventTime(e) - now) / 60000;
    const window = e.impact === 'high' ? highMin : mediumMin;
    if (Math.abs(diffMin) <= window) {
      return {
        state: 'BLACKOUT',
        label: `NEWS_BLACKOUT — ${e.title} (±${window} min)`,
        blackout: true,
        activeEvent: e,
        warningEvent: null,
        nextHigh,
        minutesToNextHigh: nextHigh ? Math.round((eventTime(nextHigh) - now) / 60000) : null,
        blockReason: `NEWS_BLACKOUT`
      };
    }
  }

  for (const e of relevant) {
    const diffMin = (eventTime(e) - now) / 60000;
    const window = e.impact === 'high' ? highMin : mediumMin;
    if (diffMin > window && diffMin <= window * 2) {
      return {
        state: 'WARNING',
        label: `WARNING — ${e.title} dalam ${countdown(eventTime(e), now)}`,
        blackout: false,
        activeEvent: null,
        warningEvent: e,
        nextHigh,
        minutesToNextHigh: nextHigh ? Math.round((eventTime(nextHigh) - now) / 60000) : null,
        blockReason: null
      };
    }
  }

  return {
    state: 'CLEAR',
    label: nextHigh
      ? `News clear. High impact dalam ${countdown(eventTime(nextHigh), now)}`
      : 'News clear. Tiada high impact dalam kalendar.',
    blackout: false,
    activeEvent: null,
    warningEvent: null,
    nextHigh,
    minutesToNextHigh: nextHigh ? Math.round((eventTime(nextHigh) - now) / 60000) : null,
    blockReason: null
  };
}

export function impactCount(events: NewsEvent[], impact: 'high' | 'medium'): number {
  return events.filter((e) => e.impact === impact).length;
}
