import { describe, expect, it } from 'vitest';
import type { LessonView, ScheduleDto } from '@/api/types';
import { FIXTURE_LESSON } from '@/mocks/fixtures/lesson-options';
import { dayCells, DAY_PAIRS } from './day-schedule';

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
    expect(group[1]).toEqual({ pair: 2, text: 'Укр.мова', full: 'Укр.мова · ауд. 110' });
    expect(group[2]?.text).toBe('Ін.мова');
    const teacher = dayCells(schedule(lessons), 'teacher');
    expect(teacher[1]).toEqual({ pair: 2, text: '1М', full: '1М · Укр.мова · ауд. 110' });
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
    expect(forFirst[3]).toEqual({ pair: 4, text: 'Ін.мова', full: '1 п/г · Ін.мова · ауд. 110' });
    expect(forFirst[4]?.text).toBeNull();
    const whole = dayCells(schedule(lessons), 'group');
    expect(whole[3]?.text).toBe('Ін.мова');
    expect(whole[3]?.full).toBe('1 п/г · Ін.мова · ауд. 110; 2 п/г · Ін.мова');
  });
});
