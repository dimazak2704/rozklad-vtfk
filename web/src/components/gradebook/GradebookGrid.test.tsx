import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GradebookDto, GradebookLabelDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { TEST_MARK_ABSENT, TEST_MARK_LATE, testColumn, testEntry, testGradebook, testStudent } from '@/test/gradebook';
import { GradebookGrid, type GridWriteRequest } from './GradebookGrid';
import { GradebookLegend } from './GradebookLegend';
import { gridColumns, gridStudents, legendOf } from './grid-model';

/** 03.09, 10:00: пари 01–03.09 уже почалися, 04–05.09 — попереду. */
const CLOCK = { date: '2026-09-03', minutes: 600 };

function renderGrid(gradebook: GradebookDto, clock = CLOCK) {
  return renderWithProviders(
    <GradebookGrid
      gradebook={gradebook}
      columns={gridColumns(gradebook.columns, 0)}
      students={gridStudents(gradebook.students, 0)}
      clock={clock}
      label="Журнал: СТП, 4КІ1"
    />,
  );
}

const focused = () => document.activeElement as HTMLElement;
const tabbable = (grid: HTMLElement) => grid.querySelectorAll('[tabindex="0"]');

describe('GradebookGrid: розмітка', () => {
  it('ARIA grid: розміри, дві шапки, заголовки рядків і підписи клітинок', () => {
    const gradebook = testGradebook({ entries: [testEntry(0, 0, { grade: 5, markId: TEST_MARK_LATE.id })] });
    renderGrid(gradebook);
    const grid = screen.getByRole('grid', { name: 'Журнал: СТП, 4КІ1' });
    expect(grid).toHaveAttribute('aria-rowcount', '5');
    expect(grid).toHaveAttribute('aria-colcount', '6');
    expect(grid).toHaveAttribute('aria-readonly', 'true');
    expect(within(grid).getAllByRole('row')).toHaveLength(5);
    expect(within(grid).getByRole('columnheader', { name: 'Студент' })).toBeInTheDocument();
    expect(within(grid).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['1Студент01 І. П.', '2Студент02 І. П.', '3Студент03 І. П.']);
    const cell = within(grid).getByRole('gridcell', { name: 'Студент01 І., 01.09 пара 1: 5, в' });
    expect(cell).toHaveTextContent('5в');
    expect(cell).toHaveAttribute('aria-colindex', '2');
    expect(within(grid).getAllByRole('gridcell')).toHaveLength(15);
  });

  it('стани: пара без розкладу заштрихована, майбутня приглушена, чужа підгрупа й поза групою сірі', () => {
    const gradebook = testGradebook({
      entries: [testEntry(1, 0, { grade: 10 }), testEntry(2, 0, { markId: TEST_MARK_ABSENT.id, comment: 'Хворів', labelId: 'made-up' })],
    });
    const madeUp: GradebookLabelDto = { id: 'made-up', scope: 'TEACHER', target: 'CELL', name: 'Відпрацьовано', meaning: 'Пропуск відпрацьовано', colorToken: 'add', active: true, position: 1, version: 0 };
    gradebook.labels = [madeUp];
    gradebook.columns[0] = testColumn(0, { subgroupNumber: 1 });
    gradebook.columns[1] = testColumn(1, { state: 'ORPHANED', writable: false, readOnlyReason: 'COLUMN_ORPHANED' });
    gradebook.columns[3] = testColumn(3, {
      lesson: { ...testColumn(3).lesson!, origin: 'CHANGE', changeKind: 'REPLACE_TEACHER', changeId: 'change-1' },
    });
    gradebook.students[0] = testStudent(0, { subgroups: [{ number: 1, validFrom: '2026-09-01', validTo: null }] });
    gradebook.students[1] = testStudent(1, { subgroups: [{ number: 2, validFrom: '2026-09-01', validTo: null }] });
    gradebook.students[2] = testStudent(2, { memberFrom: '2026-09-02' });
    renderGrid(gradebook);

    expect(screen.getByRole('button', { name: '02.09 пара 1: пари вже немає' })).toHaveClass('hatch');
    expect(screen.getByRole('gridcell', { name: 'Студент01 І., 02.09 пара 1: 10; пари вже немає' })).toHaveClass('hatch');
    expect(screen.getByRole('button', { name: '05.09 пара 1: пара ще попереду' })).toHaveClass('text-muted');
    expect(screen.getByRole('button', { name: '04.09 пара 1: пара ще попереду, заміна викладача' })).toHaveClass('bg-change-subtle');

    const other = screen.getByRole('gridcell', { name: 'Студент02 І., 01.09 пара 1, підгрупа 1: не для цієї підгрупи' });
    expect(other).toHaveAttribute('data-scope', 'other-subgroup');
    expect(other).toHaveClass('bg-sunken');
    expect(other).toBeEmptyDOMElement();
    expect(screen.getByRole('gridcell', { name: 'Студент03 І., 01.09 пара 1, підгрупа 1: не в групі на цю дату' })).toHaveAttribute('data-scope', 'not-member');

    // стартова клітинка — остання пара, що вже почалася: її значення словами під сіткою
    expect(screen.getByRole('gridcell', { name: 'Студент01 І., 03.09 пара 1: н; мітка «Відпрацьовано»; коментар: Хворів' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByText(/н \(відсутній на парі\) · Відпрацьовано: пропуск відпрацьовано · коментар: Хворів · змінено: Викладач В\. В\./)).toBeInTheDocument();
  });

  it('мітку видно літерою, а не лише кольором; активна клітинка обведена й без наведення', () => {
    const gradebook = testGradebook({ entries: [testEntry(2, 0, { grade: 8, labelId: 'made-up' })] });
    gradebook.labels = [
      { id: 'made-up', scope: 'TEACHER', target: 'CELL', name: 'Відпрацьовано', meaning: 'Пропуск відпрацьовано', colorToken: 'add', active: true, position: 1, version: 0 },
      { id: 'remote', scope: 'COLLEGE', target: 'STUDENT', name: 'Дистанційне навчання', meaning: 'Навчається дистанційно', colorToken: 'room', active: true, position: 2, version: 0 },
    ];
    gradebook.studentLabels = [{ id: 'sl-1', studentId: 'student-0', labelId: 'remote', gradebookId: null, validFrom: '2026-09-01', validTo: null, version: 0 }];
    renderGrid(gradebook);

    const cell = screen.getByRole('gridcell', { name: 'Студент01 І., 03.09 пара 1: 8; мітка «Відпрацьовано»' });
    expect(cell).toHaveTextContent('8В');
    expect(cell).toHaveAttribute('title', 'Відпрацьовано — Пропуск відпрацьовано');
    expect(cell).toHaveAttribute('tabindex', '0');
    // рамку активної клітинки малює сітка поверх клітинки: видно без фокуса й наведення, як у таблицях
    const frame = screen.getByTestId('active-cell-frame');
    expect(frame).toHaveStyle({ left: '352px', top: '72px', width: '56px', height: '40px' });
    expect(frame).toHaveClass('border-strong'); // сітка лише для читання: рамка нейтральна, не акцентна
    expect(screen.getByRole('rowheader', { name: /Студент01/ })).toHaveAttribute('data-active-row', 'true');
    expect(screen.getByRole('rowheader', { name: /Студент02/ })).not.toHaveAttribute('data-active-row');
    expect(screen.getAllByTestId('column-highlight')).toHaveLength(1);
    const header = screen.getByRole('rowheader', { name: /Студент01/ });
    expect(within(header).getByTitle('Дистанційне навчання — Навчається дистанційно')).toHaveTextContent('Д');
  });

  it('легенда пояснює кожну позначку й мітку на екрані, значення мітки видно завжди', () => {
    const gradebook = testGradebook({ entries: [testEntry(0, 0, { markId: TEST_MARK_ABSENT.id, labelId: 'made-up', comment: 'х' })] });
    gradebook.labels = [{ id: 'made-up', scope: 'TEACHER', target: 'CELL', name: 'Відпрацьовано', meaning: 'Пропуск відпрацьовано', colorToken: 'add', active: true, position: 1, version: 0 }];
    renderWithProviders(
      <GradebookLegend
        legend={legendOf(gradebook, gradebook.columns, gradebook.students)}
        shows={{ orphaned: true, future: false, changed: false, outside: true, comments: true }}
      />,
    );
    const legend = screen.getByRole('region', { name: 'Умовні позначення' });
    expect(legend).toHaveTextContent('нВідсутній на парі');
    expect(legend).not.toHaveTextContent('Запізнився');
    expect(legend).toHaveTextContent('Відпрацьовано— Пропуск відпрацьовано');
    expect(legend).toHaveTextContent('пари вже немає, а оцінки лишилися');
    expect(legend).toHaveTextContent('студент не в цій підгрупі');
    expect(legend).toHaveTextContent('до клітинки є коментар');
    expect(legend).not.toHaveTextContent('пара ще попереду');
  });
});

describe('GradebookGrid: клавіатура', () => {
  it('Tab веде на одну клітинку; стрілки, Home/End, Ctrl+Home/End, PageUp/PageDown її переміщують', async () => {
    const user = userEvent.setup();
    renderGrid(testGradebook());
    const grid = screen.getByRole('grid');
    expect(tabbable(grid)).toHaveLength(1);

    await user.tab();
    expect(focused()).toHaveAccessibleName('Студент01 І., 03.09 пара 1: порожньо');
    await user.keyboard('{ArrowRight}');
    expect(focused()).toHaveAccessibleName('Студент01 І., 04.09 пара 1: порожньо; пара ще попереду');
    await user.keyboard('{ArrowDown}');
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 04.09/);
    await user.keyboard('{End}');
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 05.09/);
    await user.keyboard('{ArrowRight}');
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 05.09/);
    await user.keyboard('{Home}');
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 01.09/);
    await user.keyboard('{Control>}{End}{/Control}');
    expect(focused()).toHaveAccessibleName(/^Студент03 І., 05.09/);
    await user.keyboard('{Control>}{Home}{/Control}');
    expect(focused()).toHaveAccessibleName(/^Студент01 І., 01.09/);
    await user.keyboard('{PageDown}');
    expect(focused()).toHaveAccessibleName(/^Студент03 І., 01.09/);
    await user.keyboard('{PageUp}');
    expect(focused()).toHaveAccessibleName(/^Студент01 І., 01.09/);
    // одна клітинка в порядку Tab, хоч би куди перейшли
    expect(tabbable(grid)).toHaveLength(1);
    expect(tabbable(grid)[0]).toBe(focused());
  });

  it('стрілка вгору з першого рядка — у шапку пар; Enter відкриває картку пари', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook();
    gradebook.log = [{ columnId: 'col-2', topic: 'UML: діаграми класів', topicShort: null, topicFull: null, kind: 'LECTURE', hours: 2, version: 0 }];
    renderGrid(gradebook);
    await user.tab();
    await user.keyboard('{ArrowUp}');
    expect(focused()).toHaveAccessibleName('03.09 пара 1; тема: UML: діаграми класів');
    expect(focused().tagName).toBe('BUTTON');
    await user.keyboard('{ArrowUp}');
    expect(focused()).toHaveAccessibleName('03.09 пара 1; тема: UML: діаграми класів');

    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog', { name: /^Четвер, 3\s+вересня · 1 пара$/ });
    expect(card).toHaveTextContent('08:30–09:50');
    expect(card).toHaveTextContent('За розкладом · Викладач В. В.');
    expect(card).toHaveTextContent('Тема: UML: діаграми класів');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(focused()).toHaveAccessibleName('03.09 пара 1; тема: UML: діаграми класів');
    // тема видно й у рядку під сіткою, коли вибрано шапку
    expect(screen.getByText(/Тема: UML: діаграми класів/, { selector: 'p' })).toBeInTheDocument();

    await user.keyboard('{ArrowDown}');
    expect(focused()).toHaveAccessibleName(/^Студент01 І., 03.09/);
  });

  it('клік ставить фокус на клітинку, і стрілки йдуть від неї', async () => {
    const user = userEvent.setup();
    renderGrid(testGradebook());
    await user.click(screen.getByRole('gridcell', { name: /^Студент03 І., 01.09/ }));
    expect(focused()).toHaveAccessibleName(/^Студент03 І., 01.09/);
    await user.keyboard('{ArrowUp}{ArrowRight}');
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 02.09/);
  });
});

