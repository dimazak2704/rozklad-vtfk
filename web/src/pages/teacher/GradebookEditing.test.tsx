import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GradebookAuditDto, GradebookDto, GradebookEntryBatchResponse, Page } from '@/api/types';
import { gridColumns, gridStudents } from '@/components/gradebook/grid-model';
import { ConfirmDialogHost } from '@/components/ui';
import { groupNamed } from '@/mocks/fixtures';
import { demoGradebookId, hideMockGradeScale, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';

function renderGradebook(discipline = 'СТП') {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/journal/:gradebookId" element={<GradebookPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/journal/${demoGradebookId(discipline)}` },
  );
}

/** Клітинка, з якої сітка починає: перший студент і остання пара, що вже почалася. */
async function startCell() {
  const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
  const cell = grid.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
  if (!cell) throw new Error('Немає клітинки у фокусі');
  return { grid, cell, pos: cell.dataset.pos as string };
}
/** Відповідь мок-сервера, яку тест відпускає сам: щоб перевірити, що буває, поки запит ще йде. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** Інший користувач змінює клітинку напряму через API. */
async function foreignWrite(pos: string, grade: number) {
  const { column, student } = await cellIds(pos);
  await api.post(`/me/journal/gradebooks/${demoGradebookId('СТП')}/entries/batch`, {
    atomic: true,
    source: 'GRID',
    ops: [{ opId: crypto.randomUUID(), columnId: column?.id, studentId: student?.student.id, grade, markCode: null }],
  });
}

const cellAt = (grid: HTMLElement, pos: string) => grid.querySelector<HTMLElement>(`[data-pos="${pos}"]`) as HTMLElement;
const saved = () => waitFor(() => expect(screen.queryByText('Зберігаємо…')).not.toBeInTheDocument());

/** Стовпець і студент клітинки за її позицією — щоб змінити її «з іншого компʼютера». */
async function cellIds(pos: string) {
  const gradebook = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
  const [row, col] = pos.split(':').map(Number) as [number, number];
  return { gradebook, column: gridColumns(gradebook.columns, 0)[col], student: gridStudents(gradebook.students, 0)[row - 1] };
}

// повна сторінка з сіткою 25 × 30+ і мок-сервером: у паралельному прогоні всього набору тест іде довше за типові 5 с
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  // шторка історії (vaul) захоплює вказівник, jsdom цього не вміє
  Element.prototype.setPointerCapture ??= () => undefined;
  // четвер 19.11.2026, 10:00 у Києві
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => vi.useRealTimers());

