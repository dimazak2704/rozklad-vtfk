import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { notify, resetToasts, toasterState } from './toast';
import { ToasterHost } from './ToasterHost';

afterEach(() => {
  resetToasts();
  vi.useRealTimers();
});

const broken = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));

describe('сповіщення без sonner на старті', () => {
  it('поки сповіщень немає, Toaster не потрібен і не вантажиться', () => {
    const load = vi.fn(broken);
    render(<ToasterHost load={load} />);
    expect(toasterState().wanted).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('ранні сповіщення (до завантаження Toaster) показуються по порядку, жодне не губиться', async () => {
    render(<ToasterHost />);
    act(() => {
      notify.success('Збережено');
      notify.error('Не вдалося надіслати');
    });
    expect(await screen.findByText('Збережено')).toBeInTheDocument();
    expect(await screen.findByText('Не вдалося надіслати')).toBeInTheDocument();

    act(() => {
      notify.info('Уже з бібліотекою');
    });
    expect(await screen.findByText('Уже з бібліотекою')).toBeInTheDocument();
  });

  it('код запиту — лише до збою сервера: у відмові з причиною він тільки шум', async () => {
    render(<ToasterHost />);
    const requestId = 'd9727474-b9c2-40bb-a748-9c0bafa48635';
    act(() => {
      notify.error(new ApiError({ status: 409, detail: 'Для цього заняття вже є рішення.', requestId }), 'Не вдалося застосувати варіант');
    });
    expect(await screen.findByText('Для цього заняття вже є рішення.')).toBeInTheDocument();
    act(() => {
      notify.error(new ApiError({ status: 500, detail: 'Щось зламалося.', requestId }), 'Не вдалося зберегти');
    });
    expect(await screen.findByText(`Щось зламалося. Код запиту: ${requestId}`)).toBeInTheDocument();
  });

  it('id відомий одразу: сповіщення, яке прибрали ще до завантаження, не зʼявляється', async () => {
    render(<ToasterHost />);
    let id: string | number = '';
    act(() => {
      id = notify.undo('Відсутність видалено', { onUndo: () => undefined });
      notify.success('Інше');
    });
    expect(String(id)).toMatch(/^notify-/);
    act(() => {
      notify.dismiss(id);
    });
    expect(await screen.findByText('Інше')).toBeInTheDocument();
    expect(screen.queryByText('Відсутність видалено')).toBeNull();
  });

  it('Toaster не завантажився — ті самі сповіщення простим текстом, з дією і власним часом', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onUndo = vi.fn();
    render(<ToasterHost load={broken} />);
    act(() => {
      notify.undo('Заміну скасовано', { onUndo });
      notify.success('Збережено', { duration: 1000 });
    });
    expect(await screen.findByText('Збережено')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Заміну скасовано');

    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Скасувати' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Заміну скасовано')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Збережено')).toBeNull();
  });

  it('довга дія простим текстом: «Публікуємо…» змінюється на результат', async () => {
    render(<ToasterHost load={broken} />);
    let finish!: (value: number) => void;
    act(() => {
      notify.promise(new Promise<number>((resolve) => (finish = resolve)), {
        loading: 'Публікуємо…',
        success: (count) => `Опубліковано ${count}`,
      });
    });
    expect(await screen.findByText('Публікуємо…')).toBeInTheDocument();
    await act(async () => {
      finish(3);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText('Опубліковано 3')).toBeInTheDocument());
  });
});
