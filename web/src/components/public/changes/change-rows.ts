/** Рядок публічних змін як речення: що тепер, що було, і порядок рядків групи за парами. Без React — для тестів. */
import type { ChangeView, OrderRowType } from '@/api/types';
import { pairOrdinalAccusative, pairOrdinalGenitive } from '@/lib/ordinal';

/**
 * Слово, яке розпорядження друкує в колонці «було» для додаткової пари: це не заняття, а позначка, тож
 * «Замість: ДОДАТКОВО» не показуємо.
 */
const ADDITIONAL_PLACEHOLDER = 'ДОДАТКОВО';

/** Так само core друкує пару, яка в день блоку йде як завжди: назви заняття в такому рядку немає. */
const AS_SCHEDULED_PLACEHOLDER = 'ЗА РОЗКЛАДОМ';

/** Рядок не називає заняття (зміна аудиторії без знімка, пара поза блоком): пара та сама, що в розкладі. */
export const SCHEDULED_LESSON_TITLE = 'Пара за розкладом';

/**
 * Яким рядком показати зміну. Вичитана дисципліна для студента — це або інше заняття (заміна), або пари не буде;
 * що години вичитано, каже причина.
 */
export function shownRowType({ rowType, to }: Pick<ChangeView, 'rowType' | 'to'>): Exclude<OrderRowType, 'FINISHED'> {
  if (rowType !== 'FINISHED') return rowType;
  return to.discipline || to.teacher ? 'REPLACEMENT' : 'CANCELLATION';
}

function joined(discipline?: string | null, teacher?: string | null): string {
  return [discipline, teacher].filter(Boolean).join(', ');
}

/**
 * Пару всієї групи поділили на підгрупи: розпорядження друкує обох викладачів через «/» («Гарболінська І. В./Прокопчук
 * М. О.»), а ми підписуємо, хто яку підгрупу веде: «Гарболінська І. В. (1 п.) / Прокопчук М. О. (2 п.)». Рядок
 * обʼєднаних підгруп чи однієї підгрупи пишемо як є.
 */
export function splitTeacherText(item: Pick<ChangeView, 'rowType' | 'subgroupNote' | 'to'>): string | null {
  if (item.rowType !== 'REPLACEMENT' || item.subgroupNote) return null;
  const parts = (item.to.teacher ?? '').split('/').map((part) => part.trim());
  if (parts.length !== 2 || parts.some((part) => !part)) return null;
  return parts.map((teacher, index) => `${teacher} (${index + 1}\u00a0п.)`).join(' / ');
}

/** Дві непорожні частини через «/» («Крисак Л./Харченко О.»), інакше null. */
function subgroupParts(text: string | null | undefined): [string, string] | null {
  const parts = (text ?? '').split('/').map((part) => part.trim());
  return parts.length === 2 && parts.every(Boolean) ? (parts as [string, string]) : null;
}

/**
 * Рядок обʼєднаних підгруп (навпаки до поділу): пари обох підгруп заміняє одна пара всієї групи іншої дисципліни.
 * Розпорядження друкує ліворуч обох викладачів підгруп через «/» («Ін.мова | Крисак Л./Харченко О. → ТМС | Довгань»).
 */
export function isJoinRow(item: Pick<ChangeView, 'rowType' | 'subgroupNote' | 'from' | 'to'>): boolean {
  return item.rowType === 'REPLACEMENT' && !item.subgroupNote && subgroupParts(item.from.teacher) !== null && subgroupParts(item.to.teacher) === null;
}

export interface ChangeRowText {
  /** Головний рядок: нове заняття; для скасування, блоку й зміни аудиторії — те, що було в розкладі. */
  title: string;
  /** Що було замість (закреслено); null — нічого не замінили. */
  old: string | null;
  /** Стара аудиторія зміни аудиторії (закреслено перед новою); null — невідома чи та сама. */
  oldRoom: string | null;
}

