import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { FinalFormulaDto, FinalsDto } from '@/api/finals';
import type { GradebookDto, GradebookEntryBatchResponse } from '@/api/types';
import { ConfirmDialogHost, notify } from '@/components/ui';
import { setMockFinalsClosed } from '@/mocks/finals-state';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';

/*
 * Lane 3-1b on the page with the MSW demo gradebook «СТП»: the pinned final column and its explanation (J-03),
 * closing the sheet with the checklist and the write lock after it, the admin reopening, the anomaly hint (J-13),
 * the phone list of finals and the tablet tap picker (J-09).
 */

const STP = () => demoGradebookId('СТП');

function renderGradebook() {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/journal/:gradebookId" element={<GradebookPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/journal/${STP()}` },
  );
}

/** Медіазапити: `phone` — до 768 px, `touch` — палець (планшет). */
function media({ phone = false, touch = false }: { phone?: boolean; touch?: boolean }) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: (phone && query.includes('max-width: 767')) || (touch && query.includes('pointer: coarse') && !query.includes('max-height')),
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

async function openGrid() {
  const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
  await waitFor(() => expect(grid.querySelectorAll('[data-final="cell"] button').length).toBeGreaterThan(0), { timeout: 5000 });
  return grid;
}

async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
  return screen.findByRole('menu');
}

const startCell = (grid: HTMLElement) => grid.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]') as HTMLElement;

vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('підсумкова в сітці', () => {
  it('закріплений стовпець «Підс.»; поповер пояснює «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5» і веде до формули', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await openGrid();
    expect(within(grid).getByRole('columnheader', { name: 'Підсумкова за семестр' })).toBeInTheDocument();
    const book = await api.get<GradebookDto>(`/me/journal/gradebooks/${STP()}`);
    const second = book.students[1]?.student.shortName as string;
    const trigger = within(grid).getByRole('button', { name: `${second}, підсумкова: 5: як вийшла` });
    await user.click(trigger);
    const popover = await screen.findByRole('dialog', { name: `${second}: як вийшла підсумкова` });
    expect(within(popover).getByText('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5')).toBeInTheDocument();
    expect(popover).toHaveTextContent('Середнє КП, округлення до найближчого — як у коледжі.');
    expect(within(popover).getByRole('link', { name: 'Змінити формулу' })).toHaveAttribute('href', `/me/journal/settings?gradebook=${STP()}`);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('Tab з клітинки — до підсумкової цього студента (лише її кнопка в порядку Tab)', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await openGrid();
    await user.click(startCell(grid));
    const tabbable = [...grid.querySelectorAll<HTMLElement>('[data-final="cell"] button')].filter((button) => button.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    await user.tab();
    expect(tabbable[0]).toHaveFocus();
  });

  it('куратор бачить підсумкову, але не закриває відомість і не має посилання на формулу', async () => {
    const user = userEvent.setup();
    setMockGradebookViewer({ teacherId: (await import('@/mocks/fixtures')).groupNamed('4КІ1').curator?.id as string, admin: false });
    renderGradebook();
    const grid = await openGrid();
    await user.click(grid.querySelectorAll<HTMLElement>('[data-final="cell"] button')[1] as HTMLElement);
    const popover = await screen.findByRole('dialog', { name: /як вийшла підсумкова$/ });
    expect(within(popover).queryByRole('link', { name: 'Змінити формулу' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    const menu = await openMore(user);
    expect(within(menu).queryByRole('menuitem', { name: 'Закрити відомість…' })).not.toBeInTheDocument();
  });
});

describe('закриття відомості', () => {
  it('чек-лист → закрито: замок у шапці, сітка лише для перегляду, пункту закриття більше немає', async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(notify, 'success');
    await closableFormula();
    renderGradebook();
    const grid = await openGrid();
    expect(grid).not.toHaveAttribute('aria-readonly');
    const menu = await openMore(user);
    await user.click(within(menu).getByRole('menuitem', { name: 'Закрити відомість…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Закрити відомість' });
    const checks = await within(dialog).findByRole('list', { name: 'Перевірки перед закриттям' });
    const rows = within(checks).getAllByRole('listitem');
    // блокерів немає: попередження сервера першими, потім гаразд
    expect(rows.map((row) => row.dataset.severity)).toEqual(['WARNING', 'WARNING', 'OK', 'OK', 'OK']);
    expect(checks).toHaveTextContent(/Попереду ще пар за розкладом: \d+\. Після закриття оцінки за них не поставити\./);
    expect(checks).toHaveTextContent('Формула «Середній бал, округлення до найближчого».');
    expect(checks).toHaveTextContent('Академборгів не відкриється.');
    await user.click(within(dialog).getByRole('button', { name: 'Закрити відомість' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Закрити відомість' })).not.toBeInTheDocument());
    expect(success).toHaveBeenCalledWith(expect.stringMatching(/^Відомість закрито/));
    expect(await screen.findByText('Відомість закрито')).toBeInTheDocument();
    expect(screen.getByTestId('finals-lock-note')).toHaveTextContent(/^Відомість закрито .*: оцінки лише для перегляду\. Відкрити її знову може адміністратор\.$/);
    await waitFor(() => expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true'));
    expect(screen.getByRole('columnheader', { name: 'Підсумкова за семестр, відомість закрито' })).toBeInTheDocument();
    const after = await openMore(user);
    expect(within(after).queryByRole('menuitem', { name: 'Закрити відомість…' })).not.toBeInTheDocument();
  });

  it('блокер у чек-листі: кнопка неактивна й сказано, що виправити', async () => {
    const user = userEvent.setup();
    // посеред семестру КП2 ще не в усіх: типова формула (середнє КП) дає «н/а» частині студентів
    renderGradebook();
    await openGrid();
    await user.click(within(await openMore(user)).getByRole('menuitem', { name: 'Закрити відомість…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Закрити відомість' });
    const first = (await within(dialog).findAllByRole('listitem'))[0];
    expect(first).toHaveAttribute('data-severity', 'BLOCKER');
    expect(first).toHaveTextContent(/^Не дає закрити: Немає підсумкової в \d+ студентів/);
    expect(dialog).toHaveTextContent('Спершу виправте те, що позначено хрестиком');
    expect(within(dialog).getByRole('button', { name: 'Закрити відомість' })).toBeDisabled();
  });

  it('журнал щойно змінився (409): помилка у вікні, вікно лишається', async () => {
    const user = userEvent.setup();
    server.use(
      // перевірка (dryRun) — як завжди, саме закриття — 409
      http.post(apiPath('/me/journal/gradebooks/:id/close'), async ({ request }) => {
        const body = (await request.clone().json()) as { dryRun?: boolean };
        if (body.dryRun) return undefined;
        return HttpResponse.json(
          { type: 'urn:rozklad:problem:stale-data', title: 'Дані змінилися', status: 409, detail: 'Відомість щойно змінив хтось інший. Оновіть сторінку й спробуйте ще раз.' },
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }),
    );
    await closableFormula();
    renderGradebook();
    await openGrid();
    await user.click(within(await openMore(user)).getByRole('menuitem', { name: 'Закрити відомість…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Закрити відомість' });
    const submit = within(dialog).getByRole('button', { name: 'Закрити відомість' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Відомість щойно змінив хтось інший');
  });

  it('відомість закрили в іншій вкладці: запис відмовлено зрозумілим повідомленням, сторінка стає лише для перегляду', async () => {
    const user = userEvent.setup();
    const error = vi.spyOn(notify, 'error');
    renderGradebook();
    const grid = await openGrid();
    setMockFinalsClosed(STP(), { at: '2026-11-19T07:55:00Z', by: 'Кренцін' });
    await user.click(startCell(grid));
    await user.keyboard('9{Enter}');
    await waitFor(() => expect(error).toHaveBeenCalledWith('Відомість закрито: зміни не збережено. Відкрити її знову може адміністратор.'));
    expect(await screen.findByText('Відомість закрито')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true'));
  });

  it('адміністратор відкриває закриту відомість із причиною', async () => {
    const user = userEvent.setup();
    setMockFinalsClosed(STP(), { at: '2026-11-19T07:55:00Z', by: 'Кренцін' });
    setMockGradebookViewer({ teacherId: null, admin: true });
    renderGradebook();
    await openGrid();
    expect(await screen.findByTestId('finals-lock-note')).toHaveTextContent(/оцінки лише для перегляду\.$/);
    await user.click(within(await openMore(user)).getByRole('menuitem', { name: 'Відкрити відомість…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Відкрити відомість' });
    const submit = within(dialog).getByRole('button', { name: 'Відкрити відомість' });
    expect(submit).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox', { name: /Причина/ }), 'Перездача після хвороби');
    await user.click(submit);
    await waitFor(() => expect(screen.queryByText('Відомість закрито')).not.toBeInTheDocument());
    expect(screen.queryByTestId('finals-lock-note')).not.toBeInTheDocument();
    const finals = await api.get<FinalsDto>(`/me/journal/gradebooks/${STP()}/finals`);
    expect(finals.state.closed).toBe(false);
  });
});

describe('підказка аномалій і попередження пакета', () => {
  it('«55» у журналі до 12: «Мабуть, 5?», Enter ставить 5', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await openGrid();
    const cell = startCell(grid);
    const pos = cell.dataset.pos as string;
    await user.click(cell);
    await user.keyboard('55');
    expect(await screen.findByTestId('anomaly-hint')).toHaveTextContent('Мабуть, 5? Enter — поставити.');
    expect(screen.getByRole('combobox')).toHaveAccessibleDescription(/Мабуть, 5\?/);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(grid.querySelector(`[data-pos="${pos}"]`)).toHaveTextContent('5'));
    expect(grid.querySelector(`[data-pos="${pos}"]`)).not.toHaveTextContent('55');
  });

  it('кнопка «Поставити 5» міняє набране на підказку', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await openGrid();
    await user.click(startCell(grid));
    await user.keyboard('55');
    await user.click(screen.getByRole('button', { name: 'Поставити 5' }));
    expect(screen.getByRole('combobox')).toHaveValue('5');
    expect(screen.queryByTestId('anomaly-hint')).not.toBeInTheDocument();
  });

  it('сервер записав, але попередив (студент в академвідпустці): жовте сповіщення з його реченням', async () => {
    const user = userEvent.setup();
    const warning = vi.spyOn(notify, 'warning');
    server.use(
      http.post(apiPath('/me/journal/gradebooks/:id/entries/batch'), async ({ request }) => {
        const body = (await request.json()) as { ops: Array<{ opId: string; columnId: string; studentId: string; grade: number }> };
        const ops = body.ops;
        const response: GradebookEntryBatchResponse = {
          revision: 999,
          results: ops.map((op) => ({ opId: op.opId, status: 'APPLIED', entry: { id: `e-${op.opId}`, columnId: op.columnId, studentId: op.studentId, grade: op.grade, markId: null, comment: null, labelId: null, overrideReason: null, version: 1, updatedAt: '2026-11-19T08:00:00Z', updatedBy: 'Кренцін' } })),
          warnings: ops.map((op) => ({ opId: op.opId, columnId: op.columnId, studentId: op.studentId, code: 'STUDENT_ON_LEAVE', detail: 'Студент зараз в академвідпустці: перевірте, чи оцінка за цю дату.' })),
        };
        return HttpResponse.json(response);
      }),
    );
    renderGradebook();
    const grid = await openGrid();
    await user.click(startCell(grid));
    await user.keyboard('9{Enter}');
    await waitFor(() => expect(warning).toHaveBeenCalledWith('Студент зараз в академвідпустці: перевірте, чи оцінка за цю дату.'));
  });
});

describe('телефон і планшет', () => {
  it('телефон: «Підсумкові» в меню — список студентів, дотик розгортає пояснення', async () => {
    media({ phone: true });
    const user = userEvent.setup();
    renderGradebook();
    await screen.findByRole('list', { name: /^Студенти: / }, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    // на телефоні «Ще дії» — шторка з кнопками (MoreMenu), а не меню
    await user.click((await screen.findByText('Підсумкові')).closest('button, [role="menuitem"]') as HTMLElement);
    const sheet = await screen.findByRole('dialog', { name: 'Підсумкові за семестр' });
    const rows = within(within(sheet).getByRole('list', { name: 'Підсумкові студентів' })).getAllByRole('button');
    await user.click(rows[1] as HTMLElement);
    expect(rows[1]).toHaveAttribute('aria-expanded', 'true');
    expect(within(sheet).getByText('5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5')).toBeInTheDocument();
  });

  it('планшет: дотик пальцем до клітинки відкриває шторку оцінок; оцінка записується зі «Скасувати»', async () => {
    media({ touch: true });
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderGradebook();
    const grid = await openGrid();
    const cell = startCell(grid);
    const pos = cell.dataset.pos as string;
    fireEvent.pointerDown(cell, { pointerType: 'touch', clientX: 10, clientY: 10 });
    fireEvent.pointerUp(cell, { pointerType: 'touch', clientX: 10, clientY: 10 });
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: '7' }));
    await waitFor(() => expect(grid.querySelector(`[data-pos="${pos}"]`)).toHaveTextContent('7'));
    await waitFor(() => expect(undo).toHaveBeenCalledWith(expect.stringMatching(/: 7$/), expect.anything()));
  });

  it('планшет: палець зрушив (прокрутка) — шторки немає', async () => {
    media({ touch: true });
    renderGradebook();
    const grid = await openGrid();
    const cell = startCell(grid);
    fireEvent.pointerDown(cell, { pointerType: 'touch', clientX: 10, clientY: 10 });
    fireEvent.pointerMove(cell, { pointerType: 'touch', clientX: 10, clientY: 60 });
    fireEvent.pointerUp(cell, { pointerType: 'touch', clientX: 10, clientY: 60 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

/** Формула «середній бал»: підсумкова є в кожного студента демо, відомість можна закрити посеред семестру. */
async function closableFormula() {
  const formula = await api.get<FinalFormulaDto>(`/me/journal/gradebooks/${STP()}/final-formula`);
  await api.put(`/me/journal/gradebooks/${STP()}/final-formula`, { ...formula, preset: 'GRADES_AVERAGE', kpWeights: [], reason: null });
}
