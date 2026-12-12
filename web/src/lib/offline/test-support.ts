/**
 * Спільне для тестів офлайн-черги: свіжа fake-indexeddb на кожен тест і маленький «сервер» пакетів журналу, що
 * поводиться як core: `opId` памʼятається (повтор — DUPLICATE), `baseVersion` перевіряється (CONFLICT), кожна
 * застосована дія — один рядок аудиту.
 */
import { IDBFactory } from 'fake-indexeddb';
import type {
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookEntryOpResult,
  Uuid,
} from '@/api/types';
import { createIndexedDb, setOfflineDbForTests, type OfflineDb } from './db';

/** Нова порожня IndexedDB (і фабрика — щоб «перезавантажити сторінку» новим зʼєднанням до тих самих даних). */
export function freshOfflineDb(): { db: OfflineDb; factory: IDBFactory } {
  const factory = new IDBFactory();
  const db = createIndexedDb(factory);
  setOfflineDbForTests(db);
  return { db, factory };
}

export const MARK_IDS: Record<string, Uuid> = { н: 'mark-n', в: 'mark-v' };
const CODES = Object.fromEntries(Object.entries(MARK_IDS).map(([code, id]) => [id, code])) as Record<Uuid, string>;

export const markCodeOf = (entry: GradebookEntryDto | null): string | null => (entry?.markId ? (CODES[entry.markId] ?? null) : null);

export interface FakeJournalServer {
  post: (gradebookId: Uuid, body: GradebookEntryBatchRequest) => Promise<GradebookEntryBatchResponse>;
  entries: Map<string, GradebookEntryDto>;
  /** Рядки аудиту: по одному на застосовану дію. */
  audit: Array<{ opId: Uuid; columnId: Uuid; studentId: Uuid; markCode: string | null }>;
  requests: GradebookEntryBatchRequest[];
  /** Що зробити з наступним запитом: застосувати, але «загубити» відповідь, чи відповісти помилкою. */
  failNext: (mode: 'lose-response' | Error) => void;
  /** Змінити клітинку «іншим викладачем» (для конфлікту). */
  setEntry: (columnId: Uuid, studentId: Uuid, markCode: string | null) => GradebookEntryDto;
}

export function fakeJournalServer(): FakeJournalServer {
  const entries = new Map<string, GradebookEntryDto>();
  const applied = new Map<Uuid, GradebookEntryOpResult>();
  const audit: FakeJournalServer['audit'] = [];
  const requests: GradebookEntryBatchRequest[] = [];
  let revision = 1;
  let failure: 'lose-response' | Error | null = null;

  const write = (columnId: Uuid, studentId: Uuid, markCode: string | null): GradebookEntryDto => {
    const key = `${columnId}:${studentId}`;
    const current = entries.get(key);
    const entry: GradebookEntryDto = {
      id: current?.id ?? `entry-${key}`,
      columnId,
      studentId,
      grade: null,
      markId: markCode ? (MARK_IDS[markCode] ?? null) : null,
      comment: null,
      labelId: null,
      overrideReason: null,
      version: current ? current.version + 1 : 0,
      updatedAt: '2026-11-30T08:05:00Z',
      updatedBy: 'Кренцін М. Д.',
    };
    entries.set(key, entry);
    return entry;
  };

  const handle = (body: GradebookEntryBatchRequest): GradebookEntryBatchResponse => {
    const results: GradebookEntryOpResult[] = [];
    let changed = false;
    for (const op of body.ops) {
      const earlier = applied.get(op.opId);
      if (earlier) {
        results.push({ opId: op.opId, status: 'DUPLICATE', entry: earlier.entry ?? null });
        continue;
      }
      const current = entries.get(`${op.columnId}:${op.studentId}`) ?? null;
      if ((op.baseVersion ?? null) !== (current?.version ?? null)) {
        results.push({ opId: op.opId, status: 'CONFLICT', current, problem: { code: 'ENTRY_CHANGED', detail: 'Клітинку вже змінив хтось інший.' } });
        continue;
      }
      if (op.markCode && !MARK_IDS[op.markCode]) {
        results.push({ opId: op.opId, status: 'REJECTED', problem: { code: 'MARK_UNKNOWN', detail: `Позначки «${op.markCode}» немає в довіднику.` } });
        continue;
      }
      const entry = write(op.columnId, op.studentId, op.markCode ?? null);
      const result: GradebookEntryOpResult = { opId: op.opId, status: 'APPLIED', entry };
      applied.set(op.opId, result);
      results.push(result);
      audit.push({ opId: op.opId, columnId: op.columnId, studentId: op.studentId, markCode: op.markCode ?? null });
      changed = true;
    }
    if (changed) revision += 1;
    return { revision, results };
  };

  return {
    entries,
    audit,
    requests,
    post: (_gradebookId, body) => {
      requests.push(structuredClone(body));
      const mode = failure;
      failure = null;
      if (mode instanceof Error) return Promise.reject(mode);
      const response = handle(body);
      if (mode === 'lose-response') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(response);
    },
    failNext: (mode) => {
      failure = mode;
    },
    setEntry: (columnId, studentId, markCode) => write(columnId, studentId, markCode),
  };
}
