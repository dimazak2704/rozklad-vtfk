/**
 * Рядок замін → заняття з розкладу групи, щоб показати ту саму картку деталей, що й клітинка розкладу.
 * Рядок розпорядження — лише текст (коротка назва, «Прізвище І.Б.», номер аудиторії) без id, тож картку
 * будуємо не з нього, а знаходимо саме заняття того дня в розкладі групи. Без React — для тестів.
 */
import type { ChangeView, DayDto, IsoDate, LessonView, LessonViewKind, OrderRowType, ScheduleDto } from '@/api/types';
import { changePairs, type LessonSpan } from '@/lib/change-pairs';
import { sameTeacher } from './changes-filter';

/**
 * Якими заняттями розклад показує рядок кожного типу, від найточнішого. Перенесення друкується заміною, вичитана
 * дисципліна — заміною іншою (або скасуванням), обʼєднання підгруп — заміною в одній із них.
 */
const LESSON_KINDS: Record<OrderRowType, readonly LessonViewKind[]> = {
  REPLACEMENT: ['SUBSTITUTED', 'MOVED'],
  CANCELLATION: ['CANCELLED'],
  ADDITIONAL: ['ADDITIONAL'],
  BLOCK: ['BLOCK'],
  FINISHED: ['SUBSTITUTED', 'CANCELLED'],
  AS_SCHEDULED: ['REGULAR'],
  ROOM_CHANGE: ['ROOM_CHANGED'],
  MERGE_SUBGROUPS: ['SUBSTITUTED'],
};

/** Перша пара рядка: «2» → 2, блок «1-4» → 1; без числа — null. */
export function changePair(label: string | null | undefined): number | null {
  const match = /\d+/.exec(label ?? '');
  return match ? Number(match[0]) : null;
}

/** Остання пара рядка: «3-4» → 4, «2» → 2; без числа — null. */
export function changeLastPair(label: string | null | undefined): number | null {
  const numbers = (label ?? '').match(/\d+/g);
  return numbers ? Number(numbers[numbers.length - 1]) : null;
}

/** «2 пара», а «3-4» з розпорядження — «3–4 пари», як у картці деталей. Інший текст лишається, як надруковано. */
export function changePairsText(label: string): string {
  const range = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(label);
  return range ? changePairs({ pairFrom: Number(range[1]), pairTo: Number(range[2]) }) : `${label} пара`;
}

/** «1 підгрупа» → 1; без позначки — уся група (0). */
export function changeSubgroup(note: string | null | undefined): number {
  const match = /^\s*(\d+)/.exec(note ?? '');
  return match ? Number(match[1]) : 0;
}

/** Заняття дати з розкладу групи (тиждень приходить одним запитом). */
export function lessonsOn(schedule: ScheduleDto | undefined, date: IsoDate): readonly LessonView[] {
  return schedule?.days.find((day: DayDto) => day.date === date)?.lessons ?? [];
}

/** Надрукований текст і його частини: рядок обʼєднаних підгруп пише «Прокопчук/Харченко», «304/309». */
function variants(text: string | null | undefined): string[] {
  const whole = text?.trim();
  if (!whole) return [];
  const parts = whole.split('/').map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? [whole, ...parts] : [whole];
}

/** Позначка «(п.)», яку розпорядження додає до прізвища викладача в рядку однієї підгрупи. */
const ONE_SUBGROUP_MARK = /\s*\(п\.\)\s*$/;

/** Викладач без позначки підгрупи «(п.)». */
function bareTeacher(teacher: string): string {
  return teacher.replace(ONE_SUBGROUP_MARK, '').trim();
}

function sameDiscipline(text: string | null | undefined, lesson: LessonView): boolean {
  const names = [lesson.discipline.shortName, lesson.discipline.name].map((value) => value?.trim().toLowerCase());
  return variants(text).some((name) => names.includes(name.toLowerCase()));
}

function sameLessonTeacher(text: string | null | undefined, lesson: LessonView): boolean {
  const teacher = lesson.teacher;
  if (!teacher) return false;
  return variants(text).some((value) => sameTeacher(bareTeacher(value), teacher.displayName) || sameTeacher(bareTeacher(value), teacher.shortName));
}

interface Match {
  lesson: LessonView;
  /** Вид заняття відносно типу рядка (32 — найточніший) плюс збіг підгрупи й надрукованого тексту. */
  score: number;
}

