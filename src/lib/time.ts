/** Malaysia time (Asia/Kuala_Lumpur, UTC+8) helpers. MYT has no DST. */
export const MYT_OFFSET_SECONDS = 8 * 3600;

export interface MytParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 Sun .. 6 Sat
}

export function mytParts(ms: number = Date.now()): MytParts {
  const d = new Date(ms + MYT_OFFSET_SECONDS * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay()
  };
}

export function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

export function formatMyt(ms: number = Date.now()): string {
  const p = mytParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} MYT`;
}

export function formatMytDate(ms: number): string {
  const p = mytParts(ms);
  return `${pad(p.day)}/${pad(p.month)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}`;
}

export function formatMytShort(ms: number): string {
  const p = mytParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

export type SessionStatus = 'OPEN' | 'SESSION_CLOSED' | 'SLEEPING_WINDOW';

export interface SessionInfo {
  status: SessionStatus;
  label: string;
  isWeekend: boolean;
  inSleepingWindow: boolean;
}

/**
 * Trading hours 08:00-23:00 MYT, Monday-Friday.
 * 23:00-08:00 is the sleeping window: no signals and no alerts.
 */
export function sessionInfo(ms: number = Date.now()): SessionInfo {
  const p = mytParts(ms);
  const isWeekend = p.weekday === 0 || p.weekday === 6;
  const minutes = p.hour * 60 + p.minute;
  const inSleepingWindow = minutes >= 23 * 60 || minutes < 8 * 60;
  if (inSleepingWindow) {
    return {
      status: 'SLEEPING_WINDOW',
      label: 'Sleeping window (23:00-08:00 MYT) — no signals',
      isWeekend,
      inSleepingWindow
    };
  }
  if (isWeekend) {
    return { status: 'SESSION_CLOSED', label: 'Weekend — market session closed', isWeekend, inSleepingWindow };
  }
  return { status: 'OPEN', label: 'Session open (08:00-23:00 MYT)', isWeekend, inSleepingWindow };
}

/** True when signals may be produced. */
export function canTradeNow(ms: number = Date.now()): boolean {
  return sessionInfo(ms).status === 'OPEN';
}

export function countdown(targetMs: number, nowMs: number = Date.now()): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return 'now';
  const totalMin = Math.floor(diff / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}
