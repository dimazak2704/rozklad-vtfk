import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeDto, MeDto } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { addDays, todayInKyiv } from '@/lib/date';
import MyDayPage from './MyDayPage';

const krentsin = teacherNamed('Кренцін');

// навчальний понеділок, 10:00 за Києвом: на канікулах і влітку демо-викладач не має ні пар, ні замін
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('кабінет без привʼязаного викладача', () => {
  it('пояснення й шлях далі; замін, розкладу й Telegram викладача не питаємо', async () => {
    const asked: string[] = [];
    const refuse = ({ request }: { request: Request }) => {
      asked.push(new URL(request.url).pathname);
      return problem({ status: 403, slug: 'forbidden', detail: 'Обліковий запис не повʼязано з викладачем.' });
    };
    const me: MeDto = { userId: 'u-1', username: 'office', roles: ['TEACHER'], teacher: null };
    server.use(
      http.get(apiPath('/me'), () => HttpResponse.json(me)),
      http.get(apiPath('/me/changes'), refuse),
      http.get(apiPath('/me/schedule'), refuse),
      http.get(apiPath('/notify/bindings/me'), refuse),
    );
    renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByText('Обліковий запис ще не повʼязаний з викладачем.', {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.queryByText(/Немає доступу/)).not.toBeInTheDocument();
    expect(asked).toEqual([]);
  });
});

describe('кабінет: нижній блок', () => {
  it('лише запит, що чекає відповіді, і бот вимкнено — порожнього блоку з лінією немає', async () => {
    const [sample] = changesForTeacher(krentsin.id, new Date());
    const request = {
      ...(sample as ChangeDto),
      id: 'request',
      date: addDays(todayInKyiv(), 3),
      status: 'PENDING_CONFIRMATION',
      approvalMode: 'CONFIRM',
      teacherAnswer: null,
      supersededBy: null,
    } as ChangeDto;
    server.use(http.get(apiPath('/me/changes'), () => Response.json([request])));
    const { container } = renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByRole('article', { name: /^Запит на заміну/ }, { timeout: 10_000 })).toBeInTheDocument();
    const footer = container.querySelector('[data-my-footer]');
    // без дітей CSS `:empty` ховає і лінію, і відступ
    expect(footer).toBeEmptyDOMElement();
    expect(footer).toHaveClass('empty:hidden');
  });

  it('є що показати — блок на місці', async () => {
    server.use(http.get(apiPath('/me/changes'), () => Response.json([])));
    const { container } = renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByText(/Нових запитів на заміну немає/, {}, { timeout: 10_000 })).toBeInTheDocument();
    await waitFor(() => expect(container.querySelector('[data-my-footer]')).not.toBeEmptyDOMElement());
  });

  it('без Telegram «Мої заміни» на планшеті — на всю ширину, а не в половині з порожнечею поруч', async () => {
    server.use(http.get(apiPath('/me/changes'), () => Response.json([])));
    const { container } = renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByText(/Нових запитів на заміну немає/, {}, { timeout: 10_000 })).toBeInTheDocument();
    const footer = container.querySelector('[data-my-footer]');
    expect(footer).not.toHaveClass('md:grid-cols-2');
    expect(footer).toHaveClass('lg:grid-cols-2');
  });
});

describe('кабінет: «зараз» вантажиться', () => {
  it('поки відсутності не прийшли, місце під «зараз» тримає заготовка, а запити не стрибають донизу потім', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(apiPath('/me/absences'), async () => {
        await gate;
        return Response.json([]);
      }),
    );
    const { container } = renderWithProviders(<MyDayPage />, { route: '/me' });
    await screen.findAllByRole('article', {}, { timeout: 10_000 });
    const overview = container.querySelector('.teacher-overview');
    // перший елемент огляду — заготовка тієї ж ширини, що й «зараз»; запити стоять після неї
    await waitFor(() => expect(overview?.firstElementChild).toHaveClass('teacher-clock', 'bg-skeleton'));
    expect(overview?.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    release();
    expect(await screen.findByRole('region', { name: 'Стан навчального дня' }, { timeout: 10_000 })).toBe(overview?.firstElementChild);
  });
});

describe('кабінет: фонове оновлення не вдалося', () => {
  it('«зараз», мої пари й заміни лишаються, а про збій каже один рядок', async () => {
    const { queryClient } = renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByRole('heading', { name: 'Мої пари' }, { timeout: 10_000 })).toBeInTheDocument();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const before = screen.getAllByRole('listitem').length;

    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(() => queryClient.refetchQueries());

    expect(screen.queryByText(/Не вдалося відкрити кабінет/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(before);
    expect(screen.getAllByText(/Не вдалося/)).toHaveLength(1);
    expect(screen.getByText('Не вдалося оновити розклад, показано попередні дані.', { exact: false })).toBeInTheDocument();
  });
});

describe('кабінет: відкрили без інтернету', () => {
  afterEach(() => act(() => onlineManager.setOnline(true)));

  it('каже про це, а зі звʼязком відкривається сам', async () => {
    onlineManager.setOnline(false);
    renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByText('Немає інтернету')).toBeInTheDocument();
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByRole('heading', { name: 'Мої пари' }, { timeout: 10_000 })).toBeInTheDocument();
  });
});

describe('кабінет: дні, на які я відсутній', () => {
  it('над тижнем — один рядок, доки пари ще мої', async () => {
    server.use(
      http.get(apiPath('/me/absences'), () =>
        HttpResponse.json([{ id: 'a', teacher: krentsin, dateFrom: '2026-11-10', dateTo: '2026-11-11', pairs: null, reasonCategory: 'SICK_LEAVE', comment: null, source: 'WEB', status: 'ACTIVE', createdBy: null, createdAt: '2026-11-09T07:00:00Z', version: 0 }]),
      ),
    );
    renderWithProviders(<MyDayPage />, { route: '/me' });
    expect(await screen.findByText(/^Ви відсутні 10–11\s+листопада\. Що буде з вашими парами, вирішить диспетчер\.$/, {}, { timeout: 10_000 })).toBeInTheDocument();
  });
});
