/**
 * Відмітка пари поверх офлайн-черги (DEC-19): дотик одразу йде в IndexedDB, черга надсилається, коли є звʼязок
 * (повтор з паузою після збою, `force` — коли звʼязок повернувся), відповіді оновлюють пару, журнал у кеші й знімок.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  applyResultsToNow,
  attendanceKeys,
  postRollCallBatch,
  saveNowSnapshot,
  type JournalNowView,
  type NowStudentDto,
} from '@/api/attendance';
import { applyBatchResults } from '@/api/gradebook';
import { qk } from '@/api/queryKeys';
import type { GradebookDto, GradebookEntryBatchResponse, GradebookEntryDto, GradebookEntryOp, GradebookMarkDto, Uuid } from '@/api/types';
import { hasStoredSession, loadAuth } from '@/auth/session';
import {
  bindOfflineOwner,
  dropOp,
  enqueue,
  flushQueue,
  isFlushing,
  listOps,
  purgeExpired,
  purgeSnapshots,
  subscribeQueue,
  watchSessionEnd,
  type FlushDeps,
  type QueuedOp,
} from '@/lib/offline';

// ───────────────────────── Звʼязок ─────────────────────────

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

const onlineSnapshot = () => (typeof navigator === 'undefined' ? true : navigator.onLine);

/** Чи є звʼязок за браузером (`navigator.onLine` і події online/offline). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, onlineSnapshot, () => true);
}

// ───────────────────────── Кеш після пакета ─────────────────────────

/** Відповідь пакета: пари в кеші, знімки цих пар і журнал (якщо його вже відкривали). */
export function applyRollCallResults(
  queryClient: QueryClient,
  owner: string,
  gradebookId: Uuid,
  response: GradebookEntryBatchResponse,
  ops: readonly GradebookEntryOp[],
): void {
  for (const [queryKey, view] of queryClient.getQueriesData<JournalNowView>({ queryKey: attendanceKeys.nowAll })) {
    if (!view) continue;
    const next = applyResultsToNow(view, gradebookId, response, [...ops]);
    if (next === view) continue;
    queryClient.setQueryData(queryKey, next);
    const params = queryKey[3] as { columnId?: Uuid } | undefined;
    void saveNowSnapshot(owner, params?.columnId ?? null, next).catch(() => undefined);
  }
  queryClient.setQueryData<GradebookDto>(qk.gradebook.detail(gradebookId), (current) => (current ? applyBatchResults(current, response, [...ops]) : current));
  void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', gradebookId] });
  void queryClient.invalidateQueries({ queryKey: attendanceKeys.today(), exact: true });
}

/** Код позначки клітинки за довідником пари. */
export function markCodeResolver(marks: readonly GradebookMarkDto[]): (entry: GradebookEntryDto | null) => string | null {
  const byId = new Map(marks.map((mark) => [mark.id, mark.code]));
  return (entry) => (entry?.markId ? (byId.get(entry.markId) ?? null) : null);
}

// ───────────────────────── Хук ─────────────────────────

export interface UseRollCallOptions {
  owner: string | null;
  marks: readonly GradebookMarkDto[];
  /** Для тестів: інший відправник пакета. */
  post?: FlushDeps['post'];
}

export interface RollCall {
  ops: QueuedOp[];
  online: boolean;
  flushing: boolean;
  /** Хоч одна відмітка дійшла до сервера за цей візит (значок каже «Усе збережено»). */
  savedOnce: boolean;
  /** Поставити значення студентові (null — присутній). */
  setMark: (student: NowStudentDto, markCode: string | null) => Promise<void>;
  /** Надіслати чергу зараз (без паузи після збою). */
  sendNow: () => void;
  /** Конфлікт: залишити своє значення поверх того, що зараз на сервері. */
  keepMine: (op: QueuedOp) => Promise<void>;
  /** Конфлікт чи відмова: прийняти значення з журналу / прибрати відмітку. */
  discard: (op: QueuedOp) => Promise<void>;
}

