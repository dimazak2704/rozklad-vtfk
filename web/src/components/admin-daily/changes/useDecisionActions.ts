import { useCallback, useRef, useState } from 'react';
import {
  useCancelChange,
  useConfirmChange,
  useCreateChange,
  useCreateChangesBatch,
  useResendConfirmation,
  type ChangeOption,
} from '@/api/admin-daily';
import { api } from '@/api/client';
import { isApiError, onlyWarnings } from '@/api/errors';
import { qk } from '@/api/queryKeys';
import type { AbsenceDto, ChangeDto, CreateChangeRequest, ReasonCode, TeacherRef, Uuid } from '@/api/types';
import { notify } from '@/components/ui';
import { track, trackFinal } from '@/lib/undo/actions';
import { JournalBlockedError } from '@/lib/undo/errors';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { CANCEL_NEWS, changePlace } from '../format';
import type { TeacherLabel } from '../teacher-label';
import { useTeacherLabel } from '../useTeacherLabel';
import { manualTeacherRequest, optionKey, reasonForOption, requestForOption, type LessonEntry, type PickContext, type PlanChoice } from '../model';

/** Скільки часу вважати подію SSE «своєю» (щоб не показувати тост про власну дію вдруге). */
const OWN_ACTION_WINDOW_MS = 8_000;
/** Ключ ручного призначення в стані «призначаємо…». */
export const MANUAL_KEY = 'manual';
export const PLAN_KEY = 'plan';

export type DecisionBusy = 'resend' | 'confirm' | 'cancel';

/** Рішення, яке зараз зберігається або чекає своєї черги. */
interface DecisionJob {
  /** Пари, яких стосується запит: одна або всі з плану дня. */
  lessonIds: readonly Uuid[];
  absenceId: Uuid;
  /** Варіант (`optionKey`), `MANUAL_KEY` чи `PLAN_KEY`. */
  key: string;
  /** «3Ф, 4 пара» — щоб сказати, чого чекає наступне. */
  label: string;
}

/** Що саме зберігається для пари; `after` — чиє рішення збережеться перед ним (null — уже зберігаємо). */
export interface SavingDecision {
  key: string;
  after: string | null;
}
const DECISION_FORMS = ['рішення', 'рішення', 'рішень'] as const;

/** «4КІ2, 2 пара»: номер не відривається від слова, коли рядок у вузькому тості переноситься. */
function lessonLabel(entry: LessonEntry): string {
  const { lesson } = entry.item;
  return `${lesson.group.code}, ${lesson.pair}\u00a0пара`;
}

/**
 * Речення про рішення для тосту й журналу: пару запропоновано й чекаємо згоди (CONFIRM) чи призначено одразу
 * (інші режими). «Призначено Коваль — 4КІ1, 2 пара». Чи дійшло прохання, каже картка рішення: тут цього ще не знаємо.
 */
export function decidedMessage(created: ChangeDto, name: TeacherLabel): string {
  const where = changePlace(created);
  if (created.kind === 'CANCEL') return `Знято пару — ${where}`;
  const who = created.new.teacher ? name(created.new.teacher) : (created.new.discipline?.shortName ?? 'зміну');
  const what = created.kind === 'MERGE_SUBGROUPS' ? `${who} на обидві підгрупи` : who;
  if (created.status === 'PENDING_CONFIRMATION') return `Запропоновано ${what} — ${where}`;
  if (created.kind === 'SWAP') return `Перенесено пару — ${where}`;
  return `Призначено ${what} — ${where}`;
}

/** Хто вже дізнався про рішення поза системою: тоді скасування теж піде йому повідомленням. */
function sideEffect(created: readonly ChangeDto[]): string | undefined {
  const told = created.some((c) => c.status === 'PENDING_CONFIRMATION' || c.status === 'CONFIRMED' || c.approvalMode === 'NOTIFY');
  return told ? CANCEL_NEWS : undefined;
}

/** Чому рішення вже не скасувати з журналу: зміна пішла далі, ніж була після рішення. */
export function movedReason(change: Pick<ChangeDto, 'status'>): string {
  switch (change.status) {
    case 'CONFIRMED':
      return 'Викладач уже підтвердив — скасуйте рішення вручну.';
    case 'DECLINED':
      return 'Викладач уже відмовився — пара знову чекає рішення.';
    case 'APPLIED':
      return 'Заміну вже внесено в розпорядження.';
    case 'CANCELLED':
      return 'Рішення вже скасовано.';
    case 'DRAFT':
    case 'PENDING_CONFIRMATION':
      return 'Стан рішення змінився після вас. Перевірте пару й вирішіть вручну.';
  }
}

function conflictText(error: unknown): string | null {
  if (!isApiError(error)) return null;
  if (error.conflicts.length > 0) return error.conflicts.map((c) => c.message).join('; ');
  if (error.errors.length > 0) return error.errors.map((e) => e.message).join('; ');
  return null;
}