function match(item: ChangeView, lesson: LessonView, pair: number, subgroup: number): Match | null {
  const movedAway = item.rowType === 'CANCELLATION' && lesson.kind === 'MOVED' && lesson.original?.pair === pair && lesson.pair !== pair;
  if (lesson.pair !== pair && !movedAway) return null;
  if (subgroup > 0 && lesson.subgroup !== 0 && lesson.subgroup !== subgroup) return null;
  // що рядок називає: скасування й зміна аудиторії — заняття за розкладом, решта — нове; для перенесеної пари
  // надрукований текст — те саме заняття, лише на іншій парі
  const named = movedAway || item.rowType === 'CANCELLATION' || item.rowType === 'ROOM_CHANGE' ? item.from : item.to;
  const discipline = sameDiscipline(named.discipline, lesson);
  const teacher = sameLessonTeacher(named.teacher, lesson);
  const kind = LESSON_KINDS[item.rowType].indexOf(lesson.kind);
  let base = kind === 0 ? 32 : kind > 0 ? 24 : movedAway ? 16 : 0;
  // інший вид зміни на цій парі (заміну згодом скасували виправленням) — лише якщо надруковане збігається з ним:
  // розпорядження й живий розклад можуть розійтися, і тоді це інше рішення, а не цей рядок
  if (base === 0 && lesson.changeId !== null) {
    const either = discipline || teacher || sameDiscipline(item.from.discipline, lesson) || sameLessonTeacher(item.from.teacher, lesson);
    // виправлення повернуло пару до її аудиторії — вона знову звичайна, хоч і має зміну; рядок зміни аудиторії
    // без назви заняття порівняти ні з чим, а пара на цьому місці та сама
    const returned = item.rowType === 'ROOM_CHANGE' && !named.discipline && !named.teacher && lesson.kind === 'REGULAR';
    if (either || returned) base = 8;
  }
  if (base === 0) return null;
  const score = base + (subgroup === lesson.subgroup ? 2 : 0) + (discipline ? 1 : 0) + (teacher ? 1 : 0);
  return { lesson, score };
}

/**
 * Блок чи додаткові пари («3-4») — у розкладі окреме заняття на кожну пару; картка показує їх разом: `pairTo` і час
 * до кінця останньої. Беремо лише пари, що досі стоять у розкладі поспіль: решту могло скасувати виправлення.
 */
function stretched(item: ChangeView, lesson: LessonView, lessons: readonly LessonView[]): LessonSpan {
  const last = changeLastPair(item.pairLabel);
  if ((lesson.kind !== 'ADDITIONAL' && lesson.kind !== 'BLOCK') || lesson.kind !== item.rowType || last === null) return lesson;
  let end = lesson;
  for (let pair = lesson.pair + 1; pair <= last; pair += 1) {
    const next = lessons.find(
      (other) => other.kind === lesson.kind && other.pair === pair && other.subgroup === lesson.subgroup && other.changeId === lesson.changeId,
    );
    if (!next) break;
    end = next;
  }
  return end === lesson ? lesson : { ...lesson, pairTo: end.pair, endsAt: end.endsAt };
}

/**
 * Заняття розкладу, про які рядок: та сама пара (й підгрупа, якщо рядок про одну), вид заняття, що відповідає
 * типу рядка, а з кількох — те, чиї дисципліна й викладач збігаються з надрукованими. Скасування пари, яку
 * перенесли, веде до перенесеної пари: розклад показує її там, куди поставили («Перенесено · з 2-ї пари»).
 * Рядок без позначки підгрупи на парі, поділеній на підгрупи (розпорядження обʼєднує однакові рядки підгруп
 * в один, «Прокопчук/Харченко»), — заняття кожної підгрупи, за порядком. Звичайну пару без зміни рядок
 * не означає (крім «За розкладом»). Не знайшли — порожньо.
 */
export function changeLessons(item: ChangeView, lessons: readonly LessonView[]): LessonSpan[] {
  const pair = changePair(item.pairLabel);
  if (pair === null) return [];
  const subgroup = changeSubgroup(item.subgroupNote);
  const matches = lessons.map((lesson) => match(item, lesson, pair, subgroup)).filter((found): found is Match => found !== null);
  let best: Match | null = null;
  for (const found of matches) if (!best || found.score > best.score) best = found;
  if (!best) return [];
  // рядок однієї підгрупи: позначка «1 підгрупа» або «(п.)» біля викладача (у паперовому рядку без номера підгрупи)
  const oneSubgroup = subgroup !== 0 || [item.from.teacher, item.to.teacher].some((teacher) => ONE_SUBGROUP_MARK.test(teacher ?? ''));
  if (oneSubgroup || best.lesson.subgroup === 0) return [stretched(item, best.lesson, lessons)];

  // обʼєднаний рядок: заняття кожної підгрупи, що збігаються з рядком так само добре, як найкраще
  // (рядок без позначки, що називає лише одну з них, лишається про неї одну)
  const bySubgroup = new Map<number, LessonView>();
  for (const found of matches) {
    if (found.score === best.score && found.lesson.subgroup !== 0 && !bySubgroup.has(found.lesson.subgroup)) {
      bySubgroup.set(found.lesson.subgroup, found.lesson);
    }
  }
  return [...bySubgroup.entries()].sort(([a], [b]) => a - b).map(([, lesson]) => stretched(item, lesson, lessons));
}