describe('GradebookGrid: 25 × 80', () => {
  it('понад 60 стовпців у DOM лише видимі, клітинка у фокусі — завжди; End і Home доходять до країв', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600);
    const user = userEvent.setup();
    const started = performance.now();
    renderGrid(testGradebook({ students: 25, columns: 80 }), { date: '2026-12-31', minutes: 600 });
    const elapsed = performance.now() - started;

    const grid = screen.getByRole('grid');
    expect(grid).toHaveAttribute('aria-colcount', '81');
    expect(grid).toHaveAttribute('aria-rowcount', '27');
    const headers = within(grid).getAllByRole('button');
    // 1000 px: ~14 видимих стовпців + запас з обох боків + стовпець фокуса, а не 80
    expect(headers.length).toBeGreaterThan(10);
    expect(headers.length).toBeLessThan(30);
    expect(within(grid).getAllByRole('gridcell').length).toBe(headers.length * 25);
    // стартовий фокус — остання пара, вона в DOM, хоч і далеко праворуч
    expect(within(grid).getByRole('gridcell', { name: /^Студент01 І., 19.11 пара 1/ })).toHaveAttribute('aria-colindex', '81');
    // орієнтир на jsdom, не вимір браузера: 25 × 80 мають малюватися частками секунди, а не секундами
    expect(elapsed).toBeLessThan(2000);

    await user.tab();
    await user.keyboard('{Home}');
    expect(focused()).toHaveAttribute('aria-colindex', '2');
    await user.keyboard('{End}');
    expect(focused()).toHaveAttribute('aria-colindex', '81');
    await user.keyboard('{Control>}{End}{/Control}');
    expect(focused()).toHaveAccessibleName(/^Студент25 І., 19.11/);
    // PageUp — на висоту видимих рядків: (600 − 72) / 40 − 1 = 12
    await user.keyboard('{PageUp}');
    expect(focused()).toHaveAccessibleName(/^Студент13 І., 19.11/);
  });

  it('до 60 стовпців віртуалізації немає: усі стовпці в DOM', () => {
    renderGrid(testGradebook({ students: 2, columns: 60 }));
    expect(within(screen.getByRole('grid')).getAllByRole('button')).toHaveLength(60);
  });
});

