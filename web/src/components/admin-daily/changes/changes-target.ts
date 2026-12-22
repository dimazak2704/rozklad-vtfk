import type { AbsenceDto, ChangeDto, Uuid } from '@/api/types';
import { decisionsInRows, type LessonEntry } from '../model';
import { standaloneChanges } from './new-change';

/** Адресна ціль екрана «Заміни» з адреси: пара, відсутність чи зміна (з «Сьогодні», зі стрічки, від колеги). */
export interface TargetParams {
  lesson: string | null;
  absence: string | null;
  change: string | null;
}

export interface TargetData {
  entries: readonly LessonEntry[];
  absences: readonly AbsenceDto[];
  changesById: ReadonlyMap<Uuid, ChangeDto>;
  /** Дані періоду вже відомі: поки ні (їдуть чи не завантажилися), не знайдена ціль — ще не «вже немає». */
  ready: boolean;
}

/**
 * Що відкрити:
 * - `none` — адресної цілі немає: звичний вибір першої проблеми;
 * - `pending` — ціль є, дані ще їдуть чи не завантажилися: нічого не обрано, щоб не показати (і не дати надіслати) рішення чужої пари;
 * - `lesson` / `absence` — знайдено саме те, на що вказує адреса (`outdated` — зміна в тій самій адресі стосується
 *   іншої пари: відкриваємо пару, а про зміну кажемо, що посилання застаріло);
 * - `change` — зміна поза рядками відсутніх, видна в «Інших змінах»;
 * - `missing` — запису вже немає (скасовано, видалено, застаріле посилання): пояснення й дорога до дня, без підміни.
 */
export type ChangesTarget =
  | { kind: 'none' }
  | { kind: 'pending' }
  | { kind: 'lesson'; entry: LessonEntry; outdated?: true }
  | { kind: 'absence'; absence: AbsenceDto }
  | { kind: 'change'; change: ChangeDto }
  | { kind: 'missing'; what: 'lesson' | 'absence' | 'change'; change: ChangeDto | null };

/**
 * Одна пара може бути у двох відсутніх: у свого викладача і в замінника, який теж відсутній, — з тим самим рішенням.
 * Беремо рядок відсутнього з адреси, без нього — рядок замінника (він показує, що не так), далі — свій. Порядок
 * завантаження відсутностей на вибір не впливає.
 */
function pickEntry(matches: readonly LessonEntry[], absence: string | null): LessonEntry | null {
  const rank = (e: LessonEntry) => (e.absence.id === absence ? 0 : e.item.asSubstitute ? 1 : 2);
  return [...matches].sort((a, b) => rank(a) - rank(b) || a.absence.id.localeCompare(b.absence.id))[0] ?? null;
}

/** Чи про цю пару рядка рішення `changeId`: чинне, з розпорядження чи будь-яке між ними. */
function decides(entry: LessonEntry, changeId: Uuid): boolean {
  return entry.item.decision?.changeId === changeId || entry.change?.id === changeId || Boolean(entry.replaced?.some((change) => change.id === changeId));
}

/**
 * Пара, чиє рішення — ця зміна (і та, яку воно вже замінило після публікації). Перестановка й обʼєднання підгруп
 * вирішують одразу дві пари, тож спершу та, для якої зміну створено.
 */
export function entryOfDecision(
  entries: readonly LessonEntry[],
  change: Pick<ChangeDto, 'id' | 'originalLessonId'>,
  absence: string | null = null,
): LessonEntry | null {
  const matches = entries.filter((e) => decides(e, change.id));
  const own = matches.filter((e) => e.item.lesson.id === change.originalLessonId);
  return pickEntry(own.length > 0 ? own : matches, absence);
}

/** Пара зміни серед пар відсутніх: за рішенням пари або за вихідною парою тієї ж дати — лише за id, не за текстом. */
function entryOfChange(entries: readonly LessonEntry[], change: ChangeDto, absence: string | null): LessonEntry | null {
  const original = entries.filter((e) => e.item.lesson.id === change.originalLessonId && e.item.date === change.date);
  return entryOfDecision(entries, change, absence) ?? pickEntry(original, absence);
}

/** Чи стоїть ця пара в самій зміні: вихідна, переставлена чи приєднана. */
function isLessonOf(change: ChangeDto, lessonId: Uuid): boolean {
  return [change.originalLessonId, change.swapLessonId, change.joinLessonId].includes(lessonId);
}

