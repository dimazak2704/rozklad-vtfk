import { screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { addDays, todayInKyiv } from '@/lib/date';
import MyDayPage from './MyDayPage';

const krentsin = teacherNamed('Кренцін');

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
});
