import { describe, expect, it } from 'vitest';
import type { TeacherAvailabilityDto } from '@/api/types';
import { FIXTURE_LESSON, TEACHER_AVAILABILITY } from '@/mocks/fixtures/lesson-options';
import { manualTeacherRequest, type PickContext } from '../model';
import {
  defaultDiscipline,
  disciplineChoices,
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
    expect(sectionTitle('SAME_DISCIPLINE', lesson)).toBe('Ведуть Ін.мова в інших групах');
    expect(sectionTitle('OTHER', lesson)).toBe('Інші викладачі');
  });
});

describe('дисципліна обраного', () => {
  it('викладач групи веде свою дисципліну («Зв.зам.»), за замовчуванням — першу', () => {
    const osadchuk = byName('Осадчук');
    expect(ownDisciplines(osadchuk, lesson).map((d) => d.shortName)).toEqual(['Історія', 'Фіз.']);
    expect(disciplineChoices(osadchuk, lesson).map((c) => [c.discipline.shortName, c.own])).toEqual([
      ['Історія', true],
      ['Фіз.', true],
      ['Ін.мова', false],
    ]);
    expect(defaultDiscipline(osadchuk, lesson)).toBe('d-hist');
    expect(manualChangeKind('d-hist', lesson)).toBe('REPLACE_DISCIPLINE');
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