/** Чи стосується зміна цієї пари: її вихідна, переставлена чи приєднана пара або та, яку вона вже вирішує (блок). */
function concerns(change: ChangeDto, entry: LessonEntry): boolean {
  return decides(entry, change.id) || isLessonOf(change, entry.item.lesson.id);
}

/** Зміну видно в «Інших змінах» (не в рядках відсутніх, не скасована й не відмова, яку вже вирішено) — туди й ведемо. */
function listed(change: ChangeDto, data: TargetData): boolean {
  return !decisionsInRows(data.entries).has(change.id) && standaloneChanges(data.changesById.values(), data.absences).some((other) => other.id === change.id);
}

/**
 * Знаходить адресну ціль лише за id із адреси. id пари, зміни й відсутності не взаємозамінні: пара шукається
 * серед пар (з урахуванням відсутності, якщо вона теж в адресі), зміна — серед змін, відсутність — серед відсутностей.
 */
export function resolveChangesTarget(params: TargetParams, data: TargetData): ChangesTarget {
  const { lesson, absence, change } = params;
  if (!lesson && !absence && !change) return { kind: 'none' };
  const knownChange = change ? (data.changesById.get(change) ?? null) : null;
  // знайдене показуємо й під час живого дозавантаження; не знайдене, поки дані ще їдуть, — ще не «немає»
  const notFound = (what: 'lesson' | 'absence' | 'change', known: ChangeDto | null): ChangesTarget =>
    data.ready ? { kind: 'missing', what, change: known } : { kind: 'pending' };

  if (lesson) {
    const entry = pickEntry(
      data.entries.filter((e) => e.item.lesson.id === lesson),
      absence,
    );
    if (entry) return knownChange && !concerns(knownChange, entry) ? { kind: 'lesson', entry, outdated: true } : { kind: 'lesson', entry };
    if (data.ready && knownChange) {
      // рішення з виправлення: його вихідна пара — та, яку поставило розпорядження, а в списку — пара з розкладу
      const decided = isLessonOf(knownChange, lesson) ? entryOfDecision(data.entries, knownChange, absence) : null;
      if (decided) return { kind: 'lesson', entry: decided };
      if (listed(knownChange, data)) return { kind: 'change', change: knownChange };
    }
    return notFound('lesson', knownChange);
  }
  if (change) {
    if (!knownChange) return notFound('change', null);
    const entry = entryOfChange(data.entries, knownChange, absence);
    if (entry) return { kind: 'lesson', entry };
    if (!data.ready) return { kind: 'pending' };
    if (listed(knownChange, data)) return { kind: 'change', change: knownChange };
    return notFound('change', knownChange);
  }
  const found = data.absences.find((a) => a.id === absence);
  return found ? { kind: 'absence', absence: found } : notFound('absence', null);
}

/** Адресна ціль сторінки: ці параметри скидаються разом, коли диспетчер сам обирає щось інше. */
export const TARGET_KEYS = ['lesson', 'absence', 'change'] as const;

export type MissingTarget = Extract<ChangesTarget, { kind: 'missing' }>;

/** Пара й зміна в адресі — про різне: показуємо пару й кажемо про це. */
export const OUTDATED_LINK_TEXT = 'Посилання застаріло: зміна з нього стосується іншої пари. Відкрито пару з посилання.';

/** Речення про те, чого вже немає: про скасовану зміну — прямо, про решту — що могло статися. */
export function missingTitle(target: Pick<MissingTarget, 'what' | 'change'>): string {
  if (target.change?.status === 'CANCELLED') return 'Цю зміну вже скасовано';
  if (target.change?.status === 'DECLINED') return 'Після цієї відмови вже є нове рішення';
  if (target.what === 'absence') return 'Цієї відсутності вже немає';
  return 'Цієї пари вже немає серед замін';
}

export function missingHint(target: Pick<MissingTarget, 'what' | 'change'>): string {
  if (target.change && target.change.absenceId === null) return 'Актуальні зміни дня — в «Інших змінах».';
  if (target.what === 'absence') return 'Її могли скасувати чи змінити дати. Інші відсутні — у списку відсутніх.';
  return 'Відсутність могли скасувати чи змінити, а посилання — застаріти. Інші пари дня — у списку відсутніх.';
}
