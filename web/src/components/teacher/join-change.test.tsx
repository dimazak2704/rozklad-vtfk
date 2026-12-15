import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChangeDto, DayDto, LessonView } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { changeJoinNote, changeReplaced, changeSubgroup } from './change-text';
import { assignmentLessons, assignmentPhrase, withAssignments } from './my-day';
import { SubstitutionCard } from './SubstitutionCard';

const eng = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
const tms = { id: 'd-tms', shortName: 'ТМС', name: 'Технологія машинобудування', color: null };
const krysak = { id: 't-kr', shortName: 'Крисак', displayName: 'Крисак Л.' };
const kharchenko = { id: 't-kh', shortName: 'Харченко', displayName: 'Харченко О.' };
const dovhan = { id: 't-dv', shortName: 'Довгань', displayName: 'Довгань' };

/** Ін.мова обох підгруп 3КІ2 на 1 парі → ТМС, Довгань для всієї групи (як JoinSubgroupsIT у core). */
const join = {
  id: 'c-join',
  kind: 'REPLACE_DISCIPLINE',
  status: 'PENDING_CONFIRMATION',
  approvalMode: 'CONFIRM',
  date: '2026-11-20',
  pairFrom: 1,
  pairTo: 1,
  subgroup: 0,
  group: { id: 'g', code: '3КІ2' },
  original: { discipline: eng, teacher: krysak, room: { id: 'r-21', name: '21' } },
  joinedOriginal: { discipline: eng, teacher: kharchenko, room: { id: 'r-22', name: '22' } },
  joinLessonId: 'l-kh',
  swapLessonId: 'l-kh',
  swapFromPair: 1,
  new: { discipline: tms, teacher: dovhan, room: { id: 'r-21', name: '21' } },
  secondSubgroup: null,
  confirmDeadline: null,
  supersededBy: null,
  teacherAnswer: null,
  printedReason: 'Зв.зам.',
  history: [],
} as unknown as ChangeDto;

describe('кабінет: пари обох підгруп, обʼєднані в одну пару всієї групи', () => {
  it('замість кого — обидва викладачі підгруп, однакова дисципліна один раз; пара для всієї групи', () => {
    expect(changeReplaced(join)).toBe('Ін.мова, Крисак Л. / Харченко О.');
    expect(changeSubgroup(join, dovhan.id)).toBe(0);
    expect(changeJoinNote(join)).toBe('уся група');
    expect(assignmentPhrase(join, dovhan.id)).toBe('заміна: ТМС, 3КІ2 (уся група), ауд.\u00a021');
    expect(assignmentLessons(join, undefined, dovhan.id)[0]).toMatchObject({ subgroup: 0, teacher: dovhan, discipline: tms });
  });

  it('звичайна заміна — як раніше', () => {
    const plain = { ...join, joinLessonId: null, joinedOriginal: null } as ChangeDto;
    expect(changeReplaced(plain)).toBe('Ін.мова, Крисак Л.');
    expect(changeJoinNote(plain)).toBeNull();
    expect(assignmentPhrase(plain, dovhan.id)).toBe('заміна: ТМС, 3КІ2, ауд.\u00a021');
  });

  it('пару групи веде викладач іншої підгрупи: його пари підгрупи в розкладі вже немає, лише пара групи', () => {
    const own = { id: 'l-kh', pair: 1, subgroup: 2, discipline: eng, teacher: kharchenko, kind: 'REGULAR', changeId: null } as unknown as LessonView;
    const day = { date: '2026-11-20', weekday: 5, weekdayLabel: 'ПЯТНИЦЯ', parity: 'DENOMINATOR', studyDay: true, note: null, lessons: [own] } as unknown as DayDto;
    const confirmed = { ...join, status: 'CONFIRMED', new: { ...join.new, teacher: kharchenko } } as ChangeDto;
    const merged = withAssignments({ days: [day] }, [confirmed], new Map(), kharchenko.id);
    expect(merged.days[0]?.lessons.map((l) => [l.subgroup, l.discipline.shortName])).toEqual([[0, 'ТМС']]);
  });

  it('картка запиту: «ТМС · 3КІ2, уся група», замість обох викладачів підгруп', async () => {
    renderWithProviders(<SubstitutionCard change={join} teacherId={dovhan.id} onConfirm={vi.fn()} onDecline={vi.fn()} />);
    expect(await screen.findByText(', уся група')).toBeInTheDocument();
    expect(screen.getByText('Ін.мова, Крисак Л. / Харченко О.')).toBeInTheDocument();
  });
});
