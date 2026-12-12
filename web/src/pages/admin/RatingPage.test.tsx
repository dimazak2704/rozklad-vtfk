import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RatingCoefficientsDto, RatingSchemeDto } from '@/api/rating';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { Toaster } from '@/components/ui/Toaster';
import { SEMESTERS, SPECIALTIES } from '@/mocks/fixtures';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import RatingPage from './RatingPage';

const FIRST = SEMESTERS.find((s) => s.active)!;
const KI = SPECIALTIES.find((s) => s.letters === 'КІ')!;
const KI_4 = `/admin/rating?tab=coefficients&semester=${FIRST.id}&specialty=${KI.id}&course=4`;

function renderPage(route = '/admin/rating') {
  return renderWithProviders(
    <>
      <RatingPage />
      <Toaster />
      <ConfirmDialogHost />
    </>,
    { route },
  );
}

async function setNumber(name: string, value: string) {
  const user = userEvent.setup();
  const input = await screen.findByRole('spinbutton', { name });
  await user.clear(input);
  await user.type(input, `${value}{Enter}`);
}

describe('«Рейтинг»: формула', () => {
  it('показує помилку інваріанту одразу й не дає зберегти', async () => {
    renderPage();
    await setNumber('Успішність, до', '80');
    expect(await screen.findByText(/щонайменше 90% рейтингового бала, а зараз — 88,9%/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти формулу' })).toBeDisabled();
    expect(screen.getByText('Виправте формулу — приклад порахується знову.')).toBeInTheDocument();
  });

  it('зберігає зміну з версією і показує, хто зберіг', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('spinbutton', { name: 'Додаткові, до' });
    // без змін — лише рядок стану з меню дій, без липкої панелі з вимкненою кнопкою
    expect(screen.queryByRole('region', { name: 'Збереження формули' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ще дії з формулою' })).toBeInTheDocument();
    await setNumber('Додаткові, до', '8');
    expect(screen.getByRole('region', { name: 'Збереження формули' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти формулу' }));
    expect(await screen.findByText('Формулу рейтингу збережено')).toBeInTheDocument();
    const saved = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    expect(saved).toMatchObject({ version: 1, scheme: { extraCap: 8 } });
    expect(await screen.findByText(/^Збережено .*, admin\.$/)).toBeInTheDocument();
  });

  it('пише помилку сервера біля поля (400 з полями scheme.*)', async () => {
    server.use(
      http.put(apiPath('/admin/rating/scheme'), () =>
        problem({ status: 400, detail: 'Перевірте формулу.', errors: [{ field: 'scheme.decimals', message: 'Знаків після коми — від 0 до 4.' }] }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    await setNumber('Додаткові, до', '9');
    await user.click(screen.getByRole('button', { name: 'Зберегти формулу' }));
    expect(await screen.findByText('Знаків після коми — від 0 до 4.')).toBeInTheDocument();
  });

  it('409: каже, що формулу змінив інший адміністратор, і оновлює її', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('spinbutton', { name: 'Додаткові, до' });
    // хтось інший зберіг формулу після того, як сторінка її прочитала
    const dto = await api.get<RatingSchemeDto>('/admin/rating/scheme');
    await api.put('/admin/rating/scheme', { scheme: { ...dto.scheme, totalCap: 110, extraCap: 10 }, version: dto.version });

    await setNumber('Додаткові, до', '5');
    await user.click(screen.getByRole('button', { name: 'Зберегти формулу' }));
    expect(await screen.findByText(/Формулу щойно змінив інший адміністратор/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Оновити формулу' }));
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Рейтинговий бал, до' })).toHaveValue('110'));
    expect(screen.getByRole('spinbutton', { name: 'Додаткові, до' })).toHaveValue('10');
  });

  it('помилка завантаження — одне речення замість форми', async () => {
    server.use(http.get(apiPath('/admin/rating/scheme'), () => problem({ status: 403, detail: 'Немає доступу.' })));
    renderPage();
    expect(await screen.findByText(/^Формулу рейтингу не завантажено/)).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Успішність, до' })).not.toBeInTheDocument();
  });
});

describe('«Рейтинг»: коефіцієнти', () => {
  it('степер змінює рядок, зберігаються лише змінені рядки', async () => {
    const user = userEvent.setup();
    let sent: unknown = null;
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'PUT' && request.url.includes('/admin/rating/coefficients')) sent = await request.clone().json();
    });
    renderPage(KI_4);
    const list = await screen.findByRole('list', { name: 'Коефіцієнти дисциплін' });
    const first = within(list).getAllByRole('listitem')[0]!;
    expect(within(first).getByRole('spinbutton')).toHaveValue('0,6');
    // без змін липкої панелі немає: на телефоні вона б накривала список вимкненими кнопками
    expect(screen.queryByRole('region', { name: 'Збереження коефіцієнтів' })).not.toBeInTheDocument();
    expect(screen.getByText('Усе збережено.')).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: /^Збільшити коефіцієнт/ }));
    expect(screen.getByRole('region', { name: 'Збереження коефіцієнтів' })).toBeInTheDocument();
    expect(within(first).getByRole('spinbutton')).toHaveValue('0,7');
    expect(screen.getByText('Змінено 1 коефіцієнт.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Збережено 1 коефіцієнт')).toBeInTheDocument();
    expect(sent).toMatchObject({ rows: [{ coefficient: 0.7, version: 0 }] });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Збереження коефіцієнтів' })).not.toBeInTheDocument());
    server.events.removeAllListeners();
  });

  it('порожній коефіцієнт — помилка в рядку, зберегти не можна', async () => {
    const user = userEvent.setup();
    renderPage(KI_4);
    const list = await screen.findByRole('list', { name: 'Коефіцієнти дисциплін' });
    const input = within(within(list).getAllByRole('listitem')[1]!).getByRole('spinbutton');
    await user.clear(input);
    await user.tab();
    expect(await screen.findByText('Вкажіть коефіцієнт.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
  });

  it('409: оновлює список, скидає лише змінений іншим рядок і лишає решту правок', async () => {
    const user = userEvent.setup();
    renderPage(KI_4);
    const list = await screen.findByRole('list', { name: 'Коефіцієнти дисциплін' });
    const [a, b] = within(list).getAllByRole('listitem');
    await user.click(within(a!).getByRole('button', { name: /^Збільшити коефіцієнт/ }));
    await user.click(within(b!).getByRole('button', { name: /^Збільшити коефіцієнт/ }));

    // інший адміністратор змінив перший рядок
    const query = { semesterId: FIRST.id, specialtyId: KI.id, course: 4 };
    const dto = await api.get<RatingCoefficientsDto>('/admin/rating/coefficients', query);
    const row = dto.rows[0]!;
    await api.put('/admin/rating/coefficients', { rows: [{ disciplineId: row.discipline.id, coefficient: 2, version: row.version }] }, { query });

    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText(new RegExp(`Інший адміністратор щойно змінив: ${row.discipline.name}`))).toBeInTheDocument();
    await waitFor(() => expect(within(a!).getByRole('spinbutton')).toHaveValue('2'));
    expect(within(b!).getByRole('spinbutton')).toHaveValue('0,5');
    expect(screen.getByText('Змінено 1 коефіцієнт.')).toBeInTheDocument();
  });

  it('інший курс із незбереженими змінами питає підтвердження', async () => {
    const user = userEvent.setup();
    renderPage(KI_4);
    const list = await screen.findByRole('list', { name: 'Коефіцієнти дисциплін' });
    await user.click(within(within(list).getAllByRole('listitem')[0]!).getByRole('button', { name: /^Збільшити коефіцієнт/ }));
    await user.click(screen.getByRole('radio', { name: '3 курс' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Перейти без збереження?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Залишитися' }));
    expect(screen.getByText('Змінено 1 коефіцієнт.')).toBeInTheDocument();
  });
});