describe('Журнал: редагування з сервером', () => {
  it('оцінку видно одразу, вона зберігається; Ctrl+Z повертає попереднє, Ctrl+Y — знову нове', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const before = cell.textContent ?? '';
    await user.click(cell);
    await user.keyboard('11{Enter}');
    expect(cellAt(grid, pos)).toHaveTextContent('11');
    await saved();
    expect(cellAt(grid, pos)).toHaveTextContent('11');
    expect(screen.getByRole('button', { name: /^Скасувати: .*: 11$/ })).toBeEnabled();

    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(cellAt(grid, pos).textContent).toBe(before));
    expect(screen.getByRole('button', { name: /^Повернути: / })).toBeEnabled();
    await user.keyboard('{Control>}y{/Control}');
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent('11'));
  });

  it('вставка 2 × 2 — один пакет і один крок скасування', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const [row, col] = pos.split(':').map(Number) as [number, number];
    const targets = [`${row}:${col}`, `${row}:${col - 1}`, `${row + 1}:${col}`, `${row + 1}:${col - 1}`];
    const before = targets.map((p) => cellAt(grid, p).textContent);
    await user.click(cellAt(grid, `${row}:${col - 1}`));
    const batches = vi.spyOn(api, 'post');
    await user.paste('4\t5\nн\t6 в');
    await saved();
    expect(batches.mock.calls.filter(([path]) => String(path).endsWith('/entries/batch'))).toHaveLength(1);
    expect(cellAt(grid, `${row}:${col - 1}`)).toHaveTextContent('4');
    expect(cellAt(grid, `${row}:${col}`)).toHaveTextContent('5');
    expect(cellAt(grid, `${row + 1}:${col - 1}`)).toHaveTextContent('н');
    expect(cellAt(grid, `${row + 1}:${col}`)).toHaveTextContent('6в');
    expect(cell).toBeDefined();

    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(targets.map((p) => cellAt(grid, p).textContent)).toEqual(before));
    expect(batches.mock.calls.filter(([path]) => String(path).endsWith('/entries/batch'))).toHaveLength(2);
  });

  it('конфлікт: клітинку змінив хтось інший — видно обидва значення; «Записати моє» перезаписує', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const { column, student } = await cellIds(pos);
    // інший викладач тим часом поставив 3
    await api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${demoGradebookId('СТП')}/entries/batch`, {
      atomic: true,
      source: 'GRID',
      ops: [{ opId: crypto.randomUUID(), columnId: column?.id, studentId: student?.student.id, grade: 3, markCode: null }],
    });
    await user.click(cell);
    await user.keyboard('10{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Клітинку вже змінив хтось інший' });
    expect(within(dialog).getByText('Ваше значення').nextElementSibling).toHaveTextContent('10');
    expect(within(dialog).getByText('Зараз у журналі').nextElementSibling).toHaveTextContent(/^3 · .+ о 10:00$/);
    // відкат: у клітинці не моє 10, доки я не вирішу
    expect(cellAt(grid, pos)).not.toHaveTextContent('10');

    await user.click(within(dialog).getByRole('button', { name: 'Записати моє' }));
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent('10'));
    await saved();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('конфлікт: «Залишити як у журналі» нічого не пише', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const { column, student } = await cellIds(pos);
    await api.post(`/me/journal/gradebooks/${demoGradebookId('СТП')}/entries/batch`, {
      atomic: true,
      source: 'GRID',
      ops: [{ opId: crypto.randomUUID(), columnId: column?.id, studentId: student?.student.id, grade: 2, markCode: null }],
    });
    await user.click(cell);
    await user.keyboard('10{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Клітинку вже змінив хтось інший' });
    await user.click(within(dialog).getByRole('button', { name: 'Залишити як у журналі' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // сітка показує те, що справді в журналі, з його версією: наступна правка вже без конфлікту
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent(/^2$/));
    await user.click(cellAt(grid, pos));
    await user.keyboard('10{Enter}');
    await saved();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cellAt(grid, pos)).toHaveTextContent('10');
  });

  it('Ctrl+Z одразу після Enter, поки запис іде, скасовує саме набране', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const before = cell.textContent ?? '';
    const response = gate();
    server.use(
      http.post(apiPath('/me/journal/gradebooks/:id/entries/batch'), async () => {
        await response.opened;
      }, { once: true }),
    );
    const batches = vi.spyOn(api, 'post');
    await user.click(cell);
    await user.keyboard('11{Enter}');
    expect(cellAt(grid, pos)).toHaveTextContent('11');
    await user.keyboard('{Control>}z{/Control}');
    response.open();
    await waitFor(() => expect(cellAt(grid, pos).textContent).toBe(before));
    await saved();
    expect(batches.mock.calls.filter(([path]) => String(path).endsWith('/entries/batch'))).toHaveLength(2);
    expect(screen.getByRole('button', { name: /^Повернути: .*: 11$/ })).toBeEnabled();
  });

  it('Ctrl+Z після чужої зміни й перечитування журналу — конфлікт, а не тихий перезапис', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderGradebook();
    const { grid, cell, pos } = await startCell();
    await user.click(cell);
    await user.keyboard('11{Enter}');
    await saved();
    await foreignWrite(pos, 7);
    await queryClient.refetchQueries({ queryKey: ['gradebook', 'detail'] });
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent(/^7$/));

    await user.keyboard('{Control>}z{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Клітинку вже змінив хтось інший' });
    expect(within(dialog).getByText('Зараз у журналі').nextElementSibling).toHaveTextContent(/^7 · /);
    await user.click(within(dialog).getByRole('button', { name: 'Залишити як у журналі' }));
    expect(cellAt(grid, pos)).toHaveTextContent(/^7$/);
  });

  it('читання, що почалося до запису, не повертає на екран старе значення', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderGradebook();
    const { grid, cell, pos } = await startCell();
    const stale = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
    const response = gate();
    server.use(
      http.get(apiPath('/me/journal/gradebooks/:id'), async () => {
        await response.opened;
        return HttpResponse.json(stale);
      }, { once: true }),
    );
    const refetch = queryClient.refetchQueries({ queryKey: ['gradebook', 'detail'] });
    await user.click(cell);
    await user.keyboard('11{Enter}');
    await saved();
    response.open();
    await refetch;
    expect(cellAt(grid, pos)).toHaveTextContent('11');
    // і версія в кеші — нова: наступна правка без конфлікту
    await user.click(cellAt(grid, pos));
    await user.keyboard('12{Enter}');
    await saved();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cellAt(grid, pos)).toHaveTextContent('12');
  });

  it('клік повз редактор з неправильним текстом: нічого не записано, причина під сіткою', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const before = cell.textContent;
    const [row, col] = pos.split(':').map(Number) as [number, number];
    await user.click(cell);
    await user.keyboard('абв');
    await user.click(cellAt(grid, `${row + 1}:${col}`));
    expect(await screen.findByText('Не записано «абв»: Позначки «абв» немає в довіднику.')).toBeInTheDocument();
    expect(cellAt(grid, pos).textContent).toBe(before);
  });

  it('«н» і стрілка вниз записують позначку й ведуть на наступний рядок, як у таблицях', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const [row, col] = pos.split(':').map(Number) as [number, number];
    await user.click(cell);
    await user.keyboard('н{ArrowDown}');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(cellAt(grid, pos)).toHaveTextContent(/^н$/);
    await waitFor(() => expect(cellAt(grid, `${row + 1}:${col}`)).toHaveFocus());
    await saved();
  });

  it('оцінка поза шкалою журналу (1–12): редактор пояснює одразу, нічого не надіслано', async () => {
    const user = userEvent.setup();
    const posted = vi.fn();
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.includes('/entries/batch')) posted();
    });
    renderGradebook();
    expect(await screen.findByText('· шкала 1–12')).toBeInTheDocument();
    const { cell } = await startCell();
    await user.click(cell);
    await user.keyboard('1');
    expect(screen.getByText('Оцінка 1–12 або позначка')).toBeInTheDocument();
    await user.keyboard('3{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Оцінка в цьому журналі — від 1 до 12.');
    expect(screen.getByRole('combobox')).toHaveValue('13');
    expect(posted).not.toHaveBeenCalled();
    server.events.removeAllListeners();
  });

  it('відмова сервера: значення відкочено, причина над сіткою, клітинка позначена', async () => {
    // старіший сервер не віддає шкалу: межі знає лише він, і відмову видно над сіткою
    hideMockGradeScale(true);
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    const before = cell.textContent;
    await user.click(cell);
    await user.keyboard('13{Enter}');
    const panel = await screen.findByRole('alert', { name: 'Зміни не збережено' });
    expect(panel).toHaveTextContent('«13» — Оцінка в цьому журналі — ціле число від 1 до 12.');
    expect(cellAt(grid, pos).textContent).toBe(before);
    expect(cellAt(grid, pos)).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(panel).getByRole('button', { name: 'Зрозуміло' }));
    expect(screen.queryByRole('alert', { name: 'Зміни не збережено' })).not.toBeInTheDocument();
  });

  it('вставка з помилками: попередній перегляд до запису, «Записати решту» пише правильні', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, pos } = await startCell();
    const [row, col] = pos.split(':').map(Number) as [number, number];
    await user.click(cellAt(grid, `${row}:${col}`));
    await user.paste('7\nабв');
    const dialog = await screen.findByRole('dialog', { name: /^Вставлено 1 клітинку: одну клітинку записати не можна$/ });
    expect(within(dialog).getByRole('list', { name: 'Клітинки, які не буде записано' })).toHaveTextContent('«абв» — Позначки «абв» немає в довіднику.');
    await user.click(within(dialog).getByRole('button', { name: 'Записати решту (1)' }));
    await waitFor(() => expect(cellAt(grid, `${row}:${col}`)).toHaveTextContent('7'));
  });

  it('коментар до клітинки: Shift+F2, зберегти — кут у клітинці й рядок під сіткою', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    await user.click(cell);
    await user.keyboard('{Shift>}{F2}{/Shift}');
    const dialog = await screen.findByRole('dialog', { name: 'Коментар' });
    await user.type(within(dialog).getByRole('textbox', { name: /Текст коментаря/ }), 'Відпрацював усно');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await saved();
    await waitFor(() => expect(cellAt(grid, pos)).toHaveAccessibleName(/коментар: Відпрацював усно/));
  });

  it('історія клітинки: хто й що змінив; «Повернути це значення» повертає попереднє', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    await user.click(cell);
    await user.keyboard('6{Enter}');
    await saved();
    await user.click(cellAt(grid, pos));
    await user.keyboard('9{Enter}');
    await saved();
    await user.click(cellAt(grid, pos));
    await user.click(screen.getByRole('button', { name: 'Історія клітинки' }));
    const drawer = await screen.findByRole('dialog', { name: 'Історія клітинки' });
    const rows = await within(drawer).findAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/змінив\s+о 10:00/);
    expect(rows[0]).toHaveTextContent('6 → 9');
    await user.click(within(rows[0] as HTMLElement).getByRole('button', { name: 'Повернути це значення: 6' }));
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent('6'));
  });

  it('мітка клітинки з меню міток і мітка студента; зняти мітку', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    await user.click(cell);
    await user.click(screen.getByRole('button', { name: 'Мітка' }));
    await user.click(await screen.findByRole('menuitem', { name: /Відпрацьовано/ }));
    await saved();
    await waitFor(() => expect(cellAt(grid, pos)).toHaveAccessibleName(/мітка «Відпрацьовано»/));

    await user.click(screen.getByRole('button', { name: 'Мітка' }));
    const remote = await screen.findByRole('menuitemcheckbox', { name: /Дистанційне навчання/ });
    const had = remote.getAttribute('aria-checked') === 'true';
    await user.click(remote);
    await waitFor(async () => {
      const gradebook = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
      const { student } = await cellIds(pos);
      expect(gradebook.studentLabels.some((l) => l.studentId === student?.student.id && l.validTo === null)).toBe(!had);
    });
  });

  it('власні стовпці: додати, перейменувати, видалити з підтвердженням (з оцінками — разом з ними)', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid } = await startCell();
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Додати стовпець' }));
    const dialog = await screen.findByRole('dialog', { name: 'Новий стовпець' });
    await user.type(within(dialog).getByRole('textbox', { name: /Назва/ }), 'Контрольна 2');
    await user.type(within(dialog).getByRole('textbox', { name: /Коротко в шапці/ }), 'К2');
    await user.click(within(dialog).getByRole('button', { name: 'Додати стовпець' }));
    const header = await within(grid).findByRole('button', { name: /^Контрольна 2 \(\d\d\.\d\d\)$/ });

    // у новий стовпець — оцінка, потім видалення з підтвердженням
    const col = Number((header.dataset.pos as string).split(':')[1]);
    await user.click(cellAt(grid, `1:${col}`));
    await user.keyboard('12{Enter}');
    await saved();
    await user.click(cellAt(grid, `1:${col}`));
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити «К2»' }));
    const edit = await screen.findByRole('dialog', { name: 'Стовпець «Контрольна 2»' });
    // вид після створення не змінюється (core відповідає 400 на kind)
    expect(within(edit).getByRole('combobox', { name: /Вид/ })).toBeDisabled();
    const title = within(edit).getByRole('textbox', { name: /Назва/ });
    await user.clear(title);
    await user.type(title, 'Контрольна робота 2');
    await user.click(within(edit).getByRole('button', { name: 'Зберегти' }));
    await within(grid).findByRole('button', { name: /^Контрольна робота 2 \(/ });

    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити стовпець…' }));
    const confirmDialog = await screen.findByRole('alertdialog', { name: 'Видалити стовпець?' });
    expect(confirmDialog).toHaveTextContent('У стовпці заповнено 1 клітинку');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Видалити разом з оцінками' }));
    await waitFor(() => expect(within(grid).queryByRole('button', { name: /^Контрольна робота 2/ })).not.toBeInTheDocument());
  });

  it('адміністратор пише лише з причиною, і аудит її зберігає', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, pos } = await startCell();
    await user.click(cell);
    await user.keyboard('8{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Причина змін' });
    await user.type(within(dialog).getByRole('textbox', { name: /Причина/ }), 'Виправлення за заявою');
    await user.click(within(dialog).getByRole('button', { name: 'Записати' }));
    await waitFor(() => expect(cellAt(grid, pos)).toHaveTextContent('8'));
    await saved();
    const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${demoGradebookId('СТП')}/history`);
    expect(history.items[0]?.reason).toBe('Виправлення за заявою');
  });

  it('адміністратор додає стовпець лише з причиною: спершу причина, потім діалог стовпця', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const user = userEvent.setup();
    renderGradebook();
    const { grid } = await startCell();
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Додати стовпець' }));
    const reasonDialog = await screen.findByRole('dialog', { name: 'Причина змін' });
    await user.type(within(reasonDialog).getByRole('textbox', { name: /Причина/ }), 'Заявка викладача');
    await user.click(within(reasonDialog).getByRole('button', { name: 'Записати' }));
    const dialog = await screen.findByRole('dialog', { name: 'Новий стовпець' });
    await user.type(within(dialog).getByRole('textbox', { name: /Назва/ }), 'Модуль 2');
    await user.click(within(dialog).getByRole('button', { name: 'Додати стовпець' }));
    await within(grid).findByRole('button', { name: /^Модуль 2 \(/ });
    const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${demoGradebookId('СТП')}/history`);
    expect(history.items[0]).toMatchObject({ op: 'CONFIG', reason: 'Заявка викладача', after: { title: 'Модуль 2' } });
  });

  it('адміністратор повертає значення з історії з причиною, яку питає сама панель', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const user = userEvent.setup();
    renderGradebook();
    const { cell, pos } = await startCell();
    const { gradebook, column, student } = await cellIds(pos);
    const target = { columnId: column?.id as string, studentId: student?.student.id as string };
    for (const grade of [6, 9]) {
      await api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${gradebook.gradebook.id}/entries/batch`, {
        atomic: true,
        source: 'GRID',
        reason: 'Перенесення з паперу',
        ops: [{ opId: crypto.randomUUID(), ...target, grade }],
      });
    }
    await user.click(cell);
    await user.click(screen.getByRole('button', { name: 'Історія клітинки' }));
    const drawer = await screen.findByRole('dialog', { name: 'Історія клітинки' });
    const rows = await within(drawer).findAllByRole('listitem');
    const restore = within(rows[0] as HTMLElement).getByRole('button', { name: 'Повернути це значення: 6' });
    expect(restore).toBeDisabled();
    await user.type(within(drawer).getByRole('textbox', { name: /Причина змін/ }), 'Помилка під час перенесення');
    await user.click(restore);
    await waitFor(async () => {
      const history = await api.get<Page<GradebookAuditDto>>(`/me/journal/gradebooks/${gradebook.gradebook.id}/history`, target);
      expect(history.items[0]).toMatchObject({ reason: 'Помилка під час перенесення', after: { grade: 6 } });
    });
  });

  it('куратор: без панелі дій, сітка лише для читання, набір нічого не відкриває', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell } = await startCell();
    expect(grid).toHaveAttribute('aria-readonly', 'true');
    expect(screen.queryByRole('toolbar', { name: 'Дії з журналом' })).not.toBeInTheDocument();
    await user.click(cell);
    await user.keyboard('5');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    // читати й вивантажувати журнал куратор може: CSV і друк — у «⋯»
    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    expect(await screen.findByRole('menuitem', { name: 'Завантажити CSV' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Друк (A4, альбомна)' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Додати стовпець' })).not.toBeInTheDocument();
  });
});
