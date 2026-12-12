import { describe, expect, it } from 'vitest';
import type { TeacherAvailabilityDto } from '@/api/types';
import { FIXTURE_LESSON, TEACHER_AVAILABILITY } from '@/mocks/fixtures/lesson-options';
import { manualTeacherRequest, type PickContext } from '../model';
import {
  defaultDiscipline,
  disciplineChoiceLabel,
  disciplineChoices,
  fitsCohort,
  manualChangeKind,
  manualSections,
  notOfferedText,
  ownDisciplines,
  sectionTitle,
} from './manual-teacher';

const lesson = FIXTURE_LESSON; // 1М, 1 п/г, Ін.мова
const byName = (shortName: string): TeacherAvailabilityDto => {
  const item = TEACHER_AVAILABILITY.find((i) => i.teacher.shortName === shortName);
  if (!item) throw new Error(shortName);
  return item;
};

describe('розділи ручного списку', () => {
  it('група → та сама дисципліна → решта; усередині — порядок сервера', () => {
    const sections = manualSections(TEACHER_AVAILABILITY);
    expect(sections?.map((s) => s.relation)).toEqual(['GROUP', 'SAME_DISCIPLINE', 'OTHER']);
    expect(sections?.[0]?.items.map((i) => i.teacher.shortName)).toEqual(['Балунь', 'Осадчук', 'Ганза', 'Стець']);
    expect(sections?.[2]?.items.map((i) => i.teacher.shortName)).toEqual(['Прокопчук', 'Охота О.', 'Яцуба']);
  });

  it('порожні розділи не показуються; без звʼязку (старіший core) — без розділів', () => {
    const others = TEACHER_AVAILABILITY.filter((i) => i.relation === 'OTHER');
    expect(manualSections(others)?.map((s) => s.relation)).toEqual(['OTHER']);
    const legacy = TEACHER_AVAILABILITY.map(({ teacher, status, detail }) => ({ teacher, status, detail }));
    expect(manualSections(legacy)).toBeNull();
    expect(manualSections([])).toEqual([]);
  });

  it('заголовки називають групу (з підгрупою) і дисципліну пари', () => {
    expect(sectionTitle('GROUP', lesson)).toBe('Ведуть у 1М (1 п/г)');
    expect(sectionTitle('GROUP', { ...lesson, subgroup: 0 })).toBe('Ведуть у 1М');
    // пара підгрупи: сюди йде й той, хто веде цю дисципліну іншій підгрупі цієї ж групи
    expect(sectionTitle('SAME_DISCIPLINE', lesson)).toBe('Ведуть Ін.мова в інших групах і підгрупах');
    expect(sectionTitle('SAME_DISCIPLINE', { ...lesson, subgroup: 0 })).toBe('Ведуть Ін.мова в інших групах');
    expect(sectionTitle('OTHER', lesson)).toBe('Інші викладачі');
  });
});

