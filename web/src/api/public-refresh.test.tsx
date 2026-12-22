import { act, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { SCHEDULE_REFRESH_MS, usePublicSchedule } from './public';

/** Сторінка розкладу, якої ніхто не чіпає: показує, що прийшло останнім. */
function OpenPage({ from, to }: { from: string; to: string }) {
  const query = usePublicSchedule('GROUP', 'g-1', from, to);
  return <p>відповідь {(query.data as unknown as { answer: number } | undefined)?.answer ?? '—'}</p>;
}

describe('usePublicSchedule: відкрита сторінка', () => {
  let asked = 0;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    asked = 0;
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), () => {
        asked += 1;
        return HttpResponse.json({ answer: asked });
      }),
    );
  });
  afterEach(() => vi.useRealTimers());

  it('поточний тиждень сам підхоплює нове розпорядження, без дотику до сторінки', async () => {
    renderWithProviders(<OpenPage from="2026-11-09" to="2026-11-13" />);
    expect(await screen.findByText('відповідь 1')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(SCHEDULE_REFRESH_MS));
    expect(await screen.findByText('відповідь 2')).toBeInTheDocument();
  });

  it('минулий тиждень не перепитує: він уже не зміниться', async () => {
    renderWithProviders(<OpenPage from="2026-11-02" to="2026-11-06" />);
    expect(await screen.findByText('відповідь 1')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(5 * SCHEDULE_REFRESH_MS));
    expect(asked).toBe(1);
  });
});
