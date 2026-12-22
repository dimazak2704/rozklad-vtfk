/**
 * Рішення є, а пари нікому провести: змінено лише аудиторію або замінник теж відсутній. Сторінка має сказати це однаково
 * в рядку, картці й лічильнику та не пропонувати дії, яку core відхилить.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import type { AbsenceDto, ChangeDto, DashboardDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

const undecided = async () => (await api.get<DashboardDto>('/admin/dashboard', { date: DAY })).undecidedLessons;

/** Пара без рішення з демо-ранку разом з її відсутністю. */
async function openLesson(): Promise<{ absence: AbsenceDto; item: AffectedLesson }> {
  for (const absence of await api.get<AbsenceDto[]>('/admin/absences', { from: DAY, to: DAY })) {
    const items = await api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`);
    const item = items.find((i) => i.date === DAY && i.decision === null);
    if (item) return { absence, item };
  }
  throw new Error('у демо-ранку немає пари без рішення');
}

describe('«Заміни»: рішення є, а викладача немає', () => {
  it('змінено лише аудиторію: пара лишається проблемою, а варіанти — після скасування цієї зміни', async () => {
    const user = userEvent.setup();
    const { absence, item } = await openLesson();
    const before = await undecided();
    const rooms = await api.get<{ id: string; name: string }[]>('/public/rooms');
    const room = rooms.find((r) => r.id !== item.lesson.room?.id)!;
    await api.post<ChangeDto>('/admin/changes', {
      kind: 'ROOM_CHANGE',
      date: DAY,
      groupId: item.lesson.group.id,
      pairFrom: item.lesson.pair,
      originalLessonId: item.lesson.id,
      newRoomId: room.id,
      absenceId: absence.id,
      reasonCode: 'OTHER',
      reasonText: 'Ремонт',
    });
    // лічильник панелі той самий: заміна аудиторії відсутності не вирішує
    expect(await undecided()).toBe(before);

    renderWithProviders(
      <>
        <ChangesPage />
        <ConfirmDialogHost />
      </>,
      { route: `/admin/changes?date=${DAY}&lesson=${item.lesson.id}` },
    );
    const row = await screen.findByRole('button', { name: new RegExp(item.lesson.group.code), current: true }, WAIT);
    await waitFor(() => expect(row).toHaveTextContent(/Без викладача.*змінено лише аудиторію/), WAIT);
    const card = await screen.findByRole('region', { name: 'Рішення щодо пари' }, WAIT);
    expect(within(card).getByRole('alert')).toHaveTextContent('Скасуйте заміну аудиторії, щоб обрати рішення для пари.');
    // core відмовить (409), тож ні варіантів, ні підтвердження тут немає
    expect(screen.queryByRole('list', { name: 'Варіанти' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Надіслати прохання|Призначити|Підтвердити за викладача/ })).not.toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Скасувати заміну аудиторії' }));
    const dialog = await screen.findByRole('alertdialog', undefined, WAIT);
    await user.click(within(dialog).getByRole('button', { name: 'Скасувати рішення' }));
    expect(await screen.findByRole('list', { name: 'Варіанти' }, WAIT)).toBeInTheDocument();
  });

  it('замінник теж відсутній: видно в обох відсутніх, але це одна проблема дня', async () => {
    const changes = await api.get<ChangeDto[]>('/admin/changes', { date: DAY });
    const cover = changes.find((c) => c.group.code === '4КІ2' && c.status === 'PENDING_CONFIRMATION')!;
    const second = await api.post<AbsenceDto>('/admin/absences', {
      teacherId: cover.new.teacher!.id,
      dateFrom: DAY,
      dateTo: DAY,
      pairs: [cover.pairFrom],
      reasonCategory: 'SICK_LEAVE',
      comment: null,
    });
    renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}&lesson=${cover.originalLessonId ?? ''}` });

    // без відсутнього в адресі — рядок замінника: він показує, що не так
    await waitFor(() => expect(screen.getAllByText('Замінник відсутній').length).toBeGreaterThan(0), WAIT);
    const card = await screen.findByRole('region', { name: 'Рішення щодо пари' }, WAIT);
    expect(within(card).getByRole('alert')).toHaveTextContent('теж відсутній на цій парі. Скасуйте рішення й оберіть інше.');
    expect(within(card).queryByRole('button', { name: /Підтвердити|Нагадати/ })).not.toBeInTheDocument();

    // пара є в списках обох відсутніх, а лічильник дня рахує її раз
    const lists = await Promise.all([cover.absenceId, second.id].map((id) => api.get<AffectedLesson[]>(`/admin/absences/${id ?? ''}/affected`)));
    for (const items of lists) expect(items.map((i) => i.lesson.id)).toContain(cover.originalLessonId);
    const everyone = await api.get<AbsenceDto[]>('/admin/absences', { from: DAY, to: DAY });
    const affected = await Promise.all(everyone.map(({ id }) => api.get<AffectedLesson[]>(`/admin/absences/${id}/affected`)));
    const today = affected.flat().filter((i) => i.date === DAY);
    const lessons = new Set(today.map((i) => i.lesson.id));
    expect(today).toHaveLength(lessons.size + 1);
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Вирішено пар' })).toHaveAttribute('aria-valuemax', String(lessons.size)), WAIT);
  });
});
