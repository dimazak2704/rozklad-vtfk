import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { GradebookDto } from '@/api/types';
import { ToasterHost } from '@/components/ui';
import { groupNamed, teacherNamed } from '@/mocks/fixtures';
import { demoGradebookId, setMockGradebookViewer } from '@/mocks/handlers/gradebook';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { LessonLogPanel } from './LessonLogPanel';

const noReason = (run: (reason: string | null) => void) => run(null);

async function renderPanel(discipline = 'СТП') {
  const gradebook = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId(discipline)}`);
  renderWithProviders(
    <>
      <LessonLogPanel gradebook={gradebook} open onOpenChange={() => undefined} withReason={noReason} />
      <ToasterHost />
    </>,
  );
  return { gradebook, panel: await screen.findByRole('dialog', { name: 'Теми пар' }) };
}

beforeEach(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  setMockStandTime('2026-11-19T08:00:00Z');
  setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
});

describe('LessonLogPanel', () => {
  it('одна тема-привид приймається окремо; прийнята пара переходить у «Записані теми»', async () => {
    const user = userEvent.setup();
    const { panel } = await renderPanel();
    const ghosts = await within(panel).findAllByTestId('ghost-topic', {}, { timeout: 5000 });
    const before = ghosts.length;
    await user.click(within(ghosts[0] as HTMLElement).getByRole('button', { name: /^Прийняти тему «Вступ до дисципліни\. Мета й зміст курсу»/ }));
    expect(await screen.findByText('Тему записано: 1 пара')).toBeInTheDocument();
    // журнал у пропсах той самий, але підказки перечитано: прийнята пара більше не привид
    await waitFor(() => expect(within(panel).queryAllByTestId('ghost-topic').length).toBeLessThan(before));
    expect(within(panel).getByRole('link', { name: 'План тем' })).toHaveAttribute('href', `/me/journal/${demoGradebookId('СТП')}/plan`);
  });

  it('записану тему змінюють тут же, без діалогу над шторкою', async () => {
    const user = userEvent.setup();
    const { panel } = await renderPanel();
    const written = await within(panel).findByRole('heading', { name: 'Записані теми' }, { timeout: 5000 });
    const section = written.closest('section') as HTMLElement;
    await user.click(within(section).getAllByRole('button', { name: /^Змінити тему пари/ })[0] as HTMLElement);
    const field = within(section).getByRole('textbox', { name: 'Тема пари' });
    await user.clear(field);
    await user.type(field, 'Повторення перед модулем');
    await user.click(within(section).getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Тему пари збережено')).toBeInTheDocument();
  });

  it('409 під час прийняття: попередження, підказки перечитуються', async () => {
    const user = userEvent.setup();
    const { panel } = await renderPanel();
    await within(panel).findAllByTestId('ghost-topic', {}, { timeout: 5000 });
    server.use(
      http.post(apiPath('/me/journal/gradebooks/:id/topic-suggestions/accept'), () =>
        problem({ status: 409, slug: 'stale-data', title: 'Дані змінилися', detail: 'План змінився.' }),
      ),
    );
    await user.click(within(panel).getByRole('button', { name: 'Прийняти всі до сьогодні' }));
    expect(await screen.findByText('План тем щойно змінився. Підказки оновлено — перегляньте їх ще раз.')).toBeInTheDocument();
  });

  it('куратор бачить привиди, але без «Прийняти»', async () => {
    setMockGradebookViewer({ teacherId: groupNamed('4КІ1').curator?.id ?? null, admin: false });
    const { panel } = await renderPanel();
    await within(panel).findAllByTestId('ghost-topic', {}, { timeout: 5000 });
    expect(within(panel).queryByRole('button', { name: /^Прийняти/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Змінити тему пари/ })).not.toBeInTheDocument();
  });

  it('порожній план — речення замість привидів; помилка — «Спробувати ще раз»', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const { panel } = await renderPanel('КМ');
    expect(await within(panel).findByText('План тем порожній — підказувати теми ще нема з чого.', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(panel).queryByTestId('ghost-topic')).not.toBeInTheDocument();
  });

  it('помилка підказок — ErrorState з повтором', async () => {
    server.use(http.get(apiPath('/me/journal/gradebooks/:id/topic-suggestions'), () => problem({ status: 503, detail: 'Недоступно' })));
    const { panel } = await renderPanel();
    expect(await within(panel).findByRole('button', { name: 'Спробувати ще раз' }, { timeout: 5000 })).toBeInTheDocument();
  });
});
