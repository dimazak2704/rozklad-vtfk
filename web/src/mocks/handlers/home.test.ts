import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { mockJournalOverview, mockStaffHome, mockStudentHome } from './home';

/** П'ятниця 2026-11-20, 10:00 за Києвом: перша пара скінчилася, друга йде. */
const NOW = new Date('2026-11-20T08:00:00Z');

describe('мок домашніх сторінок', () => {
  it('огляд журналів: минулі пари заповнені чи без відмітки, майбутні — ні те, ні те', () => {
    const today = mockJournalOverview('2026-11-20', NOW);
    expect(today.day.pairs).toBeGreaterThan(0);
    expect(today.day.filledPairs).toBeLessThan(today.day.pairs);
    expect(today.unmarked.every((pair) => pair.endsAt !== null && pair.endsAt <= '10:00')).toBe(true);
    expect(today.week.pairs).toBeGreaterThanOrEqual(today.day.pairs);

    const past = mockJournalOverview('2026-11-19', NOW);
    expect(past.day.filledPairs + past.unmarkedTotal).toBe(past.day.pairs);

    const future = mockJournalOverview('2026-11-23', NOW);
    expect(future.day.filledPairs).toBe(0);
    expect(future.unmarkedTotal).toBe(0);
    expect(mockJournalOverview('2026-11-21', NOW).day.pairs).toBe(0);
  });

  it('дім викладача й студента: лічильники без імен, вихідний — без пар', () => {
    const staff = mockStaffHome(NOW);
    expect(staff.date).toBe('2026-11-20');
    // Кренцін у четвер пар не має: останній день із парами — середа
    expect(staff.teacher?.lastDay?.date).toBe('2026-11-18');
    expect(staff.teacher?.pairs).toBeGreaterThan(0);
    expect(staff.curator.map((group) => group.code)).toEqual(['4КІ1']);
    expect(mockStaffHome(new Date('2026-11-21T08:00:00Z')).teacher?.pairs).toBe(0);
    const student = mockStudentHome(NOW);
    expect(student.absences?.level).toBe('WARN');
    expect(mockStudentHome(new Date('2026-11-22T08:00:00Z')).studyDay).toBe(false);
  });

  it('некоректна дата огляду — 400', async () => {
    await expect(api.get('/admin/journal/overview', { date: '20.11.2026' })).rejects.toMatchObject({ status: 400 });
  });
});
