import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GradebookDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { testColumn, testEntry, testGradebook } from '@/test/gradebook';
import { GradebookGrid, type GridColumnActions, type GridWriteRequest } from './GradebookGrid';
import { gridColumns, gridStudents } from './grid-model';

/** «Відчуття таблиці II» (OWNER-FEEDBACK 2026-11-20 §1.2–1.5, lane 1f-2): рамка, подвійний клік, нотатки, колір, тема. */
const CLOCK = { date: '2026-09-03', minutes: 600 };

function renderGrid(gradebook: GradebookDto, options: { editable?: boolean; columnActions?: GridColumnActions } = {}) {
  const onWrite = vi.fn<(request: GridWriteRequest) => void>();
  const onComment = vi.fn();
  renderWithProviders(
    <GradebookGrid
      gradebook={gradebook}
      columns={gridColumns(gradebook.columns, 0)}
      students={gridStudents(gradebook.students, 0)}
      clock={CLOCK}
      label="Журнал: СТП, 4КІ1"
      editing={options.editable === false ? undefined : { pendingKeys: new Set(), failedKeys: new Set(), onWrite, onComment }}
      columnActions={options.columnActions}
    />,
  );
  return { onWrite, onComment, grid: screen.getByRole('grid') };
}

const cell = (name: RegExp | string) => screen.getByRole('gridcell', { name });
const focused = () => document.activeElement as HTMLElement;

describe('активна клітинка', () => {
  it('клік ставить акцентну рамку поверх клітинки й підсвічує її рядок і стовпець', async () => {
    const user = userEvent.setup();
    renderGrid(testGradebook());
    await user.click(cell(/^Студент03 І\., 02\.09/));
    const frame = screen.getByTestId('active-cell-frame');
    // NAME_WIDTH 240 + стовпець 1 × 56; шапка 72 + (рядок 3 − 1) × 40
    expect(frame).toHaveStyle({ left: '296px', top: '152px' });
    expect(frame).toHaveClass('border-accent');
    expect(screen.getByRole('rowheader', { name: /Студент03/ })).toHaveAttribute('data-active-row', 'true');
    expect(within(screen.getByRole('button', { name: /^02\.09 пара 1/ })).getByTestId('column-highlight')).toBeInTheDocument();
    expect(screen.getByText(/друкуйте, щоб записати сюди/)).toBeInTheDocument();
  });

  it('подвійний клік відкриває редактор з текстом клітинки й кареткою в кінці; Enter записує', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook({ entries: [testEntry(1, 1, { grade: 7 })] });
    const { onWrite } = renderGrid(gradebook);
    await user.dblClick(cell(/^Студент02 І\., 02\.09/));
    const editor = screen.getByRole('combobox', { name: 'Студент02 І., 02.09 пара 1: оцінка й позначка' });
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue('7');
    expect((editor as HTMLInputElement).selectionStart).toBe(1);
    // режим «редагування»: стрілка рухає каретку, а не записує й не переходить
    await user.keyboard('{ArrowLeft}8{Enter}');
    expect(onWrite).toHaveBeenCalledTimes(1);
    expect(onWrite.mock.calls[0]?.[0].changes).toEqual([{ columnId: 'col-1', studentId: 'student-1', patch: { grade: 87, markCode: null } }]);
  });

  it('подвійний клік у сітці лише для читання редактора не відкриває', async () => {
    const user = userEvent.setup();
    renderGrid(testGradebook(), { editable: false });
    await user.dblClick(cell(/^Студент01 І\., 01\.09/));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-cell-frame')).toHaveClass('border-strong');
  });
});

describe('шкала журналу в редакторі', () => {
  it('підказка називає шкалу; оцінка поза нею не йде на запис', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook();
    gradebook.scale = { scale: 'FIVE', min: 1, max: 5, source: 'COLLEGE', hasGrades: true, changeable: false, version: 0 };
    const { onWrite } = renderGrid(gradebook);
    await user.click(cell(/^Студент01 І\., 01\.09/));
    await user.keyboard('6');
    expect(screen.getByText('Оцінка 1–5 або позначка')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Оцінка в цьому журналі — від 1 до 5.');
    expect(onWrite).not.toHaveBeenCalled();
    await user.keyboard('{Backspace}5{Enter}');
    expect(onWrite.mock.calls[0]?.[0].changes[0]?.patch).toEqual({ grade: 5, markCode: null });
  });
});

