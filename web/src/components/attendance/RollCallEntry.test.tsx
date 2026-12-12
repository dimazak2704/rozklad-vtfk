import { screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import type { JournalTodayDto } from '@/api/attendance';
import { api } from '@/api/client';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { RollCallEntry } from './RollCallEntry';

const TIMEOUT = { timeout: 10_000 };

describe('«Відмітити присутність» у «Мій розклад»', () => {
  it('під час пари веде на поточну пару', async () => {
    setMockStandTime('2026-11-30T08:02:00Z');
    renderWithProviders(<RollCallEntry />);
    const link = await screen.findByRole('link', { name: 'Відмітити присутність' }, TIMEOUT);
    expect(link).toHaveAttribute('href', '/me/journal/now');
    expect(screen.getByText('Зараз 2 пара — СТП, 4КІ1, присутність ще не відмічено.')).toBeInTheDocument();
  });

  it('до пари називає наступну і час', async () => {
    setMockStandTime('2026-11-30T07:00:00Z');
    renderWithProviders(<RollCallEntry />);
    expect(await screen.findByText('Далі 2 пара о 09:40 — СТП, 4КІ1.', {}, TIMEOUT)).toBeInTheDocument();
  });

  it('після пар — остання невідмічена, за її стовпцем', async () => {
    setMockStandTime('2026-11-30T12:00:00Z');
    const today = await api.get<JournalTodayDto>('/me/journal/today');
    const last = today.pairs.filter((pair) => !pair.attendanceTaken).at(-1)!;
    renderWithProviders(<RollCallEntry />);
    const link = await screen.findByRole('link', { name: 'Відмітити присутність' }, TIMEOUT);
    expect(link).toHaveAttribute('href', `/me/journal/now?columnId=${last.lessons[0]!.columnId}`);
    expect(screen.getByText(new RegExp(`^${last.number} пара — .+: присутність не відмічено\\.$`))).toBeInTheDocument();
  });

  it('без пар сьогодні чи з помилкою сервера блоку немає', async () => {
    setMockStandTime('2026-12-30T10:00:00Z');
    const empty = renderWithProviders(<RollCallEntry />);
    await waitFor(() => expect(empty.queryClient.isFetching()).toBe(0), TIMEOUT);
    expect(empty.container).toBeEmptyDOMElement();
    empty.unmount();

    server.use(http.get(apiPath('/me/journal/today'), () => HttpResponse.json({ status: 500 }, { status: 500 })));
    const failed = renderWithProviders(<RollCallEntry />);
    await waitFor(() => expect(failed.queryClient.isFetching()).toBe(0), TIMEOUT);
    expect(failed.container).toBeEmptyDOMElement();
  });
});
