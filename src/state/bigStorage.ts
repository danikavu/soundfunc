/**
 * Room for the projects, kits and the rest: the stores live in IndexedDB, which may use a good part of
 * the disk, not in localStorage (about 5 MB per site — a few kits and saved tracks fill it).
 *
 * The stores read their state as they are made, so the saved values are read into memory once,
 * before the app starts (preloadStorage); after that reads come from memory and every write goes to
 * IndexedDB a moment later. What an older version kept in localStorage moves over on first start and
 * is cleared from there once it is safely written. Where IndexedDB can't be used (private windows in
 * some browsers, tests) it all falls back to localStorage, as before.
 */
import type { StateStorage } from 'zustand/middleware';

const DB = 'soundfunc-store';
const STORE = 'kv';
/** how long a write waits for the next one before going out (ms) */
const SETTLE = 200;

/** a toast (TopBar shows them), said once */
let told = false;
function tell(msg: string) {
  if (told || typeof window === 'undefined') return;
  told = true;
  window.dispatchEvent(new CustomEvent('sf-toast', { detail: msg }));
}

const cache = new Map<string, string>();
const pending = new Map<string, string | null>();
let db: IDBDatabase | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const local = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => resolve(null);
      open.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const read = (d: IDBDatabase, key: string) =>
  new Promise<string | undefined>((resolve) => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });

/** write what is waiting, in one transaction; a key moved over from localStorage is cleared there once written */
function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!db || !pending.size) return;
  const batch = [...pending];
  pending.clear();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    for (const [k, v] of batch) (v === null ? s.delete(k) : s.put(v, k));
    tx.oncomplete = () => {
      const ls = local();
      for (const [k] of batch) ls?.removeItem(k);
    };
    tx.onerror = tx.onabort = () => {
      // not written: try again with the next change (newer values win)
      for (const [k, v] of batch) if (!pending.has(k)) pending.set(k, v);
      console.warn('SoundFunc: could not save to IndexedDB', tx.error);
      tell('Couldn’t save — the browser is out of storage space. Free some disk space, or export your kits and tracks.');
    };
  } catch (e) {
    console.warn('SoundFunc: could not save to IndexedDB', e);
  }
}

/**
 * Read the stores' saved values into memory — call it, and wait for it, before the stores are made.
 * Also asks the browser to keep the data (not clear it when the disk runs low).
 */
export async function preloadStorage(keys: string[]): Promise<void> {
  db = await openDb();
  const ls = local();
  for (const key of keys) {
    const fromDb = db ? await read(db, key) : undefined;
    const fromLocal = ls?.getItem(key) ?? undefined;
    const value = fromDb ?? fromLocal;
    if (value === undefined) continue;
    cache.set(key, value);
    // an older version's localStorage copy: move it into IndexedDB (cleared from localStorage once written)
    if (db && fromDb === undefined && fromLocal !== undefined) pending.set(key, fromLocal);
    else if (db && fromDb !== undefined && fromLocal !== undefined) ls?.removeItem(key);
  }
  flush();
  if (db && typeof document !== 'undefined') {
    // leaving or hiding the page: write what is waiting now
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
    window.addEventListener('pagehide', flush);
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* the browser decides */
  }
}

/** the stores' storage: memory first, IndexedDB behind it (or localStorage when there is no IndexedDB) */
export const bigStorage: StateStorage = {
  getItem: (key) => cache.get(key) ?? (db ? null : local()?.getItem(key) ?? null),
  setItem: (key, value) => {
    cache.set(key, value);
    if (!db) return local()?.setItem(key, value);
    pending.set(key, value);
    if (!timer) timer = setTimeout(flush, SETTLE);
  },
  removeItem: (key) => {
    cache.delete(key);
    if (!db) return local()?.removeItem(key);
    pending.set(key, null);
    if (!timer) timer = setTimeout(flush, SETTLE);
  },
};

/** the stores kept this way */
export const BIG_KEYS = ['soundfunc', 'soundfunc-library'];
