import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ExtraTypesDto } from '@/api/rating';
import { Toaster } from '@/components/ui/Toaster';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import RatingPage from '@/pages/admin/RatingPage';
import { renderWithProviders } from '@/test/render';

function renderTab() {
  return renderWithProviders(
    <>
      <RatingPage />
      <Toaster />
    </>,
    { route: '/admin/rating?tab=extra' },
  );
}

const rows = () => screen.getAllByTestId('extra-type-row');

describe('admin «Рейтинг → Додаткові бали»', () => {
  it('adds an achievement, reorders, removes one and saves the whole list with the version', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('list', { name: 'Досягнення за порядком у заявці' });
    expect(rows()).toHaveLength(4);
    // nothing changed — no sticky bar
    expect(screen.queryByRole('region', { name: 'Збереження переліку' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Додати досягнення' }));
    const added = rows().at(-1)!;
    await user.type(within(added).getByRole('textbox', { name: /^Назва/ }), 'Хакатон');
    await user.click(within(added).getByRole('button', { name: 'Вище: Хакатон' }));
    await user.click(screen.getByRole('button', { name: 'Прибрати: Волонтерство' }));
    expect(screen.getByText('Прибрані: 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Зберегти перелік' }));
    expect(await screen.findByText('Перелік досягнень збережено')).toBeInTheDocument();
    const saved = await api.get<ExtraTypesDto>('/admin/rating/extra-types');
    expect(saved.version).toBe(1);
    expect(saved.types.filter((t) => t.active).map((t) => t.name)).toEqual([
      'Олімпіада: призове місце',
      'Доповідь на конференції',
      'Спортивні змагання',
      'Хакатон',
    ]);
    expect(saved.types.find((t) => t.name === 'Волонтерство')?.active).toBe(false);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Збереження переліку' })).not.toBeInTheDocument());
  });

  it('flags a duplicate name and an empty name next to the field and blocks saving', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('list', { name: 'Досягнення за порядком у заявці' });
    const second = rows()[1]!;
    const name = within(second).getByRole('textbox', { name: /^Назва/ });
    await user.clear(name);
    expect(within(second).getByText('Вкажіть назву.')).toBeInTheDocument();
    await user.type(name, 'олімпіада: призове місце');
    expect(within(second).getByText('Така назва вже є в переліку.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти перелік' })).toBeDisabled();
  });

  it('asks to reload when another admin saved first', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('list', { name: 'Досягнення за порядком у заявці' });
    server.use(
      http.put(apiPath('/admin/rating/extra-types'), () =>
        problem({ status: 409, slug: 'stale-data', code: 'RATING_EXTRA_TYPES_CHANGED', title: 'Дані змінилися', detail: 'Перелік змінив інший адміністратор.' }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Прибрати: Волонтерство' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти перелік' }));
    expect(await screen.findByText(/Перелік щойно змінив інший адміністратор/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Оновити перелік' })).toBeInTheDocument();
  });

  it('puts server field errors on the right row', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByRole('list', { name: 'Досягнення за порядком у заявці' });
    server.use(
      http.put(apiPath('/admin/rating/extra-types'), () =>
        problem({ status: 400, detail: 'Перевірте перелік.', errors: [{ field: 'types[2].name', message: 'Назва зайнята на сервері.' }] }),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Прибрати: Волонтерство' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти перелік' }));
    expect(await within(rows()[2]!).findByText('Назва зайнята на сервері.')).toBeInTheDocument();
  });
});
