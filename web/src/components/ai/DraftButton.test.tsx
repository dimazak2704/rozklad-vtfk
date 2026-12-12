import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { DraftRequest } from '@/api/ask';
import { assistKeys, type AssistPurposesDto } from '@/api/assist';
import { api } from '@/api/client';
import { findGroupByCode } from '@/mocks/fixtures';
import { setMockAiProvider } from '@/mocks/handlers/assist';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { DraftButton } from './DraftButton';

vi.setConfig({ testTimeout: 20_000 });
const WAIT = { timeout: 10_000 };
const GROUP_ID = findGroupByCode('4КІ1')?.id ?? '';

/** Увімкнути ціль `TEXT_DRAFT` у мок-API (як адміністратор на сторінці «ШІ»). */
async function enableDrafts() {
  const list = await api.get<AssistPurposesDto>('/admin/assist/purposes');
  await api.put('/admin/assist/purposes', { version: list.version, purposes: [{ purpose: 'TEXT_DRAFT', enabled: true }] });
}

describe('DraftButton', () => {
  it('ціль TEXT_DRAFT вимкнено (DEC-10) — кнопки немає взагалі', async () => {
    const { queryClient } = renderWithProviders(<DraftButton kind="GRADE_COMMENT" onInsert={() => undefined} />);
    // можливості завантажились, а кнопки так і немає
    await waitFor(() => expect(queryClient.getQueryData(assistKeys.capabilities())).toBeDefined(), WAIT);
    expect(screen.queryByRole('button', { name: 'Чернетка з ШІ' })).not.toBeInTheDocument();
  });

  it('відкриває блок на місці, пише чернетку з контекстом і тоном, перемикає варіанти й вставляє обраний', async () => {
    await enableDrafts();
    const user = userEvent.setup();
    const onInsert = vi.fn();
    const sent: DraftRequest[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/assist/draft')) sent.push((await request.clone().json()) as DraftRequest);
    });
    renderWithProviders(<DraftButton kind="GROUP_ANNOUNCEMENT" context="Завтра контрольна з СТП" groupId={GROUP_ID} discipline="СТП" onInsert={onInsert} />);

    const toggle = await screen.findByRole('button', { name: 'Чернетка з ШІ' }, WAIT);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('group', { name: 'Оголошення групі' });
    expect(within(panel).getByRole('textbox', { name: 'Про що написати' })).toHaveValue('Завтра контрольна з СТП');

    await user.click(within(panel).getByRole('combobox', { name: 'Тон' }));
    await user.click(await screen.findByRole('option', { name: 'Тепло' }));
    await user.click(within(panel).getByRole('button', { name: 'Написати чернетку' }));

    const first = await within(panel).findByText(/Вітаю, групо! Завтра контрольна з СТП/, {}, WAIT);
    const firstText = first.textContent;
    expect(within(panel).getByText('Демо-ШІ: відповіді-зразки, ключ не налаштовано')).toBeInTheDocument();
    expect(sent.at(-1)).toEqual({ kind: 'GROUP_ANNOUNCEMENT', tone: 'FRIENDLY', context: 'Завтра контрольна з СТП', groupId: GROUP_ID, studentId: null, discipline: 'СТП' });

    await user.click(within(panel).getByRole('radio', { name: 'Варіант 2' }));
    const second = panel.querySelector('[data-draft-text]')?.textContent ?? '';
    expect(second).not.toBe(firstText);
    await user.click(within(panel).getByRole('button', { name: 'Вставити' }));
    expect(onInsert).toHaveBeenCalledWith(second);
    expect(screen.queryByRole('group', { name: 'Оголошення групі' })).not.toBeInTheDocument();
    server.events.removeAllListeners();
  });

  it('без контексту запитати не можна; задовгий контекст — помилка поля без запиту', async () => {
    await enableDrafts();
    const user = userEvent.setup();
    renderWithProviders(<DraftButton kind="STUDENT_MESSAGE" onInsert={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: 'Чернетка з ШІ' }, WAIT));
    expect(screen.getByRole('button', { name: 'Написати чернетку' })).toBeDisabled();
    const field = screen.getByRole('textbox', { name: 'Про що написати' });
    await user.click(field);
    await user.paste('а'.repeat(2001));
    expect(screen.getByText('Не більше 2000 символів.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Написати чернетку' })).toBeDisabled();
  });

  it('відмова сервера пояснюється словами: ліміт ШІ (429) з повтором, вимкнений ШІ (503) без повтору', async () => {
    await enableDrafts();
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.post(apiPath('/assist/draft'), () => {
        calls += 1;
        if (calls === 1) {
          return problem({ status: 429, code: 'ASSIST_RATE_LIMITED', detail: 'Забагато запитів до ШІ за останню годину. Спробуйте трохи пізніше.' });
        }
        return problem({ status: 503, code: 'AI_DISABLED', detail: 'Вимкнено' });
      }),
    );
    renderWithProviders(<DraftButton kind="PARENT_MESSAGE" context="Пропуски" onInsert={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: 'Чернетка з ШІ' }, WAIT));
    await user.click(screen.getByRole('button', { name: 'Написати чернетку' }));
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Забагато запитів до ШІ за останню годину');
    await user.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByText(/ШІ для цього вимкнено/, {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).not.toBeInTheDocument();
    // «Продовжити вручну» закриває блок
    await user.click(screen.getByRole('button', { name: 'Продовжити вручну' }));
    expect(screen.queryByRole('button', { name: 'Написати чернетку' })).not.toBeInTheDocument();
  });

  it('справжній ШІ (LIVE) — позначка «імена студентів не передаються»', async () => {
    setMockAiProvider('LIVE');
    await enableDrafts();
    server.use(http.post(apiPath('/assist/draft'), () => HttpResponse.json({ draft: 'Текст', alternatives: [], source: 'LIVE' })));
    const user = userEvent.setup();
    renderWithProviders(<DraftButton kind="GRADE_COMMENT" context="Добре" onInsert={() => undefined} />);
    await user.click(await screen.findByRole('button', { name: 'Чернетка з ШІ' }, WAIT));
    await user.click(screen.getByRole('button', { name: 'Написати чернетку' }));
    expect(await screen.findByText('ШІ-пропозиція · імена студентів не передаються', {}, WAIT)).toBeInTheDocument();
    // один варіант — без перемикача
    expect(screen.queryByRole('radio', { name: 'Варіант 1' })).not.toBeInTheDocument();
  });
});
