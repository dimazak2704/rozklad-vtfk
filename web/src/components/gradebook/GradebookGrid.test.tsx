import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GradebookDto, GradebookLabelDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { TEST_MARK_ABSENT, TEST_MARK_LATE, testColumn, testEntry, testGradebook, testStudent } from '@/test/gradebook';
import { GradebookGrid } from './GradebookGrid';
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
    expect(screen.getByText(/н \(відсутній на парі\) · Відпрацьовано: пропуск відпрацьовано · коментар: Хворів · змінив Викладач В\. В\./)).toBeInTheDocument();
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
    gradebook.log = [{ columnId: 'col-2', topicShort: 'UML: діаграми класів', topicFull: null, kind: 'LECTURE', hours: 2, version: 0 }];
    renderGrid(gradebook);
    await user.tab();
    await user.keyboard('{ArrowUp}');
    expect(focused()).toHaveAccessibleName('03.09 пара 1');
    expect(focused().tagName).toBe('BUTTON');
    await user.keyboard('{ArrowUp}');
    expect(focused()).toHaveAccessibleName('03.09 пара 1');

    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog', { name: /^Четвер, 3\s+вересня · 1 пара$/ });
    expect(card).toHaveTextContent('08:30–09:50');
    expect(card).toHaveTextContent('За розкладом · Викладач В. В.');
    expect(card).toHaveTextContent('Тема: UML: діаграми класів');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(focused()).toHaveAccessibleName('03.09 пара 1');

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
