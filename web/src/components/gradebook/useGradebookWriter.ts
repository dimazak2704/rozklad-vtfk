/**
 * Запис клітинок журналу з сітки (PHASE-1-JOURNAL §5, §7, §11.11): оптимістично, по черзі, з відкатом і скасуванням.
 *
 * - Набране видно одразу: значення лягає «накладкою» поверх кешу журналу (кеш тримає лише підтверджене сервером).
 * - Пакети йдуть по одному: версію клітинки (`baseVersion`) беремо з кешу в момент відправлення, тож дві швидкі
 *   правки тієї самої клітинки не конфліктують самі з собою.
 * - Кожна дія — один атомарний пакет: або всі клітинки записано, або жодної. Відмова (422 з `results`) прибирає
 *   накладку — це і є відкат; конфлікти версій показує `conflict` (обидва значення), відмови — `rejected`.
 * - Вдала дія стає кроком стеку скасування (edit-history): Ctrl+Z пише значення «до» тим самим пакетом.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import { applyBatchResults, entriesByKey, entryKey, GRADEBOOK_BATCH_MAX_OPS, postGradebookBatch } from '@/api/gradebook';
import { isApiError } from '@/api/errors';
import { qk } from '@/api/queryKeys';
import type { GradebookDto, GradebookEntryDto, GradebookEntryOp, GradebookEntrySource, Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import {
  applyPatch,
  cellValueOf,
  markByCode,
  sameValue,
  valueText,
  type CellChange,
  type CellPatch,
  type CellValue,
} from './editing';
import {
  commitRedo,
  commitUndo,
  dropStep,
  EMPTY_HISTORY,
  pushStep,
  redoChanges,
  undoChanges,
  type CellEdit,
  type EditHistory,
} from './edit-history';

export type WriteKind = 'edit' | 'undo' | 'redo';

export interface WriteOptions {
  /** Підпис кроку скасування: «Вставлено 12 клітинок». */
  label: string;
  source?: GradebookEntrySource;
  kind?: WriteKind;
  /** Для скасування й повтору: який крок стеку переноситься після вдалого запису. */
  stepId?: number;
  /** Свідомо перезаписати: версія, яку бачили (з конфлікту), замість версії з кешу. */
  baseVersions?: ReadonlyMap<string, number | null>;
}

/** Клітинку тим часом змінив хтось інший: моє значення й те, що зараз на сервері. */
export interface CellConflict {
  key: string;
  columnId: Uuid;
  studentId: Uuid;
  mine: CellValue | null;
  current: GradebookEntryDto | null;
}

/** Сервер не прийняв значення клітинки (шкала, позначка, пара ще не почалась…). */
export interface CellRejection {
  key: string;
  columnId: Uuid;
  studentId: Uuid;
  text: string;
  detail: string;
}

/** Дія, яку сервер повернув через конфлікт: її можна записати знову — моїми значеннями чи без спірних клітинок. */
export interface FailedWrite {
  changes: CellChange[];
  options: WriteOptions;
  conflicts: CellConflict[];
}

export interface RejectedWrite {
  label: string;
  rejections: CellRejection[];
  conflicts: CellConflict[];
}

export type WriteResult = 'ok' | 'failed' | 'skipped';

interface Pending {
  token: number;
  value: CellValue | null;
}

function toOp(change: CellChange, baseVersion: number | null): GradebookEntryOp {
  const base = { opId: crypto.randomUUID(), columnId: change.columnId, studentId: change.studentId, baseVersion };
  if (change.patch === null) return { ...base, clear: true };
  const op: GradebookEntryOp = { ...base };
  const patch: CellPatch = change.patch;
  if (patch.grade !== undefined) op.grade = patch.grade;
  if (patch.markCode !== undefined) op.markCode = patch.markCode;
  if (patch.comment !== undefined) op.comment = patch.comment;
  if (patch.labelId !== undefined) op.labelId = patch.labelId;
  return op;
}

/** Журнал з накладкою ще не підтверджених значень. */
export function withPending(gradebook: GradebookDto, pending: ReadonlyMap<string, Pending>): GradebookDto {
  if (pending.size === 0) return gradebook;
  const entries = entriesByKey(gradebook.entries);
  for (const [key, { value }] of pending) {
    const [columnId = '', studentId = ''] = key.split(':');
    if (value === null) {
      entries.delete(key);
      continue;
    }
    const current = entries.get(key);
    entries.set(key, {
      id: current?.id ?? `pending:${key}`,
      columnId,
      studentId,
      grade: value.grade,
      markId: value.markCode ? (markByCode(gradebook.marks, value.markCode)?.id ?? null) : null,
      comment: value.comment,
      labelId: value.labelId,
      overrideReason: current?.overrideReason ?? null,
      version: current?.version ?? -1,
      updatedAt: current?.updatedAt ?? new Date().toISOString(),
      updatedBy: null,
    });
  }
  return { ...gradebook, entries: [...entries.values()] };
}

