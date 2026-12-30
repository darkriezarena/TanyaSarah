import { loadSound } from './store';

let audioCtx: AudioContext | null = null;
let objectUrl: string | null = null;
let cachedAudio: { name: string; size: number; el: HTMLAudioElement } | null = null;

export type AlertLevel = 'none' | 'soft' | 'loud';

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  return audioCtx;
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!('Notification' in window)) return 'denied';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

/** Default two-tone beep. `volume` 0..1: loud for Stage 1 & 4, soft for Stage 2 & 3. */
export function playBeep(volume = 1): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  void ctx.resume();
  const now = ctx.currentTime;
  const peak = Math.max(0.02, Math.min(0.35, 0.3 * volume));
  [880, 1180].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
    gain.gain.exponentialRampToValueAtTime(peak, now + idx * 0.16 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + idx * 0.16);
    osc.stop(now + idx * 0.16 + 0.16);
  });
}

/** Play the uploaded sound if present, otherwise the default beep. */
export async function playAlertSound(volume = 1): Promise<void> {
  const stored = await loadSound();
  if (!stored) {
    playBeep(volume);
    return;
  }
  try {
    if (!cachedAudio || cachedAudio.name !== stored.name || cachedAudio.size !== stored.blob.size) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(stored.blob);
      cachedAudio = { name: stored.name, size: stored.blob.size, el: new Audio(objectUrl) };
    }
    cachedAudio.el.pause();
    cachedAudio.el.currentTime = 0;
    cachedAudio.el.volume = Math.max(0.05, Math.min(1, volume));
    await cachedAudio.el.play();
  } catch {
    playBeep(volume);
  }
}

export function previewSound(url: string, volume = 1): void {
  const audio = new Audio(url);
  audio.volume = Math.max(0.05, Math.min(1, volume));
  void audio.play().catch(() => playBeep(volume));
}

/**
 * Browser notifications cannot take a custom sound file, so the sound is played
 * through the Audio API and the notification itself is posted silent.
 * `level`: 'loud' (Stage 1 & 4), 'soft' (Stage 2 & 3), 'none'.
 */
export async function notify(title: string, body: string, level: AlertLevel = 'loud'): Promise<void> {
  if (level !== 'none') await playAlertSound(level === 'loud' ? 1 : 0.45);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, icon: '/icons/icon-192.png', silent: true, tag: 'tanya-sarah' });
  } catch {
    // Some mobile browsers only allow notifications via the service worker.
  }
}
