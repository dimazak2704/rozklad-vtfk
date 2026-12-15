import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { changePartner, changeRoom, changeSubgroup } from './change-text';
import { assignmentLessons, assignmentPhrase, requestPhrase, withAssignments } from './my-day';
import { SubstitutionCard } from './SubstitutionCard';

const eng = { id: 'd-eng', shortName: 'Ін.мова', name: 'Іноземна мова', color: null };
const garb = { id: 't-garb', shortName: 'Гарболінська', displayName: 'Гарболінська І. В.' };
const prok = { id: 't-prok', shortName: 'Прокопчук', displayName: 'Прокопчук М. О.' };

/** ЕУ всієї групи 4КІ1 → Ін.мова підгрупами: 1 підгрупа — Гарболінська в 11, 2 підгрупа — Прокопчук без аудиторії. */
const split = {
  id: 'c-split',
  kind: 'REPLACE_DISCIPLINE',
  status: 'PENDING_CONFIRMATION',
  approvalMode: 'CONFIRM',
  date: '2026-11-20',
  pairFrom: 2,
  pairTo: 2,
  subgroup: 0,
  group: { id: 'g', code: '4КІ1' },
  original: {
    discipline: { id: 'd-eu', shortName: 'ЕУ', name: 'Економіка' },
    teacher: { id: 't0', shortName: 'Алексєєнко', displayName: 'Алексєєнко О. А.' },
    room: { id: 'r-14', name: '14' },
  },
  new: { discipline: eng, teacher: garb, room: { id: 'r-11', name: '11' } },
  secondSubgroup: { discipline: eng, teacher: prok, room: null },
  confirmDeadline: null,
  supersededBy: null,
  teacherAnswer: null,
  printedReason: 'Зв.зам.',
  history: [],
} as unknown as ChangeDto;

describe('кабінет: пара всієї групи, поділена на підгрупи', () => {
  it('кожен викладач бачить свою підгрупу, свою аудиторію й колегу з іншої підгрупи', () => {
    expect(changeSubgroup(split, garb.id)).toBe(1);
    expect(changeRoom(split, garb.id)).toBe('ауд. 11');
    expect(changePartner(split, garb.id)).toBe('2 підгрупа — Прокопчук М. О.');
    expect(changeSubgroup(split, prok.id)).toBe(2);
    // аудиторію 2 підгрупі ще не призначили — стару аудиторію групи не підставляємо
    expect(changeRoom(split, prok.id)).toBeNull();
    expect(changePartner(split, prok.id)).toBe('1 підгрупа — Гарболінська І. В.');
  });

  it('звичайна заміна — як раніше: аудиторія пари, без колеги', () => {
    const plain = { ...split, secondSubgroup: null, new: { ...split.new, room: null } };
    expect(changeRoom(plain, garb.id)).toBe('ауд. 14');
    expect(changeSubgroup(plain, garb.id)).toBe(0);
    expect(changePartner(plain, garb.id)).toBeNull();
  });

  it('у моєму розкладі й реченні «зараз» — лише моя підгрупа', () => {
    const [mine] = assignmentLessons(split, undefined, prok.id);
    expect(mine).toMatchObject({ subgroup: 2, teacher: prok, room: null, discipline: eng });
    expect(assignmentLessons(split, undefined, garb.id)[0]).toMatchObject({ subgroup: 1, room: { name: '11' } });
    expect(assignmentPhrase(split, garb.id)).toBe('заміна: Ін.мова, 4КІ1 (1 п/г), ауд. 11');
    expect(requestPhrase(split, prok.id)).toBe('запит на заміну: Ін.мова, 4КІ1 (2 п/г) — чекає вашої відповіді');
    const day = { date: '2026-11-20', weekday: 5, weekdayLabel: 'ПЯТНИЦЯ', parity: 'DENOMINATOR', studyDay: true, note: null, lessons: [] };
    const confirmed = { ...split, status: 'CONFIRMED' } as ChangeDto;
    const merged = withAssignments({ days: [day] } as never, [confirmed], new Map(), prok.id) as { days: { lessons: { subgroup: number }[] }[] };
    expect(merged.days[0]?.lessons.map((l) => l.subgroup)).toEqual([2]);
  });

  it('картка запиту: «Ін.мова · 4КІ1, 2 підгрупа», без чужої аудиторії, з колегою', async () => {
    renderWithProviders(<SubstitutionCard change={split} teacherId={prok.id} onConfirm={vi.fn()} onDecline={vi.fn()} />);
    expect(await screen.findByText(', 2 підгрупа')).toBeInTheDocument();
    expect(screen.getByText('1 підгрупа — Гарболінська І. В.')).toBeInTheDocument();
    expect(screen.queryByText(/ауд\.\s11/)).not.toBeInTheDocument();
  });
});
