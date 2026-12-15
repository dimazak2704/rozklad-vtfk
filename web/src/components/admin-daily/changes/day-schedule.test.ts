import { describe, expect, it } from 'vitest';
import type { ChangeDto, LessonView, ScheduleDto } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_TEACHERS } from '@/mocks/fixtures/lesson-options';
import { dayCells, DAY_PAIRS, isClash } from './day-schedule';
import { openChange } from '@/mocks/fixtures/open-change';

const at = (pair: number, patch: Partial<LessonView> = {}): LessonView => ({ ...FIXTURE_LESSON, id: `l-${pair}-${patch.subgroup ?? 0}`, pair, subgroup: 0, ...patch });

function schedule(lessons: LessonView[]): ScheduleDto {
  return {
    owner: { type: 'GROUP', id: 'g-1m', label: '1М' },
    from: '2026-11-09',
    to: '2026-11-09',
    days: [{ date: '2026-11-09', weekday: 1, weekdayLabel: 'ПОНЕДІЛОК', parity: 'NUMERATOR', studyDay: true, note: null, lessons }],
  };
}

describe('клітинки «Розкладу дня»', () => {
  it('завжди пари 1–8; без даних — усі порожні', () => {
    const cells = dayCells(undefined, 'group');
    expect(cells).toHaveLength(DAY_PAIRS);
    expect(cells.map((c) => c.pair)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(cells.every((c) => c.text === null && c.full === null)).toBe(true);
  });

  it('у групи — дисципліни, у викладача — групи; повний текст з аудиторією', () => {
    const lessons = [at(2, { discipline: { id: 'd-u', shortName: 'Укр.мова', name: 'Українська мова', color: null } }), at(3)];
    const group = dayCells(schedule(lessons), 'group');
    expect(group[1]).toEqual({ pair: 2, text: 'Укр.мова', full: 'Укр.мова · ауд. 110', lessonIds: ['l-2-0'], decided: false });
    expect(group[2]?.text).toBe('Ін.мова');
    const teacher = dayCells(schedule(lessons), 'teacher');
    expect(teacher[1]).toMatchObject({ pair: 2, text: '1М', full: '1М · Укр.мова · ауд. 110' });
  });

  it('скасована пара не займає клітинку; пізня пара розширює смужку', () => {
    const cells = dayCells(schedule([at(1, { kind: 'CANCELLED' }), at(9)]), 'group');
    expect(cells[0]?.text).toBeNull();
    expect(cells).toHaveLength(9);
    expect(cells[8]?.text).toBe('Ін.мова');
  });

  it('пара підгрупи: інша підгрупа не показується; обидві підгрупи однієї дисципліни — один запис', () => {
    const lessons = [at(4, { subgroup: 1 }), at(4, { subgroup: 2, room: null }), at(5, { subgroup: 2 })];
    const forFirst = dayCells(schedule(lessons), 'group', { subgroup: 1 });
    expect(forFirst[3]).toMatchObject({ pair: 4, text: 'Ін.мова', full: '1 п/г · Ін.мова · ауд. 110' });
    expect(forFirst[4]?.text).toBeNull();
    const whole = dayCells(schedule(lessons), 'group');
    expect(whole[3]?.text).toBe('Ін.мова');
    expect(whole[3]?.full).toBe('1 п/г · Ін.мова · ауд. 110; 2 п/г · Ін.мова');
  });
});

describe('рішення дня поверх розкладу', () => {
  const krysak = FIXTURE_TEACHERS.krysak.id;
  const balun = FIXTURE_TEACHERS.balun;
  const groupId = FIXTURE_LESSON.group.id;
  const ofTeacher = [at(2, { teacher: FIXTURE_TEACHERS.krysak }), at(4, { teacher: FIXTURE_TEACHERS.krysak })];

  it('відкрита заміна: забрана пара зникає, поставлена — у замінника й у групи, з позначкою «рішення дня»', () => {
    const cover = openChange({ originalLessonId: 'l-2-0', pairFrom: 2, pairTo: 2, newTeacher: balun });
    const teacherCells = dayCells(schedule(ofTeacher), 'teacher', { ownerId: krysak, changes: [cover] });
    expect(teacherCells[1]?.text).toBeNull();
    expect(teacherCells[3]?.text).toBe('1М');
    const substitute = dayCells(schedule([]), 'teacher', { ownerId: balun.id, changes: [cover] });
    expect(substitute[1]).toMatchObject({ text: '1М', decided: true, lessonIds: [] });
    expect(substitute[1]?.full).toContain('рішення дня, ще не в розпорядженні');
    const group = dayCells(schedule(ofTeacher), 'group', { ownerId: groupId, changes: [cover] });
    expect(group[1]).toMatchObject({ text: 'Ін.мова', decided: true });
    // чужий викладач цієї зміни не отримує
    expect(dayCells(schedule([]), 'teacher', { ownerId: 't-other', changes: [cover] })[1]?.text).toBeNull();
  });

  it('скасування, перестановка, обʼєднання підгруп; закриті й аудиторні зміни не накладаються', () => {
    const lessons = [at(2), at(3), at(5, { subgroup: 2 })];
    const changes: ChangeDto[] = [
      openChange({ kind: 'CANCEL', originalLessonId: 'l-2-0', pairFrom: 2, pairTo: 2 }),
      openChange({ kind: 'SWAP', originalLessonId: 'l-3-0', swapLessonId: 'l-6-0', pairFrom: 3, pairTo: 3, newTeacher: balun }),
      openChange({ kind: 'MERGE_SUBGROUPS', subgroup: 1, originalLessonId: 'l-5-1', swapLessonId: 'l-5-2', pairFrom: 5, pairTo: 5 }),
      openChange({ kind: 'ROOM_CHANGE', originalLessonId: 'l-3-0', pairFrom: 3, pairTo: 3 }),
      openChange({ status: 'CANCELLED', originalLessonId: 'l-5-2', pairFrom: 5, pairTo: 5 }),
    ];
    const cells = dayCells(schedule([...lessons, at(6), at(5, { subgroup: 1 })]), 'group', { ownerId: groupId, subgroup: 1, changes });
    expect(cells[1]?.text).toBeNull();
    expect(cells[2]).toMatchObject({ text: 'Ін.мова', decided: true, lessonIds: [] });
    expect(cells[5]?.text).toBeNull();
    // обʼєднані підгрупи — пара всієї групи, тож видно й для 1 п/г
    expect(cells[4]).toMatchObject({ text: 'Ін.мова', decided: true });
    expect(cells[4]?.full).not.toContain('п/г');
  });

  it('пара всієї групи, поділена на підгрупи: дві пари рішення дня — у кожного викладача своя підгрупа й аудиторія', () => {
    const eng = { id: 'd-eng', shortName: 'Англ.', name: 'Англійська мова', color: null };
    const room11 = { id: 'r-11', name: '11', type: 'CLASSROOM' } as ChangeDto['new']['room'];
    const split: ChangeDto = {
      ...openChange({
        kind: 'REPLACE_DISCIPLINE',
        originalLessonId: 'l-2-0',
        pairFrom: 2,
        pairTo: 2,
        secondSubgroup: { discipline: eng, teacher: FIXTURE_TEACHERS.krysak, room: null },
      }),
      new: { discipline: eng, teacher: balun, room: room11 },
    };
    const group = dayCells(schedule([at(2)]), 'group', { ownerId: groupId, changes: [split] });
    expect(group[1]).toMatchObject({ text: 'Англ.', decided: true, lessonIds: [] });
    expect(group[1]?.full).toBe('1 п/г · Англ. · ауд. 11 · рішення дня, ще не в розпорядженні; 2 п/г · Англ. · рішення дня, ще не в розпорядженні');
    // у 2 п/г — лише її пара
    expect(dayCells(schedule([]), 'group', { ownerId: groupId, subgroup: 2, changes: [split] })[1]?.full).not.toContain('1 п/г');
    // обидва викладачі зайняті на цій парі
    expect(dayCells(schedule([]), 'teacher', { ownerId: balun.id, changes: [split] })[1]).toMatchObject({ text: '1М', decided: true });
    expect(dayCells(schedule([]), 'teacher', { ownerId: krysak, changes: [split] })[1]?.full).toContain('2 п/г');
  });

  it('пари обох підгруп, обʼєднані в одну пару групи: обидві зникають, на їх місці — пара всієї групи', () => {
    const tms = { id: 'd-tms', shortName: 'ТМС', name: 'Технологія машинобудування', color: null };
    const join: ChangeDto = {
      ...openChange({
        kind: 'REPLACE_DISCIPLINE',
        originalLessonId: 'l-2-1',
        swapLessonId: 'l-2-2',
        joinLessonId: 'l-2-2',
        joinedOriginal: { discipline: FIXTURE_LESSON.discipline, teacher: FIXTURE_TEACHERS.krysak, room: null },
        swapFromPair: 2,
        pairFrom: 2,
        pairTo: 2,
        subgroup: 0,
      }),
      new: { discipline: tms, teacher: balun, room: null },
    };
    const lessons = [at(2, { subgroup: 1 }), at(2, { subgroup: 2 })];
    const group = dayCells(schedule(lessons), 'group', { ownerId: groupId, changes: [join] });
    expect(group[1]).toMatchObject({ text: 'ТМС', decided: true, lessonIds: [] });
    expect(group[1]?.full).not.toContain('п/г');
    // кожна підгрупа бачить пару групи
    expect(dayCells(schedule(lessons), 'group', { ownerId: groupId, subgroup: 2, changes: [join] })[1]?.text).toBe('ТМС');
  });

  it('збіг на парі, яку заміняють: будь-що, крім пари, з якою варіант і так працює', () => {
    const cell = { pair: 3, text: '1М', full: '1М', lessonIds: ['fx-lesson-3-sg2'], decided: false };
    expect(isClash(cell, null)).toBe(true);
    expect(isClash(cell, 'fx-lesson-3-sg2')).toBe(false);
    expect(isClash({ ...cell, decided: true }, 'fx-lesson-3-sg2')).toBe(true);
    expect(isClash({ ...cell, text: null, lessonIds: [] }, null)).toBe(false);
  });
});
