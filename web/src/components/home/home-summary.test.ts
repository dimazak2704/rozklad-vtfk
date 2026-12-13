import { describe, expect, it } from 'vitest';
import type { CuratedGroupHomeDto, StudentHomeDto, TeacherHomeDto } from '@/api/home';
import { curatorSummary, dayPhrase, percent, studentSummary, summaryText, teacherSummary } from './home-summary';

const FRIDAY = '2026-11-20';

function teacher(patch: Partial<TeacherHomeDto> = {}): TeacherHomeDto {
  return {
    teacherId: 't',
    pairs: 3,
    changes: 1,
    unmarked: 0,
    next: null,
    lastDay: { date: '2026-11-19', pairs: 4, filledPairs: 4 },
    ...patch,
  };
}

function student(patch: Partial<StudentHomeDto> = {}): StudentHomeDto {
  return {
    date: FRIDAY,
    studyDay: true,
    pairs: 2,
    changes: 1,
    unseenChanges: 1,
    firstStartsAt: '08:30',
    lastEndsAt: '12:00',
    absences: { from: '2026-09-01', to: FRIDAY, hours: 24, unexcusedHours: 22, level: 'WARN', warnHours: 20, criticalHours: 40 },
    ...patch,
  };
}

describe('підсумок викладача', () => {
  it('рядок зі стенду: пари, заміна, журнал за вчора', () => {
    expect(summaryText(teacherSummary(teacher(), FRIDAY))).toBe('Сьогодні 3\u00a0пари, 1\u00a0заміна, журнал за вчора заповнено.');
  });

  it('нулів не пише, пари без відмітки й незаповнений день ведуть у журнал', () => {
    const parts = teacherSummary(teacher({ pairs: 1, changes: 0, unmarked: 2, lastDay: { date: '2026-11-19', pairs: 4, filledPairs: 2 } }), FRIDAY);
    expect(summaryText(parts)).toBe('Сьогодні 1\u00a0пара, 2\u00a0пари без відмітки, 2 з 4\u00a0пар за вчора без відміток.');
    expect(parts.filter((p) => p.to === '/me/journal' && p.tone === 'danger')).toHaveLength(2);
  });

  it('у понеділок останній день — пʼятниця; без пар — «пар немає»; без останнього дня — нічого', () => {
    const monday = '2026-11-23';
    expect(summaryText(teacherSummary(teacher({ pairs: 0, changes: 0, lastDay: { date: FRIDAY, pairs: 1, filledPairs: 0 } }), monday))).toBe(
      'Сьогодні пар немає, 1 з 1\u00a0пари за пʼятницю без відміток.',
    );
    expect(summaryText(teacherSummary(teacher({ changes: 0, lastDay: null }), FRIDAY))).toBe('Сьогодні 3\u00a0пари.');
    expect(dayPhrase('2026-11-19', FRIDAY)).toBe('за вчора');
    expect(dayPhrase('2026-11-18', FRIDAY)).toBe('за середу');
  });
});

describe('підсумок куратора', () => {
  const group: CuratedGroupHomeDto = { groupId: 'g', code: '4КІ1', absentStudents: 2, absentHours: 4, unexcusedStudents: 1 };

  it('відсутні й без поважної причини, посилання на групу', () => {
    const parts = curatorSummary(group);
    expect(summaryText(parts)).toBe('4КІ1: сьогодні відсутні 2\u00a0студенти, 1 без поважної причини.');
    expect(parts[0]?.to).toBe('/me/curator/g');
  });

  it('один відсутній, усі причини поважні, нікого немає', () => {
    expect(summaryText(curatorSummary({ ...group, absentStudents: 1, unexcusedStudents: 1 }))).toBe(
      '4КІ1: сьогодні відсутній 1\u00a0студент, усі без поважної причини.',
    );
    expect(summaryText(curatorSummary({ ...group, unexcusedStudents: 0 }))).toBe('4КІ1: сьогодні відсутні 2\u00a0студенти, усі з поважною причиною.');
    expect(summaryText(curatorSummary({ ...group, absentStudents: 0, absentHours: 0, unexcusedStudents: 0 }))).toBe('4КІ1: пропусків сьогодні ще немає.');
  });
});

describe('підсумок студента', () => {
  it('пари з часом і поріг пропусків червоним з переходом на «Пропуски»', () => {
    const parts = studentSummary(student());
    expect(summaryText(parts)).toBe('Сьогодні 2\u00a0пари, з 08:30 до 12:00, за семестр без поважної причини пропущено 22\u00a0год — це понад поріг 20\u00a0год.');
    expect(parts.at(-1)).toMatchObject({ to: '/s/absences', tone: 'danger' });
  });

  it('критичний поріг, без порогу, без пропусків, без пар і без семестру', () => {
    const critical = student({ absences: { ...student().absences!, unexcusedHours: 44, level: 'CRITICAL' } });
    expect(summaryText(studentSummary(critical))).toContain('понад поріг 40\u00a0год');
    const calm = studentSummary(student({ absences: { ...student().absences!, unexcusedHours: 6, level: 'NONE' } }));
    expect(calm.at(-1)).toEqual({ text: 'за семестр без поважної причини пропущено 6\u00a0год', to: '/s/absences' });
    expect(summaryText(studentSummary(student({ studyDay: false, pairs: 0, absences: { ...student().absences!, unexcusedHours: 0, level: 'NONE' } })))).toBe(
      'Пропусків без поважної причини в семестрі немає.',
    );
    expect(summaryText(studentSummary(student({ studyDay: false, pairs: 0, absences: { ...student().absences!, unexcusedHours: 2, level: 'NONE' } })))).toBe(
      'За семестр без поважної причини пропущено 2\u00a0год.',
    );
    expect(studentSummary(student({ pairs: 0, absences: null }))).toEqual([]);
  });
});

describe('відсоток', () => {
  it('не округлює вгору й не ділить на нуль', () => {
    expect(percent(199, 200)).toBe(99);
    expect(percent(0, 0)).toBe(0);
    expect(percent(41, 50)).toBe(82);
  });
});