/** Диспетчер відмовився зберігати рішення з попередженнями: не помилка, просто нічого не створено. */
const DECLINED_WARNINGS = Symbol('declined-warnings');

/**
 * Створює рішення; на 409 лише з попередженнями (замала аудиторія, не той тип) питає диспетчера й, якщо він згоден,
 * надсилає ще раз з `acceptWarnings`. Жорсткі конфлікти й інші помилки летять далі як є.
 * `what` — про що питаємо: поки йшов запит, диспетчер міг відкрити вже іншу пару.
 */
async function createAcceptingWarnings<T>(what: string, attempt: (acceptWarnings: boolean) => Promise<T>): Promise<T | typeof DECLINED_WARNINGS> {
  try {
    return await attempt(false);
  } catch (error) {
    const warnings = onlyWarnings(error);
    if (!warnings) throw error;
    const ok = await confirm({
      title: 'Зберегти все одно?',
      description: warnings.map((warning) => warning.message).join('; '),
      objectName: what,
      confirmLabel: 'Зберегти все одно',
      cancelLabel: 'Обрати інше',
    });
    if (!ok) return DECLINED_WARNINGS;
    return attempt(true);
  }
}

export interface ReasonInput {
  code: ReasonCode;
  text: string;
}

/** Вибір у «Інший викладач…»: хто, яку дисципліну проведе (null — ту саму) і причина в розпорядженні. */
export interface ManualChoice {
  teacher: TeacherRef;
  disciplineId: Uuid | null;
  reason: ReasonInput;
}

function contextOf(entry: LessonEntry, reason: ReasonInput): PickContext {
  return {
    date: entry.item.date,
    lesson: entry.item.lesson,
    absenceId: entry.absence.id,
    reasonCode: reason.code,
    reasonText: reason.text.trim() || null,
  };
}

/**
 * Дії диспетчера над парою: виконати обраний варіант чи ручне призначення (з «Скасувати» в тості), план дня
 * однією транзакцією, нагадати, підтвердити, скасувати рішення. Запамʼятовує власні дії, щоб живі оновлення
 * не дублювали тости.
 */
