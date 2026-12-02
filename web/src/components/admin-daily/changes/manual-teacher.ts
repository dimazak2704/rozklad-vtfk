/**
 * Ручне «Інший викладач…» (DOMAIN §7, виняток): розділи списку за звʼязком викладача з парою і дисципліна,
 * яку він проведе. Викладач групи веде СВОЮ дисципліну групи («Зв.зам.»), як у «Нова зміна» → «Інший викладач»;
 * решта — дисципліну пари. Чисті функції — їх легко тестувати.
 */
import type { ChangeKind, DisciplineRef, LessonView, NotOfferedReason, TeacherAvailabilityDto, TeacherRelation, Uuid } from '@/api/types';

export const RELATION_ORDER: readonly TeacherRelation[] = ['GROUP', 'SAME_DISCIPLINE', 'OTHER'];

export interface ManualSection {
  relation: TeacherRelation;
  items: TeacherAvailabilityDto[];
}

/**
 * Розділи в порядку GROUP → SAME_DISCIPLINE → OTHER; усередині — порядок сервера (вільні першими, за абеткою).
 * Порожні розділи не показуємо. null — сервер не знає звʼязку (старіший core): тоді список без розділів.
 */
export function manualSections(items: readonly TeacherAvailabilityDto[]): ManualSection[] | null {
  if (items.length > 0 && items.every((item) => item.relation === undefined)) return null;
  return RELATION_ORDER.map((relation) => ({ relation, items: items.filter((item) => (item.relation ?? 'OTHER') === relation) })).filter(
    (section) => section.items.length > 0,
  );
}

type LessonContext = Pick<LessonView, 'group' | 'subgroup' | 'discipline'>;

/**
 * Заголовок розділу: «Ведуть у 4КІ3», «Ведуть НДЕКС в інших групах». Для пари підгрупи сюди йде й той, хто веде цю
 * дисципліну іншій підгрупі цієї ж групи (сервер: SAME_DISCIPLINE), тож «в інших групах і підгрупах».
 */
export function sectionTitle(relation: TeacherRelation, lesson: LessonContext): string {
  switch (relation) {
    case 'GROUP':
      return `Ведуть у ${lesson.group.code}${lesson.subgroup > 0 ? ` (${lesson.subgroup} п/г)` : ''}`;
    case 'SAME_DISCIPLINE':
      return `Ведуть ${lesson.discipline.shortName} в інших ${lesson.subgroup > 0 ? 'групах і підгрупах' : 'групах'}`;
    case 'OTHER':
      return 'Інші викладачі';
  }
}

type ChoiceItem = Pick<TeacherAvailabilityDto, 'relation' | 'groupDisciplines' | 'notOfferedReason' | 'cohortDisciplineIds'>;

/** Свої дисципліни викладача групи, крім дисципліни пари (їх він може провести замість неї). */
export function ownDisciplines(item: Pick<TeacherAvailabilityDto, 'relation' | 'groupDisciplines'>, lesson: Pick<LessonView, 'discipline'>): DisciplineRef[] {
  if (item.relation !== 'GROUP') return [];
  return (item.groupDisciplines ?? []).filter((discipline) => discipline.id !== lesson.discipline.id);
}

/**
 * Чи тримає своя дисципліна правило когорти H2 (пара всієї групи — неподілена, пара підгрупи — поділена). Сервер
 * каже це в `cohortDisciplineIds`; старіший core — лише загалом через `notOfferedReason`: SUBGROUPS_ONLY чи
 * WHOLE_GROUP_ONLY означають, що жодна своя не підходить, інакше вважаємо, що підходить.
 */
export function fitsCohort(item: ChoiceItem, disciplineId: Uuid): boolean {
  if (item.cohortDisciplineIds) return item.cohortDisciplineIds.includes(disciplineId);
  return item.notOfferedReason !== 'SUBGROUPS_ONLY' && item.notOfferedReason !== 'WHOLE_GROUP_ONLY';
}

export interface ManualDisciplineChoice {
  discipline: DisciplineRef;
  /** Своя дисципліна замінника (REPLACE_DISCIPLINE, «Зв.зам.»); false — та сама, що в пари. */
  own: boolean;
  /** Своя, але ламає когорту (поділена на всю групу чи неподілена на підгрупу): лише явним вибором. */
  cohortMismatch: boolean;
}

/**
 * Що може провести обраний: свої дисципліни групи, що тримають когорту, далі та сама, далі свої, що когорту
 * ламають (їх можна обрати лише свідомо). Не з групи — лише та сама.
 */
export function disciplineChoices(item: ChoiceItem, lesson: Pick<LessonView, 'discipline'>): ManualDisciplineChoice[] {
  const own = ownDisciplines(item, lesson).map((discipline) => ({ discipline, own: true, cohortMismatch: !fitsCohort(item, discipline.id) }));
  return [
    ...own.filter((choice) => !choice.cohortMismatch),
    { discipline: lesson.discipline, own: false, cohortMismatch: false },
    ...own.filter((choice) => choice.cohortMismatch),
  ];
}

/**
 * Дисципліна за замовчуванням: перша своя, що тримає когорту (так розпорядження отримає «Зв.зам.»), інакше та сама
 * (REPLACE_TEACHER): своя, що ламає когорту, ніколи не обирається мовчки.
 */
export function defaultDiscipline(item: ChoiceItem, lesson: Pick<LessonView, 'discipline'>): Uuid {
  return disciplineChoices(item, lesson)[0]?.discipline.id ?? lesson.discipline.id;
}

/** Підпис варіанта дисципліни: «Історія — своя дисципліна», «Англ. — веде лише підгрупі», «Ін.мова — та сама». */
export function disciplineChoiceLabel(choice: ManualDisciplineChoice, lesson: Pick<LessonView, 'subgroup'>): string {
  if (!choice.own) return `${choice.discipline.shortName} — та сама`;
  if (!choice.cohortMismatch) return `${choice.discipline.shortName} — своя дисципліна`;
  return `${choice.discipline.shortName} — ${lesson.subgroup > 0 ? 'веде всій групі, не підгрупі' : 'веде лише підгрупі'}`;
}

/** Вид зміни: своя дисципліна — REPLACE_DISCIPLINE, та сама — REPLACE_TEACHER. */
export function manualChangeKind(disciplineId: Uuid | null, lesson: Pick<LessonView, 'discipline'>): ChangeKind {
  return disciplineId && disciplineId !== lesson.discipline.id ? 'REPLACE_DISCIPLINE' : 'REPLACE_TEACHER';
}

/** Чому вільного викладача групи немає серед варіантів — словами. */
export function notOfferedText(reason: NotOfferedReason | null | undefined, lesson: LessonContext): string | null {
  if (!reason) return null;
  switch (reason) {
    case 'ONLY_THIS_DISCIPLINE':
      return `Не серед варіантів: веде групі лише ${lesson.discipline.shortName}`;
    case 'SUBGROUPS_ONLY':
      return 'Не серед варіантів: веде групі лише по підгрупах';
    case 'WHOLE_GROUP_ONLY':
      return 'Не серед варіантів: веде лише всій групі, не підгрупі';
  }
}
