/**
 * Маленька обгортка над IndexedDB для офлайн-відмітки присутності (ROADMAP 1-2b, PHASE-1-JOURNAL §7): без
 * залежностей, три сховища «ключ → запис». Де IndexedDB немає (приватний режим старого Safari, SSR, тести без
 * fake-indexeddb), працює та сама обгортка в памʼяті: сторінка не ламається, лише черга не переживе перезавантаження.
 */

export const OFFLINE_DB_NAME = 'rozklad-offline';
const OFFLINE_DB_VERSION = 1;

/** `ops` — черга відміток, `snapshots` — знімки пари для роботи без звʼязку, `meta` — чий це пристрій. */
export type OfflineStoreName = 'ops' | 'snapshots' | 'meta';
const STORE_NAMES: readonly OfflineStoreName[] = ['ops', 'snapshots', 'meta'];

/** Запис сховища: ключ лежить у самому записі (`keyPath: 'key'`). */
export interface Keyed {
  key: string;
}

export interface OfflineDb {
  getAll<T extends Keyed>(store: OfflineStoreName): Promise<T[]>;
  get<T extends Keyed>(store: OfflineStoreName, key: string): Promise<T | undefined>;
  put<T extends Keyed>(store: OfflineStoreName, value: T): Promise<void>;
  delete(store: OfflineStoreName, key: string): Promise<void>;
  clear(store: OfflineStoreName): Promise<void>;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB: запит не виконано'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB: транзакцію скасовано'));
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB: помилка транзакції'));
  });
}

function openIndexedDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORE_NAMES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // інша вкладка оновлює схему: закриваємося, щоб не блокувати її (наступний виклик відкриє знову)
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('IndexedDB недоступна'));
    request.onblocked = () => reject(new Error('IndexedDB заблокована іншою вкладкою'));
  });
}

/** IndexedDB браузера. Зʼєднання відкривається один раз і перевідкривається, якщо його закрили. */
export function createIndexedDb(factory: IDBFactory): OfflineDb {
  let connection: Promise<IDBDatabase> | null = null;
  const db = (): Promise<IDBDatabase> => {
    connection ??= openIndexedDb(factory).then((opened) => {
      opened.addEventListener('close', () => {
        connection = null;
      });
      return opened;
    });
    return connection.catch((error: unknown) => {
      connection = null;
      throw error;
    });
  };

  async function run<T>(store: OfflineStoreName, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await db();
    const transaction = database.transaction(store, mode);
    const result = requestResult(action(transaction.objectStore(store)));
    await transactionDone(transaction);
    return result;
  }

  return {
    getAll: <T extends Keyed>(store: OfflineStoreName) => run(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
    get: <T extends Keyed>(store: OfflineStoreName, key: string) => run(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
    put: async <T extends Keyed>(store: OfflineStoreName, value: T) => {
      await run(store, 'readwrite', (s) => s.put(value));
    },
    delete: async (store: OfflineStoreName, key: string) => {
      await run(store, 'readwrite', (s) => s.delete(key));
    },
    clear: async (store: OfflineStoreName) => {
      await run(store, 'readwrite', (s) => s.clear());
    },
  };
}

/** Те саме в памʼяті: структуровані копії, як справжня IndexedDB (зміна обʼєкта ззовні не змінює сховище). */
export function createMemoryDb(): OfflineDb {
  const stores = new Map<OfflineStoreName, Map<string, unknown>>(STORE_NAMES.map((name) => [name, new Map()]));
  const of = (store: OfflineStoreName) => stores.get(store) as Map<string, unknown>;
  return {
    getAll: <T extends Keyed>(store: OfflineStoreName) => Promise.resolve([...of(store).values()].map((v) => structuredClone(v) as T)),
    get: <T extends Keyed>(store: OfflineStoreName, key: string) => {
      const value = of(store).get(key);
      return Promise.resolve(value === undefined ? undefined : (structuredClone(value) as T));
    },
    put: <T extends Keyed>(store: OfflineStoreName, value: T) => {
      of(store).set(value.key, structuredClone(value));
      return Promise.resolve();
    },
    delete: (store: OfflineStoreName, key: string) => {
      of(store).delete(key);
      return Promise.resolve();
    },
    clear: (store: OfflineStoreName) => {
      of(store).clear();
      return Promise.resolve();
    },
  };
}

let shared: OfflineDb | null = null;

/** Сховище застосунку: IndexedDB, якщо вона є, інакше памʼять. */
export function offlineDb(): OfflineDb {
  if (shared) return shared;
  const factory = typeof indexedDB === 'undefined' ? null : indexedDB;
  shared = factory ? createIndexedDb(factory) : createMemoryDb();
  return shared;
}

/** Лише для тестів: підставити сховище (наприклад, свіжу fake-indexeddb) або скинути до типового. */
export function setOfflineDbForTests(db: OfflineDb | null): void {
  shared = db;
}
