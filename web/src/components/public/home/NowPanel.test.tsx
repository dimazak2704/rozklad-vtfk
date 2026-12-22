import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { useFavoritesStore } from '@/stores/favorites';
import { renderWithProviders } from '@/test/render';
import { NowPanel } from './NowPanel';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: { type: 'GROUP', id: DEMO_WEEK.owner.id, label: '4КІ1', url: '/g/4КІ1' } });
  // у демо-тижні в понеділок 2 парою — НДЕКСМ, Непийвода М.В. (коротка форма коледжу, без пробілу)
  server.use(http.get(apiPath('/public/schedule/:type/:id'), () => HttpResponse.json(DEMO_WEEK)));
});

afterEach(() => {
  vi.useRealTimers();
  useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: null });
});

describe('NowPanel: заняття своєї групи', () => {
  it('пише викладача так само, як сітка й список дня: «Непийвода М. В.», а не сиру коротку форму', async () => {
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    renderWithProviders(<NowPanel />);
    const place = await screen.findByText(/Непийвода/, { selector: 'p' }, { timeout: 5000 });
    expect(place.textContent).toMatch(/Непийвода М\.\s?В\./u);
    expect(place.textContent).not.toContain('М.В.');
  });

  it('після пар: речення про наступний день закінчується однією крапкою, навіть коли викладач з ініціалами', async () => {
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    const days = DEMO_WEEK.days.map((day) => ({
      ...day,
      lessons: day.lessons.map((lesson) => ({ ...lesson, teacher: { id: 't-bur', shortName: 'Бурбела О.С.', displayName: 'Бурбела О.С.' } })),
    }));
    server.use(http.get(apiPath('/public/schedule/:type/:id'), () => HttpResponse.json({ ...DEMO_WEEK, days })));
    renderWithProviders(<NowPanel />);
    const line = await screen.findByText(/перша о \d/, {}, { timeout: 5000 });
    expect(line.textContent).toMatch(/О\.\s?С\.$/u);
    expect(line.textContent).not.toMatch(/\.\.$/);
  });
});
