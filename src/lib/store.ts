import type { ActiveTrade, JournalEntry, Settings } from './types';

const DB_NAME = 'tanya-sarah';
const DB_VERSION = 2;

export const DEFAULT_SETTINGS: Settings = {
  accountEquity: 10000,
  riskPct: 1,
  maxOpenRiskPct: 3,
  slPips: 100,
  tp1R: 2,
  tp2R: 2,
  pipValuePerLot: 10,
  snrPreset: 'normal',
  h4MeanReversion: false,
  mode: 'intraday',
  newsFilterEnabled: true,
  blackoutHighMin: 30,
  blackoutMediumMin: 15,
  brokerSpreadPips: 1.8,
  spreadLimitPips: 3.5,
  manualLot: 0.01,
  staleSeconds: 120,
  soundEnabled: true,
  soundName: 'default',
  alertsEnabled: true,
  broker: 'JustMarkets XAUUSD (Standard)',
  twelveDataKey: '',
  targetAnnualPct: 40,
  drawdownGuardPct: 15,
  benchmarkAnnualPct: 10,
  trailR1: 1.0,
  trailR2: 1.2,
  trailR3: 1.5,
  protectedBePips: 6,
  structureTrailAtr: 0.25,
  partialExitPct: 50,
  swingTf: 'M15',
  spreadWideMinutes: 2
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('journal')) db.createObjectStore('journal', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history');
      if (!db.objectStoreNames.contains('trades')) db.createObjectStore('trades', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB error'));
  });
  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request error'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function kvGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDB();
    const tx = db.transaction('kv', 'readonly');
    const value = await requestToPromise(tx.objectStore('kv').get(key));
    return (value as T) ?? null;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    await txDone(tx);
  } catch {
    // IndexedDB unavailable (private mode) — localStorage mirror still works.
  }
}

export async function loadSettings(): Promise<Settings> {
  const local = localStorage.getItem('ts-settings');
  let settings = DEFAULT_SETTINGS;
  if (local) {
    try {
      settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(local) as Partial<Settings>) };
    } catch {
      settings = DEFAULT_SETTINGS;
    }
  }
  const stored = await kvGet<Partial<Settings>>('settings');
  const merged = stored ? { ...settings, ...stored } : settings;
  // The Twelve Data key lives in its own device-only slot so it is never mixed
  // into settings exports or backups.
  const key = localStorage.getItem('ts-td-key') ?? (await kvGet<string>('td-key')) ?? merged.twelveDataKey ?? '';
  return { ...merged, twelveDataKey: key };
}

export async function saveSettings(settings: Settings): Promise<void> {
  // Strip the BYOK key from the general settings record; keep it in its own slot.
  const { twelveDataKey, ...rest } = settings;
  localStorage.setItem('ts-settings', JSON.stringify(rest));
  await kvSet('settings', rest);
  if (twelveDataKey) {
    localStorage.setItem('ts-td-key', twelveDataKey);
    await kvSet('td-key', twelveDataKey);
  } else {
    localStorage.removeItem('ts-td-key');
    await kvSet('td-key', '');
  }
}

/** Settings safe to export / back up: the Twelve Data key is always removed. */
export function sanitizeSettingsForExport(settings: Settings): Omit<Settings, 'twelveDataKey'> {
  const { twelveDataKey: _key, ...safe } = settings;
  return safe;
}

/** Mask a key for display: only the last 4 characters are shown. */
export function maskKey(key: string): string {
  if (!key) return '';
  const tail = key.slice(-4);
  return `${'•'.repeat(Math.max(4, Math.min(12, key.length - 4)))}${tail}`;
}

export interface BackupFile {
  app: 'tanya-sarah';
  version: 1;
  exportedAt: string;
  note: string;
  settings: Omit<Settings, 'twelveDataKey'>;
  journal: JournalEntry[];
}

export function buildBackup(settings: Settings, journal: JournalEntry[], now = Date.now()): BackupFile {
  return {
    app: 'tanya-sarah',
    version: 1,
    exportedAt: new Date(now).toISOString(),
    note: 'Twelve Data API key is NOT included in this backup.',
    settings: sanitizeSettingsForExport(settings),
    journal
  };
}

/* ------------------------------ OHLC cache ------------------------------ */

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDB();
    const tx = db.transaction('history', 'readonly');
    const value = await requestToPromise(tx.objectStore('history').get(key));
    return (value as T) ?? null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction('history', 'readwrite');
    tx.objectStore('history').put(value, key);
    await txDone(tx);
  } catch {
    // cache is optional
  }
}

/* ------------------------------ Journal ------------------------------ */

export async function listJournal(): Promise<JournalEntry[]> {
  try {
    const db = await openDB();
    const tx = db.transaction('journal', 'readonly');
    const all = await requestToPromise(tx.objectStore('journal').getAll());
    return (all as JournalEntry[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveJournal(entry: JournalEntry): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('journal', 'readwrite');
  tx.objectStore('journal').put(entry);
  await txDone(tx);
  emitJournalChanged();
}

export async function deleteJournal(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('journal', 'readwrite');
  tx.objectStore('journal').delete(id);
  await txDone(tx);
  emitJournalChanged();
}

export const JOURNAL_CHANGED_EVENT = 'ts-journal-changed';

export function emitJournalChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(JOURNAL_CHANGED_EVENT));
}

/* ------------------------------ Active trades ------------------------------ */

export async function listTrades(): Promise<ActiveTrade[]> {
  try {
    const db = await openDB();
    const tx = db.transaction('trades', 'readonly');
    const all = await requestToPromise(tx.objectStore('trades').getAll());
    return (all as ActiveTrade[]).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveTrade(trade: ActiveTrade): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction('trades', 'readwrite');
    tx.objectStore('trades').put(trade);
    await txDone(tx);
  } catch {
    // keep in-memory state even if IndexedDB is unavailable
  }
}

export async function deleteTradeRecord(id: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction('trades', 'readwrite');
    tx.objectStore('trades').delete(id);
    await txDone(tx);
  } catch {
    // ignore
  }
}

/* ------------------------------ Custom sound ------------------------------ */

export interface StoredSound {
  name: string;
  blob: Blob;
}

export async function saveSound(sound: StoredSound): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('audio', 'readwrite');
  tx.objectStore('audio').put(sound, 'alert-sound');
  await txDone(tx);
}

export async function loadSound(): Promise<StoredSound | null> {
  try {
    const db = await openDB();
    const tx = db.transaction('audio', 'readonly');
    const value = await requestToPromise(tx.objectStore('audio').get('alert-sound'));
    return (value as StoredSound) ?? null;
  } catch {
    return null;
  }
}

export async function clearSound(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('audio', 'readwrite');
  tx.objectStore('audio').delete('alert-sound');
  await txDone(tx);
}
