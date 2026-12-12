import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { useGradebook } from '@/api/gradebook';
import type { GradebookAuditDto } from '@/api/types';
import { notify } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { groupNamed, teacherNamed } from '@/mocks/fixtures';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { renderWithProviders } from '@/test/render';
import { gridColumns, gridStudents, initialColumn } from '../grid-model';
import { useGradebookWriter } from '../useGradebookWriter';
import { PhoneGradebook } from './PhoneGradebook';

/** Як сторінка журналу на телефоні: журнал з мока, той самий записувач, вибір стовпця в стані. */
function Harness({ discipline = 'СТП', withWriter = true }: { discipline?: string; withWriter?: boolean }) {
  const id = demoGradebookId(discipline);
  const query = useGradebook(id);
  const writer = useGradebookWriter(id, query.data);
  const { clock } = useNow();
  const [index, setIndex] = useState<number | null>(null);
  const location = useLocation();
  const data = writer.view;
  if (!data) return <p>Завантажуємо…</p>;
  const columns = gridColumns(data.columns, 0);
  const students = gridStudents(data.students, 0);
  return (
    <>
      <output data-testid="search">{location.search}</output>
      <PhoneGradebook
        gradebook={data}
        columns={columns}
        students={students}
        clock={clock}
        index={index ?? initialColumn(columns, clock)}
        onIndexChange={setIndex}
        writer={withWriter ? writer : undefined}
      />
    </>
  );
}

function renderPhone(options: { discipline?: string; withWriter?: boolean; query?: string } = {}) {
  return renderWithProviders(<Harness discipline={options.discipline} withWriter={options.withWriter} />, { route: `/me/journal/x${options.query ?? ''}` });
}

async function studentsList() {
  return screen.findByRole('list', { name: /^Студенти: / }, { timeout: 5000 });
}

/**
 * Підпис першого рядка списку після шторки: у jsdom vaul не доводить анімацію закриття до кінця, і сторінка під
 * шторкою лишається aria-hidden — тож читаємо атрибут, а не доступне імʼя.
 */
function firstRowLabel(): string {
  return document.querySelector('ul[aria-label^="Студенти: "] button')?.getAttribute('aria-label') ?? '';
}

async function history(gradebookId: string, columnId: string, studentId: string): Promise<GradebookAuditDto[]> {
  const body = await api.get<{ items: GradebookAuditDto[] }>(`/me/journal/gradebooks/${gradebookId}/history?columnId=${columnId}&studentId=${studentId}`);
  return body.items;
}

beforeAll(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

beforeEach(() => {
  // четвер 19.11.2026, 10:00 у Києві: і для мок-сервера, і для «зараз»
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// перший запит журналу будує демо-семестр мока: на повільній машині це кілька секунд
describe('PhoneGradebook: оцінка з телефона', { timeout: 20_000 }, () => {
  it('рядок → шторка → 5: значення в рядку, запис з джерелом PHONE, сповіщення «Скасувати» повертає як було', async () => {
    const user = userEvent.setup();
    const undoToast = vi.spyOn(notify, 'undo');
    renderPhone();
    const list = await studentsList();
    const row = within(list).getAllByRole('button')[0] as HTMLElement;
    const studentId = row.closest('li')?.getAttribute('data-student') ?? '';
    await user.click(row);
    const sheet = await screen.findByRole('dialog');
    await user.click(within(sheet).getByRole('button', { name: /^5(,|$)/ }));

    await waitFor(() => expect(undoToast).toHaveBeenCalledTimes(1));
    const [message, options] = undoToast.mock.calls[0] ?? [];
    expect(message).toMatch(/: 5$/);
    await waitFor(() => expect(firstRowLabel()).toMatch(/^1 .*: 5\. Змінити$/));

    const columnId = list.getAttribute('data-column') ?? '';
    const audit = await history(demoGradebookId('СТП'), columnId, studentId);
    expect(audit[0]).toMatchObject({ source: 'PHONE' });

    options?.onUndo();
    await waitFor(() => expect(firstRowLabel()).not.toMatch(/: 5\. Змінити$/));
  });

  it('куратор — без шторки: рядки не кнопки, хоч записувач і передано', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    renderPhone();
    const list = await studentsList();
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('викладач-глядач іншої дисципліни (D-F2) і журнал без записувача — лише перегляд', async () => {
    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    const { unmount } = renderPhone();
    expect(within(await studentsList()).queryAllByRole('button')).toHaveLength(0);
    unmount();
    setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
    renderPhone({ withWriter: false });
    expect(within(await studentsList()).queryAllByRole('button')).toHaveLength(0);
  });

  it('свайп по списку ліворуч — наступний стовпець, праворуч — назад; чип вибраного стовпця натиснутий', async () => {
    renderPhone();
    const list = await studentsList();
    const before = list.getAttribute('aria-label');
    const chips = screen.getByRole('group', { name: 'Стовпці журналу' });
    const selected = within(chips).getByRole('button', { pressed: true });
    fireEvent.touchStart(list, { touches: [{ clientX: 50, clientY: 300 }] });
    fireEvent.touchEnd(list, { changedTouches: [{ clientX: 250, clientY: 310 }] });
    const previous = await studentsList();
    expect(previous.getAttribute('aria-label')).not.toBe(before);
    expect(within(chips).getByRole('button', { pressed: true })).not.toBe(selected);
    fireEvent.touchStart(previous, { touches: [{ clientX: 250, clientY: 300 }] });
    fireEvent.touchEnd(previous, { changedTouches: [{ clientX: 40, clientY: 300 }] });
    expect((await studentsList()).getAttribute('aria-label')).toBe(before);
    // вертикальна прокрутка стовпця не міняє
    fireEvent.touchStart(previous, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(previous, { changedTouches: [{ clientX: 180, clientY: 500 }] });
    expect((await studentsList()).getAttribute('aria-label')).toBe(before);
  });

  it('«Студент»: підсумок реченням, хронологія новіші зверху, ?view=student&student= в адресі', async () => {
    const user = userEvent.setup();
    renderPhone();
    await studentsList();
    await user.click(screen.getByRole('radio', { name: 'Студент' }));
    const timeline = await screen.findByRole('list', { name: /^Оцінки: .*, новіші зверху$/ });
    expect(screen.getByTestId('search').textContent).toMatch(/view=student&student=/);
    expect(screen.getByText(/Середній бал|Оцінок ще немає\./)).toBeInTheDocument();
    expect(screen.getByText(/Пропуски: \d+ пар|Пропусків немає\./)).toBeInTheDocument();
    expect(within(timeline).getAllByRole('listitem').length).toBeGreaterThan(0);
    const first = screen.getByRole('combobox', { name: 'Студент' }).textContent;
    await user.click(screen.getByRole('button', { name: 'Наступний студент' }));
    expect(screen.getByRole('combobox', { name: 'Студент' }).textContent).not.toBe(first);
  });

  it('«Усі оцінки студента» зі шторки відкриває його хронологію', async () => {
    const user = userEvent.setup();
    renderPhone();
    const list = await studentsList();
    const row = within(list).getAllByRole('button')[1] as HTMLElement;
    const studentId = row.closest('li')?.getAttribute('data-student') ?? '';
    await user.click(row);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Усі оцінки студента' }));
    await screen.findByRole('list', { name: /новіші зверху$/ });
    expect(screen.getByTestId('search').textContent).toContain(`student=${studentId}`);
  });
});
