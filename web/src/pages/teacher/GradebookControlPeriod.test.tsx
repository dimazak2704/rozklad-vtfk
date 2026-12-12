import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as LiveModule from '@/api/live';
import type { ServerEventMap } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui';
import { DEMO_OVERRIDE_REASON, demoGradebookId, setMockGradebookViewer, simulateRemoteEdit } from '@/mocks/handlers/gradebook';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';

/*
 * Lane 1-1b on the page with the MSW demo gradebooks: the КП column and its breakdown (J-01), the range filter,
 * the gradebook grade scale (D-F1), topics from the phone (D-F3) and live changes from a colleague (J-06).
 * The SSE bus is replaced by a captured handler: a test delivers `journal.changed` like useLiveConnection would.
 */
type JournalHandler = (data: ServerEventMap['journal.changed']) => void;
const journalHandlers = vi.hoisted(() => new Set<JournalHandler>());
vi.mock('@/api/live', async (importOriginal) => {
  const original = await importOriginal<typeof LiveModule>();
  return {
    ...original,
    useServerEvent: (type: string, handler: JournalHandler) => {
      if (type === 'journal.changed') journalHandlers.add(handler);
    },
  };
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderGradebook(discipline = 'СТП', query = '') {
  return renderWithProviders(
    <>
      <Routes>
        <Route
          path="/me/journal/:gradebookId"
          element={
            <>
              <GradebookPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/journal/${demoGradebookId(discipline)}${query}` },
  );
}

/** Телефон: медіазапит «до 768 px» збігається. */
function asPhone() {
  // stubGlobal, not spyOn: the setup's matchMedia is itself a mock, and a changed implementation would outlive the test
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('max-width: 767'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

/** Клітинки стовпця КП1 (рядки йдуть один за одним, у кожному КП1 і КП2). */
const kp1 = (cells: HTMLElement[]) => cells.filter((cell) => cell.getAttribute('aria-label')?.includes(', КП1:'));

async function kpCells() {
  const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
  await waitFor(() => expect(grid.querySelectorAll('[role="gridcell"][data-kind="control-period"]').length).toBeGreaterThan(0));
  return { grid, cells: [...grid.querySelectorAll<HTMLElement>('[role="gridcell"][data-kind="control-period"]')] };
}

beforeEach(() => {
  journalHandlers.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('КП у сітці', () => {
  it('окремий стовпець КП: шапка «КП1», клітинка зі своїм значенням і поясненням для читача екрана', async () => {
    renderGradebook();
    const { grid, cells } = await kpCells();
    expect(within(grid).getByRole('button', { name: /^КП1, 1\.09–31\.10: середнє оцінок періоду$/ })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: /^КП2/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Умовні позначення' })).toHaveTextContent('КП — середнє оцінок періоду');
    const first = cells.find((cell) => cell.getAttribute('aria-label')?.includes('КП1'));
    expect(first).toHaveAttribute('aria-label', expect.stringMatching(/КП1: своє значення 10$/));
    expect(first).toHaveTextContent('10');
  });

  it('у клітинку КП не пишуть: набране не відкриває редактор, а пояснює, де ставлять своє значення', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    const cell = cells[1] as HTMLElement;
    await user.click(cell);
    await user.keyboard('7');
    expect(screen.queryByRole('combobox', { name: /оцінка й позначка/ })).not.toBeInTheDocument();
    expect(await screen.findByText(/КП рахується сам/)).toBeInTheDocument();
  });

  it('подвійний клік — розклад студента: формула, оцінки періоду, своє значення з причиною', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    await user.dblClick(cells[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: 'КП1: Контрольний період 1' });
    expect(within(dialog).getByTestId('kp-formula').textContent).toMatch(/^\d+ = \([\d+,]+\)\/\d+ = [\d,]+ → \d+$/);
    expect(dialog).toHaveTextContent(`Своє значення 10 замість`);
    expect(dialog).toHaveTextContent(DEMO_OVERRIDE_REASON);
    expect(within(dialog).getByRole('list', { name: 'Оцінки періоду' })).toBeInTheDocument();
    // нічого не змінено — зберігати нічого
    expect(within(dialog).getByRole('button', { name: 'Зберегти' })).toBeDisabled();
  });

  it('Enter на клітинці КП відкриває той самий розклад і для перегляду (куратор)', async () => {
    const { groupNamed } = await import('@/mocks/fixtures');
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    (kp1(cells)[1] as HTMLElement).focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: /^КП1/ });
    expect(within(dialog).queryByRole('button', { name: 'Зберегти' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /своє значення/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Як рахувати/ })).not.toBeInTheDocument();
  });

  it('інше округлення одразу видно в переліку студентів, а після збереження — у сітці', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    await user.dblClick(kp1(cells)[1] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: /^КП1/ });
    await user.click(within(dialog).getByRole('button', { name: /^Як рахувати/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'Вгору' }));
    expect(dialog).toHaveTextContent('4,1 → 5');
    const save = within(dialog).getByRole('button', { name: 'Зберегти' });
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^КП1/ })).not.toBeInTheDocument());
    // the server keeps the new rule: the next opening starts from it
    await user.dblClick(kp1(cells)[1] as HTMLElement);
    const again = await screen.findByRole('dialog', { name: /^КП1/ });
    await user.click(within(again).getByRole('button', { name: /^Як рахувати/ }));
    expect(within(again).getByRole('radio', { name: 'Вгору' })).toBeChecked();
  });

  it('своє значення без причини не зберігається; з причиною — видно в сітці', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    const target = kp1(cells).find((cell) => !cell.getAttribute('aria-label')?.includes('своє')) as HTMLElement;
    const who = (target.getAttribute('aria-label') ?? '').split(',')[0] as string;
    await user.dblClick(target);
    const dialog = await screen.findByRole('dialog', { name: /^КП1/ });
    await user.click(within(dialog).getByRole('button', { name: 'Поставити своє значення' }));
    // no value yet: the error sits under the value field, nothing is sent
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByText(/вкажіть своє значення або натисніть «Не змінювати»/)).toBeInTheDocument();
    const value = within(dialog).getByRole('spinbutton', { name: 'Своє значення' });
    expect(value).toHaveAccessibleDescription(/вкажіть своє значення/);
    await user.clear(value);
    await user.type(value, '12');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByText(/своє значення КП ставлять лише з причиною/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /Причина/ }), 'Захистив проєкт достроково');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^КП1/ })).not.toBeInTheDocument());
    const grid = screen.getByRole('grid');
    await waitFor(() => expect(within(grid).getByRole('gridcell', { name: `${who}, КП1: своє значення 12` })).toBeInTheDocument());
  });
});

describe('КП: помилки збереження', () => {
  it('розрахунок щойно змінив хтось інший (409): пояснення, діалог лишається відкритим', async () => {
    server.use(
      http.put(apiPath('/me/journal/columns/:columnId/computation'), () =>
        HttpResponse.json({ status: 409, title: 'Conflict', detail: 'Версія застаріла.' }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();
    renderGradebook();
    const { cells } = await kpCells();
    await user.dblClick(kp1(cells)[1] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: /^КП1/ });
    await user.click(within(dialog).getByRole('button', { name: /^Як рахувати/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'Вниз' }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Розрахунок щойно змінив хтось інший');
    expect(screen.getByRole('dialog', { name: /^КП1/ })).toBeInTheDocument();
  });
});

describe('фільтр за періодом', () => {
  it('«КП1» лишає стовпці першого періоду й сам КП1, «Семестр» повертає все; вибір у адресі', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid } = await kpCells();
    const all = Number(grid.getAttribute('aria-colcount'));
    await user.click(screen.getByRole('radio', { name: 'КП1' }));
    const filtered = await screen.findByRole('grid');
    await waitFor(() => expect(Number(filtered.getAttribute('aria-colcount'))).toBeLessThan(all));
    expect(within(filtered).queryByRole('button', { name: /^КП2/ })).not.toBeInTheDocument();
    expect(within(filtered).getByRole('button', { name: /^КП1/ })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('range=kp1');
    await user.click(screen.getByRole('radio', { name: 'Семестр' }));
    await waitFor(() => expect(Number(screen.getByRole('grid').getAttribute('aria-colcount'))).toBe(all));
    expect(screen.getByTestId('location')).not.toHaveTextContent('range=');
  });

  it('невідомий період в адресі — увесь семестр', async () => {
    renderGradebook('СТП', '?range=kp9');
    await kpCells();
    expect(screen.getByRole('radio', { name: 'Семестр' })).toBeChecked();
  });
});

describe('шкала оцінок журналу (D-F1)', () => {
  it('власник журналу з оцінками бачить, чому шкалу не змінити', async () => {
    const user = userEvent.setup();
    renderGradebook();
    await kpCells();
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Шкала оцінок…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Шкала оцінок' });
    expect(dialog).toHaveTextContent('шкалу змінює адміністратор із зазначенням причини');
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
  });

  it('адміністратор з причиною: оцінки не влазять у 5 балів — пояснення; 100 балів — збережено', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const user = userEvent.setup();
    renderGradebook();
    await screen.findByRole('grid', {}, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Шкала оцінок…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Шкала оцінок' });
    await user.click(within(dialog).getByRole('radio', { name: /^5 балів/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    const reason = await screen.findByRole('dialog', { name: 'Причина змін' });
    await user.type(within(reason).getByRole('textbox'), 'Рішення циклової комісії');
    await user.click(within(reason).getByRole('button', { name: 'Записати' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/шкал/i);
    await user.click(within(dialog).getByRole('radio', { name: /^100 балів/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Шкала оцінок' })).not.toBeInTheDocument());
    expect(await screen.findByText(/шкала 0–100/)).toBeInTheDocument();
  });
});

describe('шкала оцінок: застаріла версія', () => {
  it('журнал щойно змінився (409): пояснення в діалозі, шкала не змінена', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    server.use(
      http.put(apiPath('/me/journal/gradebooks/:id/grade-scale'), () => HttpResponse.json({ status: 409, title: 'Conflict', detail: 'Версія застаріла.' }, { status: 409 })),
    );
    const user = userEvent.setup();
    renderGradebook();
    await screen.findByRole('grid', {}, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Шкала оцінок…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Шкала оцінок' });
    await user.click(within(dialog).getByRole('radio', { name: /^100 балів/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    const reason = await screen.findByRole('dialog', { name: 'Причина змін' });
    await user.type(within(reason).getByRole('textbox'), 'Рішення циклової комісії');
    await user.click(within(reason).getByRole('button', { name: 'Записати' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Журнал щойно змінився');
    expect(screen.getByText(/шкала 1–12/)).toBeInTheDocument();
  });
});

describe('телефон', () => {
  it('стовпець КП: значення студентів і шторка «як вийшло» з рядка', async () => {
    asPhone();
    const user = userEvent.setup();
    const { api } = await import('@/api/client');
    const { columns } = await api.get<{ columns: Array<{ id: string; kind: string; shortTitle: string | null }> }>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
    const kp1 = columns.find((c) => c.kind === 'CONTROL_PERIOD' && c.shortTitle === 'КП1');
    renderGradebook('СТП', `?col=${kp1?.id ?? ''}`);
    const list = await screen.findByRole('list', { name: /^Студенти: КП1/ });
    const rows = within(list).getAllByRole('button', { name: /Як вийшло$/ });
    expect(rows[0]).toHaveAccessibleName(/своє значення 10/);
    await user.click(rows[1] as HTMLElement);
    const sheet = await screen.findByRole('dialog', { name: /^КП1/ });
    expect(within(sheet).getByTestId('kp-formula')).toBeInTheDocument();
  });

  it('тему пари вказують і з телефона, зокрема до початку пари', async () => {
    asPhone();
    const user = userEvent.setup();
    const { api } = await import('@/api/client');
    const { columns } = await api.get<{ columns: Array<{ id: string; kind: string; date: string; state: string }> }>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
    const future = columns.find((c) => c.kind === 'LESSON' && c.state !== 'ORPHANED' && c.date > '2026-11-19');
    renderGradebook('СТП', `?col=${future?.id ?? ''}`);
    await screen.findByRole('list', { name: /^Студенти: / });
    await user.click(screen.getByRole('button', { name: 'Вказати тему' }));
    expect(await screen.findByRole('dialog', { name: /Тема пари/ })).toBeInTheDocument();
  });
});

describe('жива зміна від колеги (J-06)', () => {
  it('змінена клітинка блимає; відкритий редактор цієї клітинки каже, що там тепер', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    const active = grid.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]') as HTMLElement;
    active.focus();
    await user.keyboard('3');
    const editor = await screen.findByRole('combobox', { name: /оцінка й позначка/ });
    const { api } = await import('@/api/client');
    const gradebook = await api.get<{ students: Array<{ student: { id: string } }>; columns: Array<{ id: string; date: string; pair: number | null }> }>(
      `/me/journal/gradebooks/${demoGradebookId('СТП')}`,
    );
    const [row, col] = (active.dataset.pos ?? '').split(':').map(Number) as [number, number];
    // the grid shows the columns in order; the probe takes the id of the focused cell through its label
    const label = active.getAttribute('aria-label') ?? '';
    const column = gradebook.columns.find((c) => label.includes(`${c.date.slice(8, 10)}.${c.date.slice(5, 7)} пара ${c.pair ?? ''}`));
    const change = simulateRemoteEdit(demoGradebookId('СТП'), { columnId: column?.id, studentId: gradebook.students[row - 1]?.student.id, grade: 11 });
    act(() => journalHandlers.forEach((handler) => handler({ gradebookId: demoGradebookId('СТП'), revision: change.revision })));
    expect(await screen.findByText(/Колега Т\. В\. щойно змінив: тепер «11»\. Enter — записати своє, Esc — лишити\./)).toBeInTheDocument();
    expect(editor).toHaveAttribute('aria-describedby');
    expect(col).toBeGreaterThanOrEqual(0);
    expect(grid.querySelector(`[data-pos="${row}:${col}"] [data-testid="cell-flash"]`)).not.toBeNull();
    // Esc leaves the colleague's value
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/щойно змінив/)).not.toBeInTheDocument();
    expect(grid.querySelector(`[data-pos="${row}:${col}"]`)).toHaveTextContent('11');
  });
});
