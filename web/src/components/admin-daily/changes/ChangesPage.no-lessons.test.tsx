/**
 * Відсутній, у якого цими днями немає пар: рішень не треба, але помилкову відсутність однаково треба змінити чи
 * скасувати, тож її картка з меню дій лишається на місці.
 */
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbsenceDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { resetToasts } from '@/components/ui/toast';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { teacherNamed, teacherRef } from '@/mocks/fixtures';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useConfirmStore } from '@/stores/confirm';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };
const CHOOSE = 'Оберіть пару, щоб побачити варіанти рішення.';

vi.setConfig({ testTimeout: 30_000 });

const absence: AbsenceDto = {
  id: '7f3f9d52-2f0c-4b7e-9d1e-0c2a5c1d9e10',
  teacher: teacherRef(teacherNamed('Кренцін')),
  dateFrom: DAY,
  dateTo: DAY,
  pairs: null,
  reasonCategory: 'SICK_LEAVE',
  comment: null,
  source: 'BOT',
  status: 'ACTIVE',
  createdBy: 'telegram-bot',
  createdAt: '2026-11-09T05:00:00Z',
  version: 0,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
  server.use(
    http.get(apiPath('/admin/absences'), () => HttpResponse.json([absence])),
    http.get(apiPath('/admin/absences/:id/affected'), () => HttpResponse.json([])),
    http.get(apiPath('/admin/changes'), () => HttpResponse.json([])),
  );
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  resetToasts();
  useConfirmStore.getState().settle(false);
});

const open = () =>
  renderWithProviders(
    <>
      <ChangesPage />
      <ConfirmDialogHost />
    </>,
    { route: `/admin/changes?date=${DAY}` },
  );

describe('відсутність без пар', () => {
  it('картка відсутності лишається з меню: її можна змінити або скасувати, а «Оберіть пару» не показуємо', async () => {
    const user = userEvent.setup();
    const cancelled = vi.fn();
    server.use(
      http.delete(apiPath('/admin/absences/:id'), ({ params }) => {
        cancelled(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    open();
    const card = await screen.findByRole('region', { name: /Кренцін/ }, WAIT);
    expect(card).toHaveTextContent('через Telegram-бота');
    expect(card).toHaveTextContent('У цей період пар у викладача немає, рішень не потрібно.');
    expect(screen.queryByText(CHOOSE)).not.toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: /Дії з відсутністю: / }));
    expect(await screen.findByRole('menuitem', { name: 'Змінити дати чи пари' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Викладач на місці — скасувати' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Скасувати відсутність' }));
    await waitFor(() => expect(cancelled).toHaveBeenCalledWith(absence.id));
  });

  it('пари не завантажилися: так і кажемо, а не «пар немає»; меню відсутності на місці', async () => {
    server.use(http.get(apiPath('/admin/absences/:id/affected'), () => problem({ status: 500, detail: 'Внутрішня помилка' })));
    open();
    const card = await screen.findByRole('region', { name: /Кренцін/ }, WAIT);
    expect(card).toHaveTextContent('Пари не вдалося завантажити.');
    expect(card).not.toHaveTextContent('пар у викладача немає');
    expect(within(card).getByRole('button', { name: /Дії з відсутністю: / })).toBeInTheDocument();
    expect(screen.queryByText(CHOOSE)).not.toBeInTheDocument();
  });
});

describe('відсутності не завантажилися', () => {
  it('на час повтору лишається рядок помилки, а не «ніхто не відсутній» чи відсутні попереднього дня', async () => {
    renderWithProviders(<ChangesPage />, { route: '/admin/changes' });
    await screen.findAllByText(/Кренцін/, undefined, WAIT);
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    act(() => useWorkingDateStore.getState().setDate('2026-11-10'));
    const failure = await screen.findByRole('alert', undefined, WAIT);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/absences'), async () => {
        asked += 1;
        await gate;
        return HttpResponse.json([]);
      }),
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(failure).toBeInTheDocument();
    expect(screen.queryByText(/Кренцін/)).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(failure).not.toBeInTheDocument(), WAIT);
  });

  it('мережа зникла й повернулася: до відповіді — силует, а не відсутні попереднього дня чи «ніхто не відсутній»', async () => {
    const { queryClient } = renderWithProviders(<ChangesPage />, { route: '/admin/changes' });
    await screen.findAllByText(/Кренцін/, undefined, WAIT);
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    act(() => useWorkingDateStore.getState().setDate('2026-11-10'));
    await screen.findByRole('alert', undefined, WAIT);
    act(() => onlineManager.setOnline(false));
    act(() => void queryClient.invalidateQueries());
    await screen.findByText('Немає звʼязку з сервером', undefined, WAIT);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked = 0;
    server.use(
      http.get(apiPath('/admin/absences'), async () => {
        asked += 1;
        await gate;
        return HttpResponse.json([]);
      }),
    );
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(asked).toBeGreaterThan(0), WAIT);
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByText(/Кренцін/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ніхто не відсутній/i)).not.toBeInTheDocument();
    release();
    expect(await screen.findByText(/ніхто не відсутній/i, undefined, WAIT)).toBeInTheDocument();
  });
});