describe('коментар як нотатка', () => {
  const commented = () => testGradebook({ entries: [testEntry(2, 0, { grade: 4, comment: 'Не здано звіт', updatedBy: 'Кренцін М. Д.', updatedAt: '2026-09-03T07:12:00Z' })] });

  it('фокус на клітинці з кутиком показує коментар, автора й час; Esc ховає; Shift+F2 — змінити', async () => {
    const user = userEvent.setup();
    const { onComment } = renderGrid(commented());
    await user.tab();
    expect(focused()).toHaveAccessibleName(/коментар: Не здано звіт/);
    const note = screen.getByRole('note', { name: 'Коментар: Студент01 І., 03.09 пара 1' });
    expect(note).toHaveTextContent('Не здано звіт');
    expect(note).toHaveTextContent('Змінено: Кренцін М. Д. · о 10:12');
    expect(note).toHaveTextContent('Shift+F2 — змінити');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await user.keyboard('{Shift>}{F2}{/Shift}');
    expect(onComment).toHaveBeenCalledTimes(1);
    // на клітинці без коментаря нотатки немає
    await user.keyboard('{ArrowDown}');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('нотатка йде за клітинкою, коли прокручується сторінка, і ховається, коли клітинка виходить із сітки', async () => {
    const user = userEvent.setup();
    const { grid } = renderGrid(commented());
    await user.tab();
    const note = screen.getByRole('note');
    const target = focused();
    const viewport = grid.closest<HTMLElement>('.overflow-auto') ?? grid;
    // jsdom без розкладки: клітинка 48×40 у сітці 800×500 від y = 100
    let box = { left: 400, top: 300 };
    target.getBoundingClientRect = () => new DOMRect(box.left, box.top, 48, 40);
    viewport.getBoundingClientRect = () => new DOMRect(0, 100, 800, 500);
    Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 800 });
    Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 500 });

    box = { left: 400, top: 300 };
    fireEvent.scroll(window);
    await waitFor(() => expect(note).toHaveStyle({ left: '454px', top: '300px' }));
    // сторінку прокрутили на 150 px: клітинка вище — нотатка теж
    box = { left: 400, top: 150 };
    fireEvent.scroll(document);
    await waitFor(() => expect(note).toHaveStyle({ top: '150px' }));
    expect(note.style.visibility).toBe('');
    // сітку прокрутили вбік: клітинка за правим краєм — нотатка не вказує в нікуди
    box = { left: 900, top: 150 };
    fireEvent.scroll(viewport);
    await waitFor(() => expect(note.style.visibility).toBe('hidden'));
    box = { left: 400, top: 150 };
    fireEvent.scroll(viewport);
    await waitFor(() => expect(note.style.visibility).toBe(''));
  });

  it('наведення мишею показує нотатку через мить; редактор її ховає', async () => {
    const user = userEvent.setup();
    renderGrid(commented());
    fireEvent.mouseOver(cell(/^Студент01 І\., 03\.09/));
    expect(await screen.findByRole('note')).toHaveTextContent('Не здано звіт');
    fireEvent.mouseOver(cell(/^Студент02 І\., 03\.09/));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    await user.click(cell(/^Студент01 І\., 03\.09/));
    await user.keyboard('5');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('довгий дотик закріплює нотатку з кнопкою «Змінити коментар» (планшет без Shift+F2)', () => {
    vi.useFakeTimers();
    try {
      const { onComment } = renderGrid(commented());
      const target = cell(/^Студент01 І\., 03\.09/);
      fireEvent.pointerDown(target, { pointerType: 'touch', clientX: 10, clientY: 10 });
      void act(() => {
        vi.advanceTimersByTime(600);
      });
      const note = screen.getByRole('note');
      expect(note).toHaveAttribute('data-pinned', 'true');
      fireEvent.click(within(note).getByRole('button', { name: 'Змінити коментар' }));
      expect(onComment).toHaveBeenCalledTimes(1);
      // закріплена нотатка зникає (діалог коментаря забирає фокус; тут його немає — лишається звичайна нотатка фокуса)
      expect(screen.queryByRole('note')?.dataset.pinned).toBeUndefined();

      // палець повів — це прокрутка: нотатки немає
      fireEvent.pointerDown(target, { pointerType: 'touch', clientX: 10, clientY: 10 });
      fireEvent.pointerMove(target, { pointerType: 'touch', clientX: 10, clientY: 40 });
      void act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole('note', { name: /Коментар/ })?.dataset.pinned).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('колір стовпця й тема пари', () => {
  it('колір тонує шапку й клітинки; вибрані клітинки лишаються вибраними', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook();
    gradebook.columns[1] = testColumn(1, { colour: 'teal', colourMeaning: 'контрольні' });
    renderGrid(gradebook);
    const tinted = cell(/^Студент02 І\., 02\.09/);
    expect(tinted).toHaveAttribute('data-colour', 'teal');
    expect(tinted).toHaveClass('gb-tint-cell');
    expect(screen.getByRole('button', { name: /^02\.09 пара 1/ }).closest('[role="columnheader"]')).toHaveClass('gb-tint-head');
    expect(cell(/^Студент02 І\., 01\.09/)).not.toHaveAttribute('data-colour');

    await user.click(cell(/^Студент01 І\., 02\.09/));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(tinted).toHaveClass('bg-selected');
    expect(tinted).not.toHaveClass('gb-tint-cell');
    expect(screen.getByTestId('selection-range')).toHaveStyle({ height: '80px' });
  });

  it('картка шапки показує тему й колір і дає їх змінити, якщо можна писати', async () => {
    const user = userEvent.setup();
    const onTopic = vi.fn();
    const onColour = vi.fn();
    const gradebook = testGradebook();
    gradebook.columns[0] = testColumn(0, { colour: 'violet', colourMeaning: 'модульний контроль' });
    gradebook.log = [{ columnId: 'col-0', topic: 'Вступ до курсу', version: 3, updatedAt: null, updatedBy: null }];
    gradebook.columns[1] = testColumn(1, { writable: false, readOnlyReason: 'READ_ONLY_ROLE' });
    renderGrid(gradebook, { columnActions: { onTopic, onColour } });

    await user.click(screen.getByRole('button', { name: '01.09 пара 1; тема: Вступ до курсу' }));
    const card = await screen.findByRole('dialog');
    expect(card).toHaveTextContent('Тема: Вступ до курсу');
    expect(card).toHaveTextContent('Колір: фіолетовий — модульний контроль');
    await user.click(within(card).getByRole('button', { name: 'Змінити тему' }));
    expect(onTopic).toHaveBeenCalledWith(expect.objectContaining({ id: 'col-0' }));
    await user.click(within(card).getByRole('button', { name: 'Колір стовпця' }));
    expect(onColour).toHaveBeenCalledWith(expect.objectContaining({ id: 'col-0' }));
    await user.keyboard('{Escape}');

    // пару, куди писати не можна, тему лише видно
    await user.click(screen.getByRole('button', { name: /^02\.09 пара 1/ }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent(/Четвер|Середа|Вівторок/));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: /тему/ })).not.toBeInTheDocument();
  });
});
