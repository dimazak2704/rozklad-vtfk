import { act, fireEvent, render, screen } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { EditorToolbar } from './EditorToolbar';
import { useEditorUrlState } from './useEditorUrlState';

/** Панель, підключена до адреси так само, як на сторінці розкладу. */
function Page() {
  const [url, setUrl] = useEditorUrlState();
  return (
    <EditorToolbar
      view={url.view}
      onViewChange={(view) => setUrl({ view, filters: { ...url.filters, query: '' } })}
      filters={url.filters}
      onFiltersChange={(filters) => setUrl({ filters })}
      departments={[]}
      shown={1}
      total={2}
      searchRef={{ current: null }}
      editable={false}
      canUndo={false}
      canRedo={false}
      undoLabel={null}
      redoLabel={null}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onAdd={vi.fn()}
    />
  );
}

type Router = ReturnType<typeof createBrowserRouter>;
let router: Router;

const field = () => screen.getByRole('searchbox', { name: 'Пошук у сітці' });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const query = () => new URLSearchParams(window.location.search).get('q');
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const go = (to: string | number, options?: { replace?: boolean }) =>
  act(async () => {
    await (typeof to === 'number' ? router.navigate(to) : router.navigate(to, options));
  });

/** Справжній роутер браузера: історія йде вперед одразу, а сторінка перемальовується пізніше. */
async function open(address: string) {
  window.history.replaceState(null, '', address);
  router = createBrowserRouter([
    { path: '/admin/timetable', element: <Page /> },
    { path: '/admin/load', element: <p>Навантаження</p> },
  ]);
  render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  );
  await wait(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  router.dispose();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('пошук у сітці: поле веде, адреса наздоганяє', () => {
  // w10 planning-3: значення поля бралося з адреси й на слабкому компʼютері губило літери («4К2»)
  it('набране видно в полі ще до того, як воно потрапить в адресу', async () => {
    await open('/admin/timetable');
    type('4');
    type('4К');
    type('4КІ2');
    expect(field()).toHaveValue('4КІ2');
    expect(query()).toBeNull();
    await wait(200);
    expect(query()).toBe('4КІ2');
    expect(field()).toHaveValue('4КІ2');
  });

  it('літери, набрані, поки попередній запис у дорозі, лишаються і теж потрапляють в адресу', async () => {
    await open('/admin/timetable');
    type('4К');
    // запис і наступна літера — до того, як сторінка перемалюється
    await act(async () => {
      vi.advanceTimersByTime(200);
      expect(query()).toBe('4К');
      type('4КІ2');
      await Promise.resolve();
    });
    expect(field()).toHaveValue('4КІ2');
    await wait(200);
    expect(query()).toBe('4КІ2');
  });

  it('літери, набрані одразу після зміни подання, не стирає її пізній перехід', async () => {
    await open('/admin/timetable?q=4КІ2');
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Викладачі' }));
      type('Кре');
      await Promise.resolve();
    });
    expect(field()).toHaveValue('Кре');
    await wait(200);
    expect(window.location.search).toContain('view=teacher');
    expect(query()).toBe('Кре');
  });

  it('«Показати всіх», інше подання й посилання ззовні ставлять у поле свій пошук', async () => {
    await open('/admin/timetable?q=4КІ2');
    fireEvent.click(screen.getByRole('button', { name: 'Показати всіх' }));
    await wait(0);
    expect(field()).toHaveValue('');

    // подання змінили раніше, ніж минула пауза: код групи не йде за ним до викладачів
    type('4К');
    fireEvent.blur(field());
    fireEvent.click(screen.getByRole('radio', { name: 'Викладачі' }));
    await wait(1000);
    expect(field()).toHaveValue('');
    expect(query()).toBeNull();

    await go('/admin/timetable?q=1ОБ', { replace: true });
    expect(field()).toHaveValue('1ОБ');
  });

  it('«Назад» повертає пошук попереднього запису, а запізнілий запис його не переписує', async () => {
    await open('/admin/timetable?q=4КІ1');
    await go('/admin/timetable?q=4КІ2');
    type('4КІ2 ще');
    window.history.back();
    await vi.waitFor(() => expect(query()).toBe('4КІ1'));
    await wait(1000);
    expect(field()).toHaveValue('4КІ1');
    expect(query()).toBe('4КІ1');
  });

  it('перехід на іншу сторінку під час паузи не скасовується', async () => {
    await open('/admin/timetable');
    type('4К');
    await act(async () => {
      void router.navigate('/admin/load');
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    await wait(1000);
    expect(window.location.pathname + window.location.search).toBe('/admin/load');
    expect(screen.getByText('Навантаження')).toBeInTheDocument();
  });

  it('фільтр і вихід із поля забирають щойно набране з собою', async () => {
    await open('/admin/timetable');
    type('4КІ');
    fireEvent.blur(field());
    await wait(0);
    expect(query()).toBe('4КІ');

    type('4КІ2');
    fireEvent.click(screen.getByRole('button', { name: /^Фільтр/ }));
    fireEvent.click(screen.getByRole('button', { name: '4 курс' }));
    await wait(0);
    expect(query()).toBe('4КІ2');
    expect(new URLSearchParams(window.location.search).get('course')).toBe('4');
    expect(field()).toHaveValue('4КІ2');
  });
});