export function changeRowText(item: ChangeView): ChangeRowText {
  const rowType = shownRowType(item);
  const printed = item.from.discipline?.trim().toUpperCase();
  const placeholder = rowType === 'ADDITIONAL' || printed === ADDITIONAL_PLACEHOLDER || printed === AS_SCHEDULED_PLACEHOLDER;
  // обʼєднані підгрупи: «Крисак Л. / Харченко О.» — з пробілами, як у поділі
  const fromTeacher = isJoinRow(item) ? (subgroupParts(item.from.teacher)?.join(' / ') ?? item.from.teacher) : item.from.teacher;
  const before = placeholder ? '' : joined(item.from.discipline, fromTeacher);
  const after = joined(item.to.discipline, splitTeacherText(item) ?? item.to.teacher);
  const cancelled = rowType === 'CANCELLATION';
  const roomChange = rowType === 'ROOM_CHANGE';
  const unnamed = roomChange || rowType === 'AS_SCHEDULED' ? SCHEDULED_LESSON_TITLE : '—';
  const title = (cancelled || roomChange || !after ? before : after) || unnamed;
  const old = !cancelled && !roomChange && after && before && before !== after ? before : null;
  const previous = roomChange ? item.previousRoom?.trim() : null;
  const oldRoom = previous && previous !== item.room?.trim() ? previous : null;
  return { title, old, oldRoom };
}

/** Викладач без позначки підгрупи «(п.)»: у скасуванні й заміні однієї підгрупи вона може стояти не скрізь. */
function bareTeacher(teacher: string | null | undefined): string {
  return (teacher ?? '').replace(/\s*\(п\.\)\s*$/, '').trim();
}

/**
 * Перенесена пара: розпорядження друкує її двома рядками — скасування там, звідки забрали, і заміну там,
 * куди поставили, з тим самим заняттям. Сторінка групи називає це «Перенесено · з 2-ї пари», тож тут
 * обидва рядки отримують ту саму підказку: «перенесено з 2-ї пари» і «перенесено на 1-шу пару».
 * Лише однозначні пари рядків (по одному скасуванню й заміні того самого заняття в межах групи).
 */
export function movedPairHints(items: readonly ChangeView[]): Map<ChangeView, string> {
  const hints = new Map<ChangeView, string>();
  const key = (discipline: string | null | undefined, teacher: string | null | undefined) =>
    discipline?.trim() && bareTeacher(teacher) ? `${discipline.trim()}|${bareTeacher(teacher)}|` : null;
  const single = (label: string) => (/^\d+$/.test(label.trim()) ? Number(label) : null);
  const cancellations = new Map<string, ChangeView[]>();
  const replacements = new Map<string, ChangeView[]>();
  for (const item of items) {
    const sub = item.subgroupNote ?? '';
    if (item.rowType === 'CANCELLATION') {
      const k = key(item.from.discipline, item.from.teacher);
      if (k) cancellations.set(k + sub, [...(cancellations.get(k + sub) ?? []), item]);
    } else if (item.rowType === 'REPLACEMENT') {
      const k = key(item.to.discipline, item.to.teacher);
      if (k) replacements.set(k + sub, [...(replacements.get(k + sub) ?? []), item]);
    }
  }
  for (const [k, cancelled] of cancellations) {
    const placed = replacements.get(k);
    if (cancelled.length !== 1 || placed?.length !== 1) continue;
    const [from, to] = [cancelled[0] as ChangeView, placed[0] as ChangeView];
    const [fromPair, toPair] = [single(from.pairLabel), single(to.pairLabel)];
    if (fromPair === null || toPair === null || fromPair === toPair) continue;
    hints.set(to, `перенесено з ${pairOrdinalGenitive(fromPair)} пари`);
    hints.set(from, `перенесено на ${pairOrdinalAccusative(toPair)} пару`);
  }
  return hints;
}

/** Перша пара рядка: «5» → 5, «1-4» → 1; без числа — у кінець. */
function firstNumber(label: string | null | undefined): number {
  const match = /\d+/.exec(label ?? '');
  return match ? Number(match[0]) : 999;
}

/**
 * Рядки групи за порядком пар (а в межах пари — уся група, потім підгрупи за номером). Розпорядження
 * друкує зміни аудиторій окремим розділом після замін, тож без сортування 1ВЕ читалася б «1, 2, 5, 4».
 * Сортування стабільне: рядки однієї пари лишаються в порядку документа.
 */
export function sortByPair(items: readonly ChangeView[]): ChangeView[] {
  return [...items].sort(
    (a, b) =>
      firstNumber(a.pairLabel) - firstNumber(b.pairLabel) ||
      (a.subgroupNote ? firstNumber(a.subgroupNote) : 0) - (b.subgroupNote ? firstNumber(b.subgroupNote) : 0),
  );
}