/** Невелика пауза перед надсиланням: кілька швидких дотиків ідуть одним пакетом. */
const FLUSH_DEBOUNCE_MS = 400;

export function useRollCall({ owner, marks, post = postRollCallBatch }: UseRollCallOptions): RollCall {
  const queryClient = useQueryClient();
  const online = useOnline();
  const [ops, setOps] = useState<QueuedOp[]>([]);
  const [flushing, setFlushing] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const marksRef = useRef(marks);
  useEffect(() => {
    marksRef.current = marks;
  }, [marks]);

  // черга цього облікового запису: стерти чужу, прибрати застарілу, далі стежити за змінами (і з інших вкладок)
  useEffect(() => {
    if (!owner) return undefined;
    let alive = true;
    const refresh = () =>
      listOps(owner)
        .then((list) => alive && setOps(list))
        .catch(() => undefined);
    const unsubscribe = subscribeQueue(() => void refresh());
    void bindOfflineOwner(owner)
      .then(() => Promise.all([purgeExpired(), purgeSnapshots(owner)]))
      .catch(() => undefined)
      .finally(() => void refresh());
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [owner]);

  // вихід із системи стирає збережені імена студентів (DEC-19)
  useEffect(() => {
    if (!hasStoredSession()) return;
    loadAuth()
      .then((auth) => watchSessionEnd(auth.userManager))
      .catch(() => undefined);
  }, []);

  const flush = useCallback(
    (force: boolean) => {
      if (!owner) return;
      setFlushing(true);
      flushQueue({
        owner,
        post,
        force,
        markCodeOf: markCodeResolver(marksRef.current),
        isOnline: onlineSnapshot,
        onResults: (gradebookId, response, sent) => applyRollCallResults(queryClient, owner, gradebookId, response, sent),
      })
        .then((report) => {
          if (report.applied > 0) setSavedOnce(true);
        })
        .catch(() => undefined)
        .finally(() => setFlushing(isFlushing()));
    },
    [owner, post, queryClient],
  );

  // що чекає й уже можна: надіслати за мить; що чекає паузи після збою — у свій час
  useEffect(() => {
    if (!online) return undefined;
    const queued = ops.filter((op) => op.state === 'queued');
    if (queued.length === 0) return undefined;
    const earliest = Math.min(...queued.map((op) => op.nextAttemptAt));
    const timer = window.setTimeout(() => flush(false), Math.max(FLUSH_DEBOUNCE_MS, earliest - Date.now()));
    return () => window.clearTimeout(timer);
  }, [ops, online, flush]);

  // звʼязок повернувся: одразу все, без пауз
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) flush(true);
    wasOnline.current = online;
  }, [online, flush]);

  const setMark = useCallback(
    async (student: NowStudentDto, markCode: string | null) => {
      if (!owner) return;
      await enqueue({
        owner,
        gradebookId: student.gradebookId,
        columnId: student.columnId,
        studentId: student.student.id,
        base: { version: student.entry?.version ?? null, markCode: markCodeResolver(marksRef.current)(student.entry ?? null) },
        markCode,
        offline: !onlineSnapshot(),
      });
    },
    [owner],
  );

  const keepMine = useCallback(
    async (op: QueuedOp) => {
      if (!owner) return;
      const current = op.current ?? null;
      await enqueue({
        owner,
        gradebookId: op.gradebookId,
        columnId: op.columnId,
        studentId: op.studentId,
        base: { version: current?.version ?? null, markCode: markCodeResolver(marksRef.current)(current) },
        markCode: op.markCode,
        offline: !onlineSnapshot(),
      });
    },
    [owner],
  );

  const discard = useCallback((op: QueuedOp) => dropOp(op.key), []);
  const sendNow = useCallback(() => flush(true), [flush]);

  return useMemo(
    () => ({ ops, online, flushing, savedOnce, setMark, sendNow, keepMine, discard }),
    [ops, online, flushing, savedOnce, setMark, sendNow, keepMine, discard],
  );
}
