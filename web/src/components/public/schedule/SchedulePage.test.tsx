import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useFavoritesStore } from '@/stores/favorites';
import { renderWithProviders } from '@/test/render';
import GroupSchedulePage from '@/pages/public/GroupSchedulePage';
import TeacherSchedulePage from '@/pages/public/TeacherSchedulePage';

function renderSchedule(path: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/g/:code" element={<GroupSchedulePage />} />
      <Route path="/t/:id" element={<TeacherSchedulePage />} />
    </Routes>,
    { route: path },
  );
}

/** Відкрити картку першої пари з клавіатури (так само, як Enter на клітинці). */
async function openFirstCard(user: ReturnType<typeof userEvent.setup>) {
  // клітинки зʼявляються після завантаження розкладу (під навантаженням повного прогону — не одразу)
  const cell = await waitFor(
    () => {
      const found = document.querySelector<HTMLElement>('.lesson-cell');
      if (!found) throw new Error('розклад ще не намальовано');
      return found;
    },
    { timeout: 5000 },
  );
  act(() => cell.focus());
  await user.keyboard('{Enter}');
  return screen.findByRole('dialog', { name: /^Деталі:/ }, { timeout: 5000 });
}

describe('«Копіювати посилання» і «Поділитися» ведуть на те, що на екрані', () => {
  async function copied(path: string, item = 'Копіювати посилання'): Promise<string> {
    const user = userEvent.setup();
    const view = renderSchedule(path);
    await waitFor(() => expect(document.querySelector('.lesson-cell')).not.toBeNull(), { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
    const text = await navigator.clipboard.readText();
    view.unmount();
    return text;
  }

  it('інший тиждень і вибране подання — в адресі; підгрупи немає', async () => {
    const link = new URL(await copied('/g/4КІ1?view=week&date=2026-11-12&sub=1'));
    expect(decodeURIComponent(link.pathname)).toBe('/g/4КІ1');
    expect(link.search).toBe('?view=week&date=2026-11-12');
  });

  it('«Поділитися» дає ту саму адресу після тексту дня', async () => {
    expect(await copied('/g/4КІ1?view=week&date=2026-11-12', 'Поділитися')).toMatch(/\n\S+\?view=week&date=2026-11-12$/);
  });

  it('типовий день і подання — коротка адреса', async () => {
    expect(new URL(await copied('/g/4КІ1')).search).toBe('');
  });

  it('подання, запамʼятоване лише в цьому браузері, пишемо', async () => {
    localStorage.setItem('rozklad.scheduleView', 'week');
    expect(new URL(await copied('/g/4КІ1')).search).toBe('?view=week');
  });
});

beforeEach(() => {
  localStorage.clear();
  useFavoritesStore.setState({ favorites: [], recent: [], lastViewed: null });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-11T08:00:00Z'));
});

afterEach(() => vi.useRealTimers());

describe('Картка заняття на сторінках розкладу', () => {
  it('на сторінці групи: викладач і аудиторія — посилання з тим самим поданням на день пари, код групи — текст', async () => {
    const user = userEvent.setup();
    renderSchedule('/g/4КІ1?view=week&date=2026-11-12');
    // перша картка тижня — понеділкова: тиждень той самий, а день — її власний
    const card = await openFirstCard(user);

    const teacher = within(card).getByRole('link', { name: /розклад викладача/ });
    expect(teacher.getAttribute('href')).toMatch(/^\/t\/[^?]+\?view=week&date=2026-11-09$/);
    const room = within(card).queryByRole('link', { name: /розклад аудиторії/ });
    if (room) expect(room.getAttribute('href')).toMatch(/\?view=week&date=2026-11-09$/);
    expect(within(card).queryByRole('link', { name: /розклад групи/ })).not.toBeInTheDocument();
    expect(within(card).getByText('4КІ1').closest('a')).toBeNull();
    // окремого рядка «Розклад викладача · Аудиторія …» більше немає
    expect(within(card).queryByText('Розклад викладача')).not.toBeInTheDocument();
  });

  it('сьогоднішній день у переходах теж пишеться: увечері сторінка без дати відкрила б наступний', async () => {
    const user = userEvent.setup();
    renderSchedule('/g/4КІ1?view=day');
    const card = await openFirstCard(user);
    expect(within(card).getByRole('link', { name: /розклад викладача/ }).getAttribute('href')).toMatch(/\?view=day&date=2026-11-11$/);
  });

  it('на сторінці викладача його імʼя — текст, а група — посилання на її розклад', async () => {
    const user = userEvent.setup();
    const first = renderSchedule('/g/4КІ1?view=week&date=2026-11-12');
    const groupCard = await openFirstCard(user);
    const href = within(groupCard).getByRole('link', { name: /розклад викладача/ }).getAttribute('href')!;
    first.unmount();

    renderSchedule(href);
    const card = await openFirstCard(user);
    expect(within(card).queryByRole('link', { name: /розклад викладача/ })).not.toBeInTheDocument();
    const group = within(card).getByRole('link', { name: /розклад групи/ });
    expect(group.getAttribute('href')).toMatch(/^\/g\/[^?]+\?view=week&date=2026-11-09$/);
  });
});

describe('Рядок контексту в заголовку', () => {
  it('тримає висоту рядка «N замін» ще до завантаження розкладу, щоб тиждень не підстрибував', async () => {
    renderSchedule('/g/4КІ1?view=week&date=2026-11-12');
    const reserve = () => document.querySelector('header [data-slot="meta-reserve"]');
    // заголовок зʼявляється разом із рядком-резервом, ще до клітинок тижня
    await waitFor(() => expect(reserve()).toHaveClass('min-h-8'));
    await waitFor(() => expect(document.querySelector('.lesson-cell')).not.toBeNull(), { timeout: 5000 });
    expect(reserve()).toHaveClass('min-h-8');
  });
});

describe('Підзаголовок викладача', () => {
  it('стоїть окремим рядком під імʼям, не розпирає заголовок і не зникає, поки їде наступний тиждень', async () => {
    const user = userEvent.setup();
    const first = renderSchedule('/g/4КІ1?view=week&date=2026-11-12');
    const groupCard = await openFirstCard(user);
    const href = within(groupCard).getByRole('link', { name: /розклад викладача/ }).getAttribute('href')!;
    first.unmount();

    renderSchedule(href);
    const heading = await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    const details = heading.querySelector('[data-slot="week-details"]');
    await waitFor(() => expect(details).toHaveTextContent(/Веде /), { timeout: 5000 });
    // від довжини «Веде …» не залежить, чи вміщається поруч керування тижнем; на вузькому екрані рядок завжди один
    expect(details).toHaveClass('block', 'w-0', 'min-w-full', 'max-lg:truncate');

    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), async () => {
        await gate;
        return new HttpResponse(null, { status: 503 });
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Наступний тиждень' }));
    await screen.findByRole('button', { name: /^16–20\sлистопада/ });
    expect(details).toBeInTheDocument();
    expect(details).toHaveTextContent(/Веде /);
    answer();
  });
});