export function useGradebookWriter(gradebookId: Uuid | undefined, data: GradebookDto | undefined) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Map<string, Pending>>(() => new Map());
  const [history, setHistory] = useState<EditHistory>(EMPTY_HISTORY);
  const [conflict, setConflict] = useState<FailedWrite | null>(null);
  const [rejected, setRejected] = useState<RejectedWrite | null>(null);
  /** Причина змін адміністратора (аудит її зберігає); питаємо один раз на відкриту сторінку. */
  const [reason, setReason] = useState<string | null>(null);
  /** Що чекає на причину: запис клітинок або інша зміна журналу (стовпець, мітка студента). */
  const [reasonRequest, setReasonRequest] = useState<
    { changes: CellChange[]; options: WriteOptions } | { run: (reason: string) => void } | null
  >(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const tokens = useRef(0);
  const reasonRef = useRef<string | null>(null);

  const view = useMemo(() => (data ? withPending(data, pending) : undefined), [data, pending]);

  const send = useCallback(
    async (changes: CellChange[], options: WriteOptions, token: number): Promise<WriteResult> => {
      const id = gradebookId as Uuid;
      const detailKey = qk.gradebook.detail(id);
      const confirmed = queryClient.getQueryData<GradebookDto>(detailKey);
      if (!confirmed) return 'failed';
      const marks = new Map(confirmed.marks.map((m) => [m.id, m]));
      const entries = entriesByKey(confirmed.entries);
      const ops = changes.map((change) => {
        const key = entryKey(change.columnId, change.studentId);
        const forced = options.baseVersions?.has(key) ? (options.baseVersions.get(key) ?? null) : undefined;
        return toOp(change, forced !== undefined ? forced : (entries.get(key)?.version ?? null));
      });
      const before = new Map(changes.map((c) => [entryKey(c.columnId, c.studentId), cellValueOf(entries.get(entryKey(c.columnId, c.studentId)), marks)]));
      const intended = (change: CellChange) => applyPatch(before.get(entryKey(change.columnId, change.studentId)) ?? null, change.patch);
      const dropOverlay = () =>
        setPending((previous) => {
          const next = new Map(previous);
          for (const change of changes) {
            const key = entryKey(change.columnId, change.studentId);
            if (next.get(key)?.token === token) next.delete(key);
          }
          return next;
        });

      try {
        const response = await postGradebookBatch(id, {
          atomic: true,
          source: options.source ?? 'GRID',
          reason: confirmed.writeNeedsReason ? reasonRef.current : null,
          ops,
        });
        const updated = queryClient.setQueryData<GradebookDto>(detailKey, (current) => (current ? applyBatchResults(current, response, ops) : current));
        dropOverlay();
        void queryClient.invalidateQueries({ queryKey: ['gradebook', 'history', id] });
        void queryClient.invalidateQueries({ queryKey: ['gradebook', 'list'] });
        const kind = options.kind ?? 'edit';
        if (kind === 'edit') {
          const after = entriesByKey(updated?.entries ?? []);
          const cells: CellEdit[] = changes.flatMap((change) => {
            const key = entryKey(change.columnId, change.studentId);
            const was = before.get(key) ?? null;
            const now = cellValueOf(after.get(key), marks);
            return sameValue(was, now) ? [] : [{ columnId: change.columnId, studentId: change.studentId, before: was, after: now }];
          });
          setHistory((previous) => pushStep(previous, options.label, cells));
        } else if (options.stepId !== undefined) {
          const stepId = options.stepId;
          setHistory((previous) => (kind === 'undo' ? commitUndo(previous, stepId) : commitRedo(previous, stepId)));
        }
        return 'ok';
      } catch (error) {
        dropOverlay();
        if (isApiError(error) && error.batchResults.length > 0) {
          const byOp = new Map(ops.map((op, index) => [op.opId, changes[index] as CellChange]));
          const conflicts: CellConflict[] = [];
          const rejections: CellRejection[] = [];
          for (const result of error.batchResults) {
            const change = byOp.get(result.opId);
            if (!change) continue;
            const key = entryKey(change.columnId, change.studentId);
            if (result.status === 'CONFLICT') {
              conflicts.push({ key, columnId: change.columnId, studentId: change.studentId, mine: intended(change), current: result.current ?? null });
            } else if (result.status === 'REJECTED') {
              rejections.push({
                key,
                columnId: change.columnId,
                studentId: change.studentId,
                text: valueText(intended(change)),
                detail: result.problem?.detail ?? 'Сервер не прийняв значення.',
              });
            }
          }
          if (rejections.length > 0) setRejected({ label: options.label, rejections, conflicts });
          else if (conflicts.length > 0) setConflict({ changes, options, conflicts });
          if (rejections.length === 0 && conflicts.length === 0) notify.error(error, 'Зміни не збережено');
        } else {
          notify.error(error, 'Зміни не збережено');
        }
        return 'failed';
      }
    },
    [gradebookId, queryClient],
  );

  const enqueue = useCallback(
    (changes: CellChange[], options: WriteOptions): Promise<WriteResult> => {
      if (!gradebookId || !data || changes.length === 0) return Promise.resolve('skipped');
      if (changes.length > GRADEBOOK_BATCH_MAX_OPS) {
        notify.warning(`За раз можна змінити не більше ${GRADEBOOK_BATCH_MAX_OPS} клітинок: виділіть менший діапазон.`);
        return Promise.resolve('skipped');
      }
      if (data.writeNeedsReason && !reasonRef.current) {
        setReasonRequest({ changes, options });
        return Promise.resolve('skipped');
      }
      tokens.current += 1;
      const token = tokens.current;
      const view = withPending(data, pending);
      const marks = new Map(view.marks.map((m) => [m.id, m]));
      const entries = entriesByKey(view.entries);
      // оптимістично: значення видно до відповіді сервера
      setPending((previous) => {
        const next = new Map(previous);
        for (const change of changes) {
          const key = entryKey(change.columnId, change.studentId);
          next.set(key, { token, value: applyPatch(cellValueOf(entries.get(key), marks), change.patch) });
        }
        return next;
      });
      const run = queue.current.then(() => send(changes, options, token));
      queue.current = run.catch(() => undefined);
      return run;
    },
    [gradebookId, data, pending, send],
  );

  const undo = useCallback(() => {
    const step = history.undo.at(-1);
    if (!step) return Promise.resolve<WriteResult>('skipped');
    return enqueue(undoChanges(step), { label: step.label, kind: 'undo', stepId: step.id });
  }, [history, enqueue]);

  const redo = useCallback(() => {
    const step = history.redo.at(-1);
    if (!step) return Promise.resolve<WriteResult>('skipped');
    return enqueue(redoChanges(step), { label: step.label, kind: 'redo', stepId: step.id });
  }, [history, enqueue]);

  /** Конфлікт: записати мої значення поверх (з версією, яку сервер щойно показав) чи залишити як у журналі. */
  const resolveConflict = useCallback(
    (keepMine: boolean) => {
      const failed = conflict;
      setConflict(null);
      if (!failed) return Promise.resolve<WriteResult>('skipped');
      const conflictKeys = new Set(failed.conflicts.map((c) => c.key));
      if (keepMine) {
        const baseVersions = new Map<string, number | null>(failed.options.baseVersions ?? []);
        for (const item of failed.conflicts) baseVersions.set(item.key, item.current?.version ?? null);
        return enqueue(failed.changes, { ...failed.options, baseVersions });
      }
      // свої значення в спірних клітинках відкинуто: скасувати чи повторити цей крок уже не вийде
      if (failed.options.stepId !== undefined) {
        const stepId = failed.options.stepId;
        setHistory((previous) => dropStep(previous, stepId));
      }
      const rest = failed.changes.filter((c) => !conflictKeys.has(entryKey(c.columnId, c.studentId)));
      return enqueue(rest, { ...failed.options, kind: 'edit', stepId: undefined });
    },
    [conflict, enqueue],
  );

  /** Причину введено: запамʼятати на сторінку й записати те, що чекало. */
  const provideReason = useCallback(
    (text: string | null) => {
      const request = reasonRequest;
      setReasonRequest(null);
      const trimmed = text?.trim() || null;
      if (!trimmed || !request) return Promise.resolve<WriteResult>('skipped');
      reasonRef.current = trimmed;
      setReason(trimmed);
      if ('run' in request) {
        request.run(trimmed);
        return Promise.resolve<WriteResult>('ok');
      }
      return enqueue(request.changes, request.options);
    },
    [reasonRequest, enqueue],
  );

  /**
   * Інша зміна журналу (стовпець, мітка студента): ADMIN робить її лише з причиною, як і запис клітинок. Без
   * причини спершу питає її, потім виконує `run`; іншим ролям `run` отримує null.
   */
  const withReason = useCallback(
    (run: (reason: string | null) => void) => {
      if (data?.writeNeedsReason && !reasonRef.current) setReasonRequest({ run });
      else run(data?.writeNeedsReason ? reasonRef.current : null);
    },
    [data?.writeNeedsReason],
  );

  const pendingKeys = useMemo(() => new Set(pending.keys()), [pending]);
  const failedKeys = useMemo(() => new Set(rejected?.rejections.map((r) => r.key) ?? []), [rejected]);

  return {
    view,
    pendingKeys,
    failedKeys,
    write: enqueue,
    undo,
    redo,
    canUndo: history.undo.length > 0,
    canRedo: history.redo.length > 0,
    undoLabel: history.undo.at(-1)?.label ?? null,
    redoLabel: history.redo.at(-1)?.label ?? null,
    conflict,
    resolveConflict,
    rejected,
    dismissRejected: () => setRejected(null),
    reason,
    reasonRequested: reasonRequest !== null,
    provideReason,
    withReason,
  };
}

export type GradebookWriter = ReturnType<typeof useGradebookWriter>;