describe('дисципліна обраного', () => {
  it('викладач групи веде свою дисципліну («Зв.зам.»), за замовчуванням — першу, що тримає когорту', () => {
    const mixed: TeacherAvailabilityDto = { ...byName('Осадчук'), notOfferedReason: null, cohortDisciplineIds: ['d-phys'] };
    expect(ownDisciplines(mixed, lesson).map((d) => d.shortName)).toEqual(['Історія', 'Фіз.']);
    expect(disciplineChoices(mixed, lesson).map((c) => [c.discipline.shortName, c.own, c.cohortMismatch])).toEqual([
      ['Фіз.', true, false],
      ['Ін.мова', false, false],
      ['Історія', true, true],
    ]);
    expect(defaultDiscipline(mixed, lesson)).toBe('d-phys');
    expect(manualChangeKind('d-phys', lesson)).toBe('REPLACE_DISCIPLINE');
  });

  it('своя дисципліна, що ламає когорту (H2), мовчки не обирається: за замовчуванням — та сама, підпис каже чому', () => {
    // Осадчук веде групі лише для всієї групи, а пара — 1 п/г (WHOLE_GROUP_ONLY)
    const osadchuk = byName('Осадчук');
    expect(defaultDiscipline(osadchuk, lesson)).toBe(lesson.discipline.id);
    expect(manualChangeKind(defaultDiscipline(osadchuk, lesson), lesson)).toBe('REPLACE_TEACHER');
    const labels = disciplineChoices(osadchuk, lesson).map((choice) => disciplineChoiceLabel(choice, lesson));
    expect(labels).toEqual(['Ін.мова — та сама', 'Історія — веде всій групі, не підгрупі', 'Фіз. — веде всій групі, не підгрупі']);
    // пара всієї групи, а дисципліна поділена (SUBGROUPS_ONLY)
    const wholeLesson = { ...lesson, subgroup: 0 };
    const krysak: TeacherAvailabilityDto = { ...osadchuk, notOfferedReason: 'SUBGROUPS_ONLY' };
    expect(disciplineChoices(krysak, wholeLesson).map((choice) => disciplineChoiceLabel(choice, wholeLesson))).toContain('Історія — веде лише підгрупі');
    expect(defaultDiscipline(krysak, wholeLesson)).toBe(lesson.discipline.id);
    expect(disciplineChoices(byName('Балунь'), lesson).map((choice) => disciplineChoiceLabel(choice, lesson))).toEqual([
      'Укр.літ. — своя дисципліна',
      'Ін.мова — та сама',
    ]);
  });

  it('старіший core без cohortDisciplineIds: когорту видно лише з notOfferedReason', () => {
    const legacy = (notOfferedReason: TeacherAvailabilityDto['notOfferedReason']) => ({ ...byName('Осадчук'), cohortDisciplineIds: undefined, notOfferedReason });
    expect(fitsCohort(legacy('WHOLE_GROUP_ONLY'), 'd-hist')).toBe(false);
    expect(fitsCohort(legacy('SUBGROUPS_ONLY'), 'd-hist')).toBe(false);
    expect(fitsCohort(legacy(null), 'd-hist')).toBe(true);
    expect(defaultDiscipline(legacy(null), lesson)).toBe('d-hist');
  });

  it('дисципліна пари серед його дисциплін групи — не «своя»; не з групи — лише та сама', () => {
    const onlyThis = { ...byName('Балунь'), groupDisciplines: [lesson.discipline] };
    expect(ownDisciplines(onlyThis, lesson)).toEqual([]);
    expect(defaultDiscipline(onlyThis, lesson)).toBe(lesson.discipline.id);
    const other = byName('Прокопчук');
    expect(disciplineChoices(other, lesson).map((c) => c.own)).toEqual([false]);
    expect(manualChangeKind(defaultDiscipline(other, lesson), lesson)).toBe('REPLACE_TEACHER');
    expect(manualChangeKind(null, lesson)).toBe('REPLACE_TEACHER');
  });

  it('запит: своя дисципліна — REPLACE_DISCIPLINE з дисципліною, та сама — REPLACE_TEACHER без неї', () => {
    const ctx: PickContext = { date: '2026-11-09', lesson, absenceId: 'a-1', reasonCode: 'MUTUAL', reasonText: null };
    expect(manualTeacherRequest('t-balun', ctx, 'd-ukrlit')).toMatchObject({
      kind: 'REPLACE_DISCIPLINE',
      newTeacherId: 't-balun',
      newDisciplineId: 'd-ukrlit',
      reasonCode: 'MUTUAL',
    });
    const same = manualTeacherRequest('t-balun', { ...ctx, reasonCode: 'ABSENT' }, lesson.discipline.id);
    expect(same).toMatchObject({ kind: 'REPLACE_TEACHER', newTeacherId: 't-balun' });
    expect(same.newDisciplineId).toBeUndefined();
  });
});

describe('чому немає серед варіантів', () => {
  it('кожна причина — словами; без причини — нічого', () => {
    expect(notOfferedText('ONLY_THIS_DISCIPLINE', lesson)).toBe('Не серед варіантів: веде групі лише Ін.мова');
    expect(notOfferedText('SUBGROUPS_ONLY', lesson)).toBe('Не серед варіантів: веде групі лише по підгрупах');
    expect(notOfferedText('WHOLE_GROUP_ONLY', lesson)).toBe('Не серед варіантів: веде лише всій групі, не підгрупі');
    expect(notOfferedText(null, lesson)).toBeNull();
    expect(notOfferedText(undefined, lesson)).toBeNull();
  });
});