describe('GradebookGrid: редагування як у таблицях', () => {
  function renderEditable(gradebook: GradebookDto = testGradebook({ entries: [testEntry(2, 0, { grade: 7 })] })) {
    const onWrite = vi.fn<(request: GridWriteRequest) => void>();
    const onComment = vi.fn();
    renderWithProviders(
      <GradebookGrid
        gradebook={gradebook}
        columns={gridColumns(gradebook.columns, 0)}
        students={gridStudents(gradebook.students, 0)}
        clock={CLOCK}
        label="Журнал: СТП, 4КІ1"
        editing={{ pendingKeys: new Set(), failedKeys: new Set(['col-2:student-1']), onWrite, onComment }}
      />,
    );
    return { onWrite, onComment, grid: screen.getByRole('grid') };
  }
  const editor = () => screen.getByRole('combobox');
  const lastRequest = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)?.[0] as GridWriteRequest;

  it('цифра починає редагування з неї, Enter записує й веде вниз; Esc скасовує; Tab — праворуч', async () => {
    const user = userEvent.setup();
    const { onWrite, grid } = renderEditable();
    expect(grid).not.toHaveAttribute('aria-readonly');
    expect(grid).toHaveAttribute('aria-multiselectable', 'true');
    await user.tab();
    await user.keyboard('9');
    expect(editor()).toHaveValue('9');
    expect(editor()).toHaveAccessibleName('Студент01 І., 03.09 пара 1: оцінка й позначка');
    await user.keyboard('{Enter}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-0', patch: { grade: 9, markCode: null } }]);
    expect(lastRequest(onWrite).label).toBe('Студент01 І. П., 03.09 пара 1: 9');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 03.09/);

    await user.keyboard('5{Escape}');
    expect(onWrite).toHaveBeenCalledTimes(1);
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 03.09/);

    await user.keyboard('н{Tab}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-1', patch: { grade: null, markCode: 'н' } }]);
    expect(focused()).toHaveAccessibleName(/^Студент02 І., 04.09/);
  });

  it('F2 і Enter відкривають наявне значення; стрілки тоді рухають курсор, а не клітинку', async () => {
    const user = userEvent.setup();
    const { onWrite } = renderEditable();
    await user.tab();
    await user.keyboard('{F2}');
    expect(editor()).toHaveValue('7');
    await user.keyboard('{ArrowLeft}{ArrowRight} в{Enter}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-0', patch: { grade: 7, markCode: 'в' } }]);
    // почали друкувати — стрілка записує й рухає
    await user.keyboard('{ArrowUp}8{ArrowRight}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-0', patch: { grade: 8, markCode: null } }]);
    expect(focused()).toHaveAccessibleName(/^Студент01 І., 04.09/);
  });

  it('підказки позначок: «Н» = «н», стрілкою — інша позначка; невідома — помилка, редактор лишається', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook();
    gradebook.marks = [
      ...gradebook.marks,
      { ...TEST_MARK_ABSENT, id: 'mark-na', code: 'на', meaning: 'Не атестований', position: 3 },
      { ...TEST_MARK_LATE, id: 'mark-zk', code: 'зк', meaning: 'Зараховано', position: 4 },
      { ...TEST_MARK_LATE, id: 'mark-zr', code: 'зр', meaning: 'Звільнений', position: 5 },
    ];
    const { onWrite } = renderEditable(gradebook);
    await user.tab();
    await user.keyboard('5Н');
    const list = screen.getByRole('listbox', { name: 'Позначки' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['нВідсутній на парі', 'наНе атестований']);
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('нВідсутній на парі');
    // набране — уже позначка: стрілка записує й веде вниз, як у таблицях
    await user.keyboard('{ArrowDown}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-0', patch: { grade: 5, markCode: 'н' } }]);
    expect(focused()).toHaveAccessibleName(/^Студент02 І\., 03\.09/);

    // вибір неоднозначний: стрілка гортає підказки
    await user.keyboard('з');
    expect(within(screen.getByRole('listbox', { name: 'Позначки' })).getAllByRole('option')).toHaveLength(2);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(lastRequest(onWrite).changes).toEqual([{ columnId: 'col-2', studentId: 'student-1', patch: { grade: null, markCode: 'зр' } }]);

    await user.keyboard('{ArrowUp}ж{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Позначки «ж» немає в довіднику.');
    expect(editor()).toHaveAttribute('aria-invalid', 'true');
    expect(onWrite).toHaveBeenCalledTimes(2);
  });

  it('у стовпець, куди писати не можна, редагування не починається, а причина видна під сіткою', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook();
    gradebook.columns[2] = testColumn(2, { state: 'ORPHANED', writable: false, readOnlyReason: 'COLUMN_ORPHANED' });
    const { onWrite } = renderEditable(gradebook);
    await user.tab();
    expect(focused()).toHaveAttribute('aria-readonly', 'true');
    await user.keyboard('5');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Пари вже немає в розкладі');
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('Shift+стрілки виділяють; Ctrl+D заповнює вниз; Delete очищує виділення одним пакетом', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook({ entries: [testEntry(0, 0, { grade: 10 }), testEntry(0, 1, { grade: 4, comment: 'х' })] });
    const { onWrite, grid } = renderEditable(gradebook);
    await user.click(within(grid).getByRole('gridcell', { name: /^Студент01 І., 01.09/ }));
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(within(grid).getAllByRole('gridcell', { selected: true }).map((c) => c.getAttribute('data-pos'))).toEqual(['1:0', '2:0', '3:0']);
    expect(screen.getByText(/^Виділено 3 клітинки/)).toBeInTheDocument();

    await user.keyboard('{Control>}d{/Control}');
    expect(lastRequest(onWrite).label).toBe('Заповнено вниз 2 клітинки');
    expect(lastRequest(onWrite).changes).toEqual([
      { columnId: 'col-0', studentId: 'student-1', patch: { grade: 10, markCode: null } },
      { columnId: 'col-0', studentId: 'student-2', patch: { grade: 10, markCode: null } },
    ]);

    await user.keyboard('{Delete}');
    expect(lastRequest(onWrite).changes).toEqual([
      { columnId: 'col-0', studentId: 'student-0', patch: { grade: null, markCode: null } },
      { columnId: 'col-0', studentId: 'student-1', patch: { grade: null, markCode: null } },
    ]);
    // Esc знімає виділення
    await user.keyboard('{Escape}');
    expect(within(grid).getAllByRole('gridcell', { selected: true })).toHaveLength(1);
  });

  it('Ctrl+C — TSV виділення; Ctrl+V вставляє прямокутник одним пакетом і виділяє вставлене', async () => {
    const user = userEvent.setup();
    const gradebook = testGradebook({ entries: [testEntry(0, 0, { grade: 8, markId: TEST_MARK_LATE.id }), testEntry(1, 0, { markId: TEST_MARK_ABSENT.id })] });
    const { onWrite, grid } = renderEditable(gradebook);
    await user.click(within(grid).getByRole('gridcell', { name: /^Студент01 І., 01.09/ }));
    await user.keyboard('{Shift>}{ArrowRight}{ArrowDown}{/Shift}');
    // буфер обміну jsdom: подія copy з даними, як її шле браузер на Ctrl+C
    const clipboard = new Map<string, string>();
    fireEvent.copy(focused(), { clipboardData: { setData: (type: string, value: string) => clipboard.set(type, value), getData: (type: string) => clipboard.get(type) ?? '' } });
    expect(clipboard.get('text/plain')).toBe('8 в\tн\n\t');

    await user.click(within(grid).getByRole('gridcell', { name: /^Студент02 І., 02.09/ }));
    await user.paste('5\tн\r\n7\tx\r\n');
    const request = lastRequest(onWrite);
    expect(request.source).toBe('PASTE');
    expect(request.changes).toHaveLength(3);
    expect(request.problems.map((p) => [p.cell, p.text])).toEqual([['Студент03 І., 03.09 пара 1', 'x']]);
    expect(within(grid).getAllByRole('gridcell', { selected: true }).map((c) => c.getAttribute('data-pos'))).toEqual(['2:1', '2:2', '3:1', '3:2']);
  });

  it('протягування мишею виділяє прямокутник; Shift+F2 — коментар; відхилена клітинка позначена', async () => {
    const user = userEvent.setup();
    const { grid, onComment } = renderEditable();
    const from = within(grid).getByRole('gridcell', { name: /^Студент01 І., 01.09/ });
    const to = within(grid).getByRole('gridcell', { name: /^Студент02 І., 02.09/ });
    await user.pointer([{ keys: '[MouseLeft>]', target: from }, { target: to }, { keys: '[/MouseLeft]' }]);
    expect(within(grid).getAllByRole('gridcell', { selected: true })).toHaveLength(4);
    await user.keyboard('{Shift>}{F2}{/Shift}');
    expect(onComment).toHaveBeenCalledTimes(1);
    expect(within(grid).getByRole('gridcell', { name: /^Студент02 І., 03.09/ })).toHaveAttribute('aria-invalid', 'true');
  });
});
