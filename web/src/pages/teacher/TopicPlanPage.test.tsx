import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConfirmDialogHost, ToasterHost } from '@/components/ui';
import { groupNamed, teacherNamed } from '@/mocks/fixtures';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import TopicPlanPage from './TopicPlanPage';

function renderPlan(discipline = 'СТП') {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/journal/:gradebookId/plan" element={<TopicPlanPage />} />
      </Routes>
      <ConfirmDialogHost />
      <ToasterHost />
    </>,
    { route: `/me/journal/${demoGradebookId(discipline)}/plan` },
  );
}

const topicList = () => screen.findByRole('list', { name: 'Теми плану' }, { timeout: 5000 });
const titles = (list: HTMLElement) => within(list).getAllByTestId('topic-row').map((row) => row.querySelector('.text-cell')?.textContent);

beforeEach(() => {
  // vaul (шторка «Теми пар») ловить вказівник; у jsdom цього методу немає
  Element.prototype.setPointerCapture ??= () => undefined;
  setMockStandTime('2026-11-19T08:00:00Z');
  setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
});

describe('План тем (2-1c)', () => {
  it('план власника: прогрес реченням, розділи, теми по порядку з видом і годинами', async () => {
    renderPlan();
    const list = await topicList();
    expect(within(list).getAllByTestId('topic-row')).toHaveLength(16);
    expect(within(list).getByText('Розділ 1. Основи')).toBeInTheDocument();
    expect(within(list).getAllByTestId('topic-row')[1]).toHaveTextContent(/^2Основні поняття й терміниЛекція · 4\sгодини · 2\sпари$/);
    expect(screen.getByText(/^Пройдено 0 з 16 тем$/).closest('[role="status"]')).toHaveTextContent(/^Пройдено 0 з 16 тем · відставання \d+ пар/);
    expect(screen.getByRole('meter', { name: 'Пройдено тем' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByRole('button', { name: 'Додати тему' })).toBeInTheDocument();
  });

  it('«Нижче» й нова тема збираються в чернетку; «Зберегти план» шле її з версією і прибирає панель', async () => {
    const user = userEvent.setup();
    renderPlan();
    const list = await topicList();
    const [first, second] = titles(list);
    await user.click(within(list).getByRole('button', { name: 'Дії: тема 1' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Нижче' }));
    expect(titles(list).slice(0, 2)).toEqual([second, first]);

    await user.click(screen.getByRole('button', { name: 'Додати тему' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова тема' });
    await user.type(within(dialog).getByRole('textbox', { name: /Назва/ }), 'Підсумкове заняття');
    expect(within(dialog).getByRole('textbox', { name: /Розділ/ })).toHaveValue('Розділ 3. Реалізація');
    await user.click(within(dialog).getByRole('button', { name: 'Додати тему' }));
    await waitFor(() => expect(within(list).getAllByTestId('topic-row')).toHaveLength(17));
    expect(within(list).getAllByTestId('topic-row')[16]).toHaveTextContent('нова');

    const bar = screen.getByRole('region', { name: 'Збереження плану тем' });
    expect(bar).toHaveTextContent('Не збережено: додано 1, змінено порядок чи теми.');
    await user.click(within(bar).getByRole('button', { name: 'Зберегти план' }));
    expect(await screen.findByText('План тем збережено')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Збереження плану тем' })).not.toBeInTheDocument());
    expect(titles(list).slice(0, 2)).toEqual([second, first]);
    expect(within(list).getAllByTestId('topic-row')[16]).not.toHaveTextContent('нова');
  });

  it('409 при збереженні: чернетка лишається, сторінка пропонує відкинути зміни', async () => {
    const user = userEvent.setup();
    renderPlan();
    const list = await topicList();
    const original = titles(list);
    await user.click(within(list).getByRole('button', { name: 'Дії: тема 2' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити' }));
    expect(within(list).getAllByTestId('topic-row')).toHaveLength(15);

    server.use(
      http.put(apiPath('/me/journal/gradebooks/:id/topic-plan'), () =>
        problem({ status: 409, slug: 'stale-data', title: 'Дані змінилися', detail: 'План тем щойно змінив хтось інший.' }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Зберегти план' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('План щойно змінив хтось інший');
    expect(within(list).getAllByTestId('topic-row')).toHaveLength(15);

    await user.click(within(alert).getByRole('button', { name: 'Відкинути мої зміни' }));
    await waitFor(() => expect(titles(list)).toEqual(original));
    expect(screen.queryByRole('region', { name: 'Збереження плану тем' })).not.toBeInTheDocument();
  });

  it('«Теми пар»: теми-привиди до сьогодні приймаються однією дією', async () => {
    const user = userEvent.setup();
    renderPlan();
    await topicList();
    await user.click(await screen.findByRole('button', { name: 'Теми пар' }, { timeout: 5000 }));
    const panel = await screen.findByRole('dialog', { name: 'Теми пар' });
    const ghosts = await within(panel).findAllByTestId('ghost-topic', {}, { timeout: 5000 });
    expect(ghosts[0]).toHaveTextContent('Вступ до дисципліни. Мета й зміст курсу');
    expect(within(panel).getByRole('heading', { name: /пар без теми до сьогодні$/ })).toBeInTheDocument();
    expect(within(panel).queryByRole('link', { name: 'План тем' })).not.toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Прийняти всі до сьогодні' }));
    expect(await within(panel).findByText('Усі пари до сьогодні мають теми.', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(await screen.findByText(/^Теми записано: \d+ пар/)).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Записані теми' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Прийняти всі до сьогодні' })).not.toBeInTheDocument();
  });

  it('куратор бачить план лише для перегляду: без ручок, дій і «Додати тему»', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    renderPlan();
    const list = await topicList();
    expect(screen.getByText('План веде викладач дисципліни, тут він лише для перегляду.')).toBeInTheDocument();
    expect(within(list).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Додати тему' })).not.toBeInTheDocument();
  });

  it('адміністратор: порожній план без програми пропонує вставку; вставка питає причину й показує попередній перегляд', async () => {
    const user = userEvent.setup();
    setMockGradebookViewer({ teacherId: null, admin: true });
    renderPlan('КМ');
    expect(await screen.findByText('План тем порожній.', {}, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Вставити з тематичного плану' }));
    const dialog = await screen.findByRole('dialog', { name: 'Вставити з тематичного плану' });
    await user.type(within(dialog).getByRole('textbox', { name: /Текст із темами/ }), 'Тема 1. Вступ — 2 год{enter}Тема 2. Мережі');
    await user.click(within(dialog).getByRole('button', { name: 'Переглянути' }));

    const reason = await screen.findByRole('dialog', { name: 'Причина змін' });
    await user.type(within(reason).getByRole('textbox', { name: /Причина/ }), 'Заповнення за викладача');
    await user.click(within(reason).getByRole('button', { name: 'Записати' }));

    const preview = await within(dialog).findByRole('list', { name: 'Теми, які додадуться' });
    expect(within(preview).getAllByRole('listitem')).toHaveLength(2);
    expect(within(dialog).getByText('Годин не знайшли — поставили одну пару.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Замінити план: 2 теми' }));
    const list = await topicList();
    expect(titles(list)).toEqual(['Вступ', 'Мережі']);
  });

  it('нова тема без назви не додається: помилка під полем', async () => {
    const user = userEvent.setup();
    renderPlan();
    await topicList();
    await user.click(screen.getByRole('button', { name: 'Додати тему' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова тема' });
    expect(within(dialog).getByText('Це 1 пара')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Додати тему' }));
    expect(await within(dialog).findByText('Вкажіть назву теми')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Збереження плану тем' })).not.toBeInTheDocument();
  });

  it('«Імпортувати з програми»: перегляд одразу, «Додати в кінець» дописує теми програми', async () => {
    const user = userEvent.setup();
    renderPlan();
    await topicList();
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Імпортувати з програми' }));
    const dialog = await screen.findByRole('dialog', { name: 'Імпортувати з програми' });
    expect(await within(dialog).findByRole('list', { name: 'Теми, які додадуться' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Замінити план: 16 тем' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Додати в кінець плану' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Додати 16 тем' }));
    expect(await screen.findByText('Додано 16 тем в кінець плану')).toBeInTheDocument();
    await waitFor(async () => expect(within(await topicList()).getAllByTestId('topic-row')).toHaveLength(32));
  });

  it('помилка читання плану — одна плашка з «Спробувати ще раз»', async () => {
    server.use(http.get(apiPath('/me/journal/gradebooks/:id/topic-plan'), () => problem({ status: 500, detail: 'Збій' })));
    renderPlan();
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Теми плану' })).not.toBeInTheDocument();
  });
});