export function useDecisionActions() {
  const name = useTeacherLabel();
  const create = useCreateChange();
  const createBatch = useCreateChangesBatch();
  const cancel = useCancelChange();
  const resend = useResendConfirmation();
  const confirmChange = useConfirmChange();
  // Рішення різних пар зберігаються по черзі: наступне чекає попереднього разом з відповіддю на його попередження.
  // Ref — щоб друге натискання того самого моменту (подвійний клік, Enter разом із кліком) уже бачило перше
  const [jobs, setJobs] = useState<readonly DecisionJob[]>([]);
  const jobsRef = useRef(jobs);
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  // які дії над якими змінами в дорозі: картка іншої пари не крутить чужий індикатор і не гасить його своїм завершенням
  const [busy, setBusy] = useState<ReadonlyMap<Uuid, DecisionBusy>>(() => new Map());
  const busyRef = useRef(new Set<Uuid>());
  const own = useRef(new Map<Uuid, number>());

  const markOwn = useCallback((id: Uuid) => {
    own.current.set(id, Date.now());
  }, []);

  /** Ставить збереження в чергу. Для пари, що вже зберігається, другого запиту не буде: false. */
  const enqueue = useCallback((job: DecisionJob, run: () => Promise<boolean>): Promise<boolean> => {
    if (jobsRef.current.some((other) => other.lessonIds.some((id) => job.lessonIds.includes(id)))) return Promise.resolve(false);
    const update = (next: readonly DecisionJob[]) => {
      jobsRef.current = next;
      setJobs(next);
    };
    update([...jobsRef.current, job]);
    const result = tail.current.then(run).finally(() => update(jobsRef.current.filter((other) => other !== job)));
    tail.current = result.catch(() => undefined);
    return result;
  }, []);

  /** Виконує дію над зміною, якщо над нею ще нічого не виконується. */
  const guard = useCallback(async (kind: DecisionBusy, changeId: Uuid, action: () => Promise<void>) => {
    if (busyRef.current.has(changeId)) return;
    busyRef.current.add(changeId);
    setBusy((prev) => new Map(prev).set(changeId, kind));
    try {
      await action();
    } finally {
      busyRef.current.delete(changeId);
      setBusy((prev) => new Map([...prev].filter(([id]) => id !== changeId)));
    }
  }, []);

  const isOwn = useCallback((id: Uuid) => {
    const at = own.current.get(id);
    return at !== undefined && Date.now() - at < OWN_ACTION_WINDOW_MS;
  }, []);

  /**
   * Рішення — у журнал дій: «Скасувати» в тості чи Ctrl+Z скасовують створені зміни (пари знову чекають
   * рішення). Лише поки зміни не внесено в опубліковане розпорядження — далі сервер відповість 422, і
   * журнал так і скаже. Повтору немає: він надіслав би викладачу друге повідомлення.
   */
  const offerUndo = useCallback(
    (message: string, created: readonly ChangeDto[]) => {
      track({
        label: message,
        note: sideEffect(created),
        invalidate: [qk.admin.all],
        undo: async () => {
          // спершу свіжий стан: якщо викладач уже відповів чи зміну внесли в розпорядження,
          // наосліп не скасовуємо — це робиться вручну, з підтвердженням
          const fresh = await Promise.all(created.map((change) => api.get<ChangeDto>(`/admin/changes/${change.id}`)));
          const moved = fresh.find((change, index) => change.status !== created[index]?.status);
          if (moved) throw new JournalBlockedError(movedReason(moved), 'stale');
          for (const change of created) {
            markOwn(change.id);
            await cancel.mutateAsync(change.id);
          }
        },
      });
    },
    [cancel, markOwn],
  );

  /** Створює одну зміну; true — створено (діалог можна закрити). */
  const submit = useCallback(
    (key: string, body: CreateChangeRequest | null, entry: LessonEntry, reason: ReasonInput): Promise<boolean> => {
      if (!body) {
        notify.error('Сервер не передав усіх даних для цього варіанта. Оновіть сторінку або оберіть інший.');
        return Promise.resolve(false);
      }
      if (reason.code === 'OTHER' && !reason.text.trim()) {
        notify.error('Для причини «Інше» коротко вкажіть її текст — він піде в колонку розпорядження.');
        return Promise.resolve(false);
      }
      const label = lessonLabel(entry);
      return enqueue({ lessonIds: [entry.item.lesson.id], absenceId: entry.absence.id, key, label }, async () => {
        try {
          // створення не позначаємо «своїм»: відповідь викладача на цю заміну має показатися тостом
          const created = await createAcceptingWarnings(label, (acceptWarnings) =>
            create.mutateAsync(acceptWarnings ? { ...body, acceptWarnings } : body),
          );
          if (created === DECLINED_WARNINGS) return false;
          offerUndo(decidedMessage(created, name), [created]);
          return true;
        } catch (error) {
          const conflicts = conflictText(error);
          if (conflicts && isApiError(error) && error.status === 409) {
            notify.error(`Цей варіант уже недоступний — ${label}`, undefined, { description: conflicts });
          } else {
            notify.error(error, `Не вдалося застосувати варіант — ${label}`);
          }
          return false;
        }
      });
    },
    [create, enqueue, name, offerUndo],
  );

  const pick = useCallback(
    (option: ChangeOption, entry: LessonEntry, reason: ReasonInput) =>
      submit(optionKey(option), requestForOption(option, contextOf(entry, reason)), entry, reason),
    [submit],
  );

  /** «Інший викладач…» (ручний виняток): та сама дисципліна чи своя дисципліна групи замінника («Зв.зам.»). */
  const assignManual = useCallback(
    (choice: ManualChoice, entry: LessonEntry) =>
      submit(MANUAL_KEY, manualTeacherRequest(choice.teacher.id, contextOf(entry, choice.reason), choice.disciplineId), entry, choice.reason),
    [submit],
  );

  /**
   * План дня: усі обрані рішення однією транзакцією (будь-який конфлікт — не створено нічого).
   * Причина кожної пари — за видом варіанта (DOMAIN §7), бо окремого вибору причини в плані немає.
   */
  const applyPlan = useCallback(
    (choices: readonly PlanChoice[], absence: AbsenceDto, date: string): Promise<boolean> => {
      const bodies = choices.map((choice) =>
        requestForOption(choice.option, {
          date,
          lesson: choice.lesson,
          absenceId: absence.id,
          reasonCode: reasonForOption(choice.option.kind, absence.reasonCategory),
          reasonText: null,
        }),
      );
      if (bodies.length === 0 || bodies.some((body) => body === null)) {
        notify.error('Сервер не передав усіх даних для плану. Оновіть сторінку й спробуйте ще раз.');
        return Promise.resolve(false);
      }
      const lessonIds = choices.map((choice) => choice.lesson.id);
      if (jobsRef.current.some((job) => job.lessonIds.some((id) => lessonIds.includes(id)))) {
        notify.error('Рішення для однієї з цих пар ще зберігається. Спробуйте за мить.');
        return Promise.resolve(false);
      }
      const label = `план дня — ${name(absence.teacher)}`;
      return enqueue({ lessonIds, absenceId: absence.id, key: PLAN_KEY, label }, async () => {
        try {
          // попередження плану приймаємо разом: рядки, у яких їх немає, від прапорця не змінюються
          const created = await createAcceptingWarnings(`План дня — ${name(absence.teacher)}`, (acceptWarnings) =>
            createBatch.mutateAsync({
              changes: (bodies as CreateChangeRequest[]).map((body) => (acceptWarnings ? { ...body, acceptWarnings } : body)),
            }),
          );
          if (created === DECLINED_WARNINGS) return false;
          const pending = created.filter((c) => c.status === 'PENDING_CONFIRMATION').length;
          const decided = countLabel(created.length, DECISION_FORMS);
          const message = pending > 0 ? `Застосовано план: ${decided}, чекають згоди: ${pending}` : `Застосовано план: ${decided}`;
          offerUndo(message, created);
          return true;
        } catch (error) {
          const details = conflictText(error);
          if (details) notify.error('План не застосовано — нічого не змінено', undefined, { description: details });
          else notify.error(error, 'План не застосовано — нічого не змінено');
          return false;
        }
      });
    },
    [createBatch, enqueue, name, offerUndo],
  );

  const run = useCallback(
    (kind: 'resend' | 'confirm', change: ChangeDto) =>
      guard(kind, change.id, async () => {
        markOwn(change.id);
        try {
          if (kind === 'resend') {
            await resend.mutateAsync(change.id);
            notify.success(`Нагадування надіслано: ${change.new.teacher ? name(change.new.teacher) : 'викладачу'}`);
            trackFinal(
              `Надіслано нагадування: ${change.new.teacher ? name(change.new.teacher) : 'викладачу'}`,
              'Надіслане нагадування не відкликається',
            );
          } else {
            await confirmChange.mutateAsync(change.id);
            notify.success(`Заміну підтверджено: ${change.new.teacher ? name(change.new.teacher) : change.group.code}`);
            trackFinal(`Підтверджено заміну: ${change.new.teacher ? name(change.new.teacher) : change.group.code}`, 'Підтвердження не скасовується');
          }
        } catch (error) {
          notify.error(error, kind === 'resend' ? 'Не вдалося надіслати нагадування' : 'Не вдалося підтвердити заміну');
        }
      }),
    [confirmChange, guard, markOwn, name, resend],
  );

  const cancelDecision = useCallback(
    async (change: ChangeDto, entry: LessonEntry) => {
      const teacher = change.new.teacher ? name(change.new.teacher) : null;
      // рішення після публікації: без нього діє те, що в розпорядженні, а не «знову без рішення»
      const published = Boolean(entry.replaced?.length);
      const after = published ? 'Лишиться рішення з опублікованого розпорядження.' : 'Пара знову чекатиме рішення.';
      const ok = await confirm({
        title: 'Скасувати рішення?',
        description:
          change.status === 'PENDING_CONFIRMATION' || change.status === 'CONFIRMED'
            ? `${after} ${CANCEL_NEWS}`
            : after,
        objectName: `${lessonLabel(entry)}${teacher ? ` — ${teacher}` : ''}`,
        confirmLabel: 'Скасувати рішення',
        cancelLabel: 'Залишити',
        tone: 'danger',
      });
      if (!ok) return;
      await guard('cancel', change.id, async () => {
        markOwn(change.id);
        try {
          await cancel.mutateAsync(change.id);
          notify.info(`Рішення скасовано: ${lessonLabel(entry)} ${published ? 'лишається як у розпорядженні' : 'знову без рішення'}`);
          trackFinal(`Скасовано рішення — ${lessonLabel(entry)}${teacher ? `, ${teacher}` : ''}`, 'Скасоване рішення не повертається: оберіть варіант знову');
        } catch (error) {
          notify.error(error, 'Не вдалося скасувати рішення');
        }
      });
    },
    [cancel, guard, markOwn, name],
  );

  return {
    pick,
    assignManual,
    applyPlan,
    /** Що зараз зберігається для цієї пари (null — нічого: чужі збереження її не стосуються). */
    savingFor: (lessonId: Uuid | null | undefined): SavingDecision | null => {
      const index = jobs.findIndex((job) => job.lessonIds.some((id) => id === lessonId));
      const job = jobs[index];
      return job ? { key: job.key, after: index > 0 ? (jobs[0]?.label ?? null) : null } : null;
    },
    /** Чи зберігається план дня цієї відсутності. */
    savingPlan: (absenceId: Uuid | null | undefined): boolean => jobs.some((job) => job.key === PLAN_KEY && job.absenceId === absenceId),
    /** Дія, що зараз виконується над цією зміною (null — жодної чи над іншою). */
    busyFor: (changeId: Uuid | null | undefined): DecisionBusy | null => (changeId ? (busy.get(changeId) ?? null) : null),
    resend: (change: ChangeDto) => void run('resend', change),
    confirm: (change: ChangeDto) => void run('confirm', change),
    cancelDecision: (change: ChangeDto, entry: LessonEntry) => void cancelDecision(change, entry),
    isOwn,
  };
}
