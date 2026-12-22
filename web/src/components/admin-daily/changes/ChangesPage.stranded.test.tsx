/**
 * Додаткові пари, чий викладач став відсутнім або відмовився: серед пар відсутніх їх немає, але «Заміни» й «Сьогодні» не
 * можуть казати «Усі пари вирішено» чи «замін не потрібно» — ці пари ніхто не проведе.
 */
import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import type { AbsenceDto, ChangeDto, LessonView } from '@/api/types';
import { DISCIPLINES, GROUPS } from '@/mocks/fixtures';
import { replyToChange } from '@/mocks/handlers/admin-daily/change-commands';
import { templateLessons } from '@/mocks/handlers/admin-daily/lessons';
import { groupPairs, isTeacherFree } from '@/mocks/handlers/admin-daily/rules';
import { world } from '@/mocks/handlers/admin-daily/state';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import DashboardPage from '@/pages/admin/DashboardPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

/** Четвер без демо-відсутностей і демо-змін. */
const DAY = '2026-11-12';
const WAIT = { timeout: 10_000 };
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

/** Викладач з власними парами веде ще й додаткові 6–7, потім відсутній увесь день; його власні пари скасовано. */
async function strandedPairs(): Promise<{ change: ChangeDto; absence: AbsenceDto; own: number }> {
  const teacher = templateLessons(DAY)
    .map((lesson: LessonView) => lesson.teacher)
    .find((t) => t && [6, 7].every((pair) => isTeacherFree(world(), t.id, DAY, pair)));
  const group = GROUPS.find((g) => ![6, 7].some((pair) => groupPairs(world(), g.id, DAY).includes(pair)));
  if (!teacher || !group) throw new Error('у шаблоні немає викладача й групи, вільних на 6–7 парах');
  const change = await api.post<ChangeDto>('/admin/changes', {
    kind: 'ADDITIONAL',
    date: DAY,
    pairFrom: 6,
    pairTo: 7,
    groupId: group.id,
    newDisciplineId: DISCIPLINES[0]!.id,
    newTeacherId: teacher.id,
    reasonCode: 'OTHER',
    reasonText: 'Додаткова пара',
  });
  await api.post(`/admin/changes/${change.id}/confirm`);
  const absence = await api.post<AbsenceDto>('/admin/absences', { teacherId: teacher.id, dateFrom: DAY, dateTo: DAY, pairs: null, reasonCategory: 'SICK_LEAVE' });
  const items = await api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`);
  for (const { lesson } of items) {
    const cancelled = await api.post<ChangeDto>('/admin/changes', {
      kind: 'CANCEL',
      date: DAY,
      pairFrom: lesson.pair,
      groupId: lesson.group.id,
      subgroup: lesson.subgroup,
      originalLessonId: lesson.id,
      absenceId: absence.id,
      reasonCode: 'ABSENT',
    });
    if (cancelled.status !== 'CONFIRMED') await api.post(`/admin/changes/${cancelled.id}/confirm`);
  }
  return { change, absence, own: items.length };
}

const total = (own: number) => String(own + 2);

describe('додаткові пари, чий викладач відсутній', () => {
  it('«Заміни»: обидві пари невирішені в шапці й у рядку відсутнього; після скасування — усе вирішено', async () => {
    const { change, absence, own } = await strandedPairs();
    const { unmount } = renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}` });

    const progress = await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT);
    expect(progress).toHaveAttribute('aria-valuemax', total(own));
    expect(progress).toHaveAttribute('aria-valuenow', String(own));
    expect(screen.queryByText('Усі пари вирішено')).not.toBeInTheDocument();
    const who = absence.teacher.shortName.split(' ')[0]!;
    expect(screen.getByRole('button', { name: new RegExp(`^${who}.*, без рішення: 2$`) })).toBeInTheDocument();
    expect(screen.getByText('замінник відсутній, скасуйте зміну')).toBeInTheDocument();
    unmount();

    await api.delete(`/admin/changes/${change.id}`);
    renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}` });
    expect(await screen.findByText('Усі пари вирішено', undefined, WAIT)).toBeInTheDocument();
  });

  it('«Сьогодні»: не «Усі пари вирішено», і дорога далі — до замін, а не до розпорядження', async () => {
    const { change, own } = await strandedPairs();
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    expect(await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT)).toHaveAttribute('aria-valuemax', total(own));
    const needs = screen.getByRole('heading', { name: 'Потребують уваги' }).closest('section')!;
    // одним рядком і з посиланням на саму зміну, без речення сервера про те саме
    const alert = await within(needs).findByRole('link', { name: new RegExp(`Замінник відсутній: ${change.group.code}, 6–7`) }, WAIT);
    expect(alert).toHaveAttribute('href', `/admin/changes?date=${DAY}&change=${change.id}`);
    expect(within(needs).queryByText(/відсутній, але призначений на заміну/)).not.toBeInTheDocument();
    expect(within(needs).getByRole('link', { name: 'Усі заміни' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'До розпорядження' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Усі пари вирішено/)).not.toBeInTheDocument();
  });

  it('«Сьогодні» без панелі сервера: про зміну каже сама сторінка й веде до неї', async () => {
    const { change } = await strandedPairs();
    server.use(http.get(apiPath('/admin/dashboard'), () => problem({ status: 503, detail: 'Панель недоступна' })));
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    const alert = await screen.findByRole('link', { name: new RegExp(`Замінник відсутній: ${change.group.code}, 6–7`) }, WAIT);
    expect(alert).toHaveAttribute('href', `/admin/changes?date=${DAY}&change=${change.id}`);
    expect(screen.queryByText(/Усі пари вирішено/)).not.toBeInTheDocument();
  });
});

/** Нікого не немає, додаткову 6 пару поставлено викладачу, а він відмовився. */
async function refusedPair(): Promise<ChangeDto> {
  const teacher = templateLessons(DAY)
    .map((lesson: LessonView) => lesson.teacher)
    .find((t) => t && isTeacherFree(world(), t.id, DAY, 6));
  const group = GROUPS.find((g) => !groupPairs(world(), g.id, DAY).includes(6));
  if (!teacher || !group) throw new Error('у шаблоні немає викладача й групи, вільних на 6 парі');
  const change = await api.post<ChangeDto>('/admin/changes', {
    kind: 'ADDITIONAL',
    date: DAY,
    pairFrom: 6,
    groupId: group.id,
    newDisciplineId: DISCIPLINES[0]!.id,
    newTeacherId: teacher.id,
    reasonCode: 'OTHER',
    reasonText: 'Додаткова пара',
  });
  replyToChange(change.id, teacher.id, 'DECLINE', null, new Date());
  return change;
}

describe('відмова від додаткової пари, коли ніхто не відсутній', () => {
  it('«Сьогодні»: не «замін не потрібно», а рядок відмови з посиланням на саму зміну; прибрали — спокійно', async () => {
    const change = await refusedPair();
    const { unmount } = renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    const row = await screen.findByRole('link', { name: new RegExp(`^Відмова: .*${change.group.code}, 6\\sпара\\. Потрібне інше рішення\\.$`) }, WAIT);
    expect(row).toHaveAttribute('href', `/admin/changes?date=${DAY}&change=${change.id}`);
    expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.queryByText(/замін не потрібно/)).not.toBeInTheDocument();
    unmount();

    await api.delete(`/admin/changes/${change.id}`);
    renderWithProviders(<DashboardPage />, { route: `/admin?date=${DAY}` });
    expect(await screen.findByText(/замін не потрібно/, undefined, WAIT)).toBeInTheDocument();
  });

  it('«Заміни»: пара невирішена в шапці, а рядок в «Інших змінах» пропонує іншого викладача', async () => {
    await refusedPair();
    renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}` });
    const progress = await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT);
    expect(progress).toHaveAttribute('aria-valuemax', '1');
    expect(progress).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByRole('button', { name: 'Інший викладач…' })).toBeInTheDocument();
  });
});
