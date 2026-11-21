import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupNamed, teacherNamed } from '@/mocks/fixtures';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';
import MyGradebooksPage from './MyGradebooksPage';

function renderList() {
  return renderWithProviders(
    <Routes>
      <Route path="/me/journal" element={<MyGradebooksPage />} />
    </Routes>,
    { route: '/me/journal' },
  );
}

function renderGradebook(discipline: string, query = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/me/journal/:gradebookId" element={<GradebookPage />} />
    </Routes>,
    { route: `/me/journal/${demoGradebookId(discipline)}${query}` },
  );
}

/** Телефон: медіазапит «до 768 px» збігається. */
function asPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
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

beforeEach(() => {
  // четвер 19.11.2026, 10:00 у Києві: і для мок-сервера, і для «зараз» сторінки
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => vi.useRealTimers());

describe('«Журнал»: список', () => {
  it('журнали групами з роллю: СТП — мій журнал зі стовпцем без пари, КМ — заміна', async () => {
    renderList();
    // перший запит журналу будує демо-стовпці семестру: на повільній машині це понад секунду
    const section = await screen.findByRole('region', { name: '4КІ1' }, { timeout: 5000 });
    const links = within(section).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringMatching(/^Компʼютерні мережіЗаміна/),
      expect.stringMatching(/^Сучасні технології проєктуванняМій журнал.*25\sстудентів.*1\sстовпець без пари: пари скасовано, а оцінки лишилися/),
    ]);
    expect(links[1]).toHaveAttribute('href', `/me/journal/${demoGradebookId('СТП')}`);
  });

  it('викладач без журналів бачить пояснення, а не порожню сторінку', async () => {
    setMockGradebookViewer({ teacherId: 'teacher-without-gradebooks', admin: false });
    renderList();
    expect(await screen.findByText('У цьому семестрі у вас немає журналів.')).toBeInTheDocument();
  });
});

describe('Журнал групи', () => {
  it('СТП: сітка з шапкою, легендою, стовпцем без пари і шляхом назад до списку', async () => {
    renderGradebook('СТП');
    expect(await screen.findByRole('heading', { level: 1, name: 'Сучасні технології проєктування' })).toBeInTheDocument();
    const grid = await screen.findByRole('grid', { name: 'Журнал: СТП, 4КІ1' });
    expect(grid).toHaveAttribute('aria-rowcount', '27');
    expect(within(grid).getByRole('button', { name: '13.10 пара 3: пари вже немає' })).toHaveClass('hatch');
    // додаткова пара 11.11 — за розпорядженням
    expect(within(grid).getByRole('button', { name: /^11\.11 пара 4: додаткова пара$/ })).toHaveClass('bg-change-subtle');

    const legend = screen.getByRole('region', { name: 'Умовні позначення' });
    expect(legend).toHaveTextContent('Відсутній на парі');
    expect(legend).toHaveTextContent('Дистанційне навчання— Студент навчається дистанційно');
    expect(legend).toHaveTextContent('пари вже немає');
    expect(legend).toHaveTextContent('пара ще попереду');
    expect(screen.getByRole('link', { name: 'Назад: Журнал' })).toHaveAttribute('href', '/me/journal');
    // поділу немає — перемикача підгруп теж
    expect(screen.queryByRole('radiogroup', { name: 'Підгрупа' })).not.toBeInTheDocument();
  });

  it('поділена дисципліна: «Підгрупа 1» лишає її студентів і стовпці, «Уся група» повертає всіх', async () => {
    const user = userEvent.setup();
    renderGradebook('Ін.мова');
    const grid = await screen.findByRole('grid');
    const all = within(grid).getAllByRole('rowheader').length;
    const allColumns = Number(grid.getAttribute('aria-colcount'));
    await user.click(screen.getByRole('radio', { name: 'Підгрупа 1' }));
    const filtered = await screen.findByRole('grid');
    expect(within(filtered).getAllByRole('rowheader').length).toBeLessThan(all);
    expect(Number(filtered.getAttribute('aria-colcount'))).toBeLessThan(allColumns);
    expect(within(filtered).queryByRole('button', { name: /підгрупа 2/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Уся група' }));
    expect(within(await screen.findByRole('grid')).getAllByRole('rowheader')).toHaveLength(all);
  });

  it('у загальному вигляді клітинка пари іншої підгрупи сіра й без запису', async () => {
    renderGradebook('Ін.мова');
    const grid = await screen.findByRole('grid');
    expect(grid.querySelector('[data-scope="other-subgroup"]')).not.toBeNull();
    expect(within(grid).getAllByRole('gridcell', { name: /не для цієї підгрупи$/ }).length).toBeGreaterThan(0);
  });

  it('на телефоні — список одного стовпця без таблиці; стрілки перемикають стовпець', async () => {
    asPhone();
    const user = userEvent.setup();
    renderGradebook('СТП');
    const list = await screen.findByRole('list', { name: /^Студенти: / });
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    expect(within(list).getAllByRole('listitem')).toHaveLength(25);
    const before = list.getAttribute('aria-label');
    await user.click(screen.getByRole('button', { name: 'Попередній стовпець' }));
    expect(screen.getByRole('list', { name: /^Студенти: / }).getAttribute('aria-label')).not.toBe(before);
  });

  it('на телефоні стовпець без пари пояснено словами', async () => {
    asPhone();
    const gradebookId = demoGradebookId('СТП');
    const { api } = await import('@/api/client');
    const { columns } = await api.get<{ columns: Array<{ id: string; state: string }> }>(`/me/journal/gradebooks/${gradebookId}`);
    const orphan = columns.find((c) => c.state === 'ORPHANED');
    renderGradebook('СТП', `?col=${orphan?.id ?? ''}`);
    expect(await screen.findByRole('list', { name: 'Студенти: 13.10 пара 3' })).toBeInTheDocument();
    expect(screen.getByText(/Пари вже немає в розкладі, а оцінки лишилися/)).toBeInTheDocument();
  });

  it('куратор бачить журнал лише для перегляду й знає про це', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    renderGradebook('СТП');
    expect(await screen.findByText('Ви куратор групи: журнал лише для перегляду.')).toBeInTheDocument();
    expect(screen.getByText('Куратор')).toBeInTheDocument();
  });

  it('викладач групи відкриває журнал іншої дисципліни лише для перегляду (D-F2)', async () => {
    setMockGradebookViewer({ teacherId: teacherNamed('Стець').id, admin: false });
    renderGradebook('СТП');
    expect(await screen.findByText(/Журнал іншої дисципліни вашої групи: лише для перегляду/)).toBeInTheDocument();
    expect(screen.getByText('Перегляд')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Дії з журналом' })).not.toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Дії з журналом для перегляду' })).toBeInTheDocument();
  });

  it('чужий журнал — помилка доступу замість сітки', async () => {
    setMockGradebookViewer({ teacherId: teacherNamed('Довгань').id, admin: false });
    renderGradebook('СТП');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });
});
