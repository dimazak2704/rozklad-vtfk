import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { AssistPurposesDto } from '@/api/assist';
import { api } from '@/api/client';
import { Toaster } from '@/components/ui/Toaster';
import { setMockAiProvider } from '@/mocks/handlers/assist';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import AiPage from './AiPage';

function renderPage() {
  return renderWithProviders(
    <>
      <AiPage />
      <Toaster />
    </>,
    { route: '/admin/ai' },
  );
}

const switchOf = (name: string) => screen.findByRole('switch', { name });

describe('сторінка «ШІ»', () => {
  it('демо-стенд: режим, дві групи цілей за DEC-10 і витрати за цілями', async () => {
    renderPage();
    expect(await screen.findByText(/^Демо-ШІ: відповіді-зразки, ключ не налаштовано\./)).toBeInTheDocument();

    const shape = screen.getByRole('region', { name: 'Без даних студентів' });
    const students = screen.getByRole('region', { name: 'З даними студентів' });
    expect(within(shape).getAllByRole('switch')).toHaveLength(4);
    expect(within(students).getAllByRole('switch')).toHaveLength(4);
    expect(await switchOf('Розпізнавання структури списку групи')).toBeChecked();
    expect(await switchOf('Тижневий огляд групи для куратора')).not.toBeChecked();

    const table = await screen.findByRole('table', { name: 'Витрати ШІ сьогодні за цілями' });
    expect(await within(table).findByRole('rowheader', { name: 'Пошук потрібного документа' })).toBeInTheDocument();
    expect(within(table).getAllByText('Демо-ШІ').length).toBeGreaterThan(0);
  });

  it('перемикач діє одразу й зберігається на сервері', async () => {
    const user = userEvent.setup();
    renderPage();
    const summary = await switchOf('Тижневий огляд групи для куратора');
    await user.click(summary);
    expect(summary).toBeChecked();
    await waitFor(async () => {
      const saved = await api.get<AssistPurposesDto>('/admin/assist/purposes');
      expect(saved.purposes.find((p) => p.purpose === 'GROUP_SUMMARY')?.enabled).toBe(true);
    });
    await waitFor(() => expect(screen.getByText(/змінено .+, admin/)).toBeInTheDocument());
  });

  it('два швидкі перемикання не дають самі собі 409', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await switchOf('Питання звичайною мовою'));
    await user.click(await switchOf('Чернетки коментарів і повідомлень'));
    await waitFor(async () => {
      const saved = await api.get<AssistPurposesDto>('/admin/assist/purposes');
      const enabled = saved.purposes.filter((p) => p.enabled).map((p) => p.purpose);
      expect(enabled).toEqual(expect.arrayContaining(['NL_QUERY', 'TEXT_DRAFT']));
    });
    expect(screen.queryByText(/Дані вже змінив хтось інший/)).not.toBeInTheDocument();
  });

  it('чужа зміна між читанням і записом: 409 — пояснення, перемикач повертається до стану сервера', async () => {
    const user = userEvent.setup();
    renderPage();
    const summary = await switchOf('Тижневий огляд групи для куратора');
    // інший адміністратор встиг змінити список
    await api.put('/admin/assist/purposes', { version: 0, purposes: [{ purpose: 'PROGRAM_TOPICS', enabled: false }] });
    await user.click(summary);
    expect(await screen.findByText(/Дані вже змінив хтось інший/)).toBeInTheDocument();
    await waitFor(() => expect(summary).not.toBeChecked());
    await waitFor(async () => expect(await switchOf('Теми з робочої програми')).not.toBeChecked());
  });

  it('без ключа: речення «ШІ вимкнено», цілі пояснюють, що ключа немає', async () => {
    setMockAiProvider('OFF');
    renderPage();
    expect(await screen.findByText(/^ШІ вимкнено: ключ не налаштовано\./)).toBeInTheDocument();
    expect(await screen.findAllByText('Увімкнено, але ключ ШІ не налаштовано')).toHaveLength(4);
  });

  it('налаштування не завантажились — стан помилки з повтором; витрати живуть окремо', async () => {
    server.use(http.get(apiPath('/admin/assist/purposes'), () => problem({ status: 500 })));
    renderPage();
    expect(await screen.findByText('Налаштування ШІ не завантажено.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати ще раз/ })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Витрати ШІ сьогодні за цілями' })).toBeInTheDocument();
  });

  it('старіший importer без розбивки — загальні цифри й чесне речення', async () => {
    server.use(
      http.get(apiPath('/import/ai/usage'), () =>
        HttpResponse.json({
          today: { calls: 2, inputTokens: 10, outputTokens: 2, costUsd: 0.4 },
          dailyBudgetUsd: 5,
          remainingUsd: 4.6,
          model: { text: 't', vision: 'v' },
          enabled: true,
        }),
      ),
    );
    renderPage();
    expect(await screen.findByText('Розбивки за цілями цей сервер ще не надає.')).toBeInTheDocument();
    expect(screen.getByText(/2\sвиклики, \$0\.40 з \$5\.00 денного бюджету\./)).toBeInTheDocument();
  });
});
