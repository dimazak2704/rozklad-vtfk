import { act, screen } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import BellsPage from './BellsPage';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('«Дзвінки»: фонове оновлення не вдалося', () => {
  it('час пар лишається, а рядок каже про збій', async () => {
    const { queryClient } = renderWithProviders(<BellsPage />, { route: '/bells' });
    const times = await screen.findAllByText(/08:30/);
    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(() => queryClient.refetchQueries());
    expect(screen.getAllByText(/08:30/)).toHaveLength(times.length);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Не вдалося оновити дзвінки, показано попередні дані.', { exact: false })).toBeInTheDocument();
  });
});
