import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskResultDto, InterpretDto, QueryDsl } from '@/api/ask';
import type * as files from '@/lib/files';
import { saveFile } from '@/lib/files';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import AskPage from './AskPage';

vi.mock('@/lib/files', async (importOriginal) => ({
  ...(await importOriginal<typeof files>()),
  saveFile: vi.fn(() => Promise.resolve('downloaded')),
}));
vi.setConfig({ testTimeout: 20_000 });

const WAIT = { timeout: 10_000 };
const QUESTION = 'хто має більше 20 год пропусків у 4КІ1 за жовтень';
const at = (q: string) => `/me/ask?q=${encodeURIComponent(q)}`;

describe('AskPage', () => {
  beforeEach(() => setMockStandTime('2026-11-20T08:00:00Z'));
  afterEach(() => {
    setMockStandTime(null);
    vi.mocked(saveFile).mockClear();
  });

  it('без питання — приклади; натиск на приклад питає й показує фішки та таблицю з іменами', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AskPage />, { route: '/me/ask' });
    expect(screen.getByRole('heading', { level: 1, name: 'Питання' })).toBeInTheDocument();
    const example = await screen.findByRole('button', { name: `«${QUESTION}»` }, WAIT);
    await user.click(example);

    const chips = await screen.findByRole('list', { name: 'Частини питання' }, WAIT);
    expect(within(chips).getByRole('button', { name: 'Що рахуємо: Пропуски, год. Змінити' })).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Група: 4КІ1. Змінити' })).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Період: 01.10.2026–31.10.2026. Змінити' })).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Поріг: більше 20. Змінити' })).toBeInTheDocument();
    expect(screen.getByText('Розібрали за правилами, без ШІ.')).toBeInTheDocument();

    const sentence = await screen.findByRole('heading', { level: 2, name: /студент.* — більше 20 год\./ }, WAIT);
    expect(sentence).toBeInTheDocument();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(within(table).getByRole('columnheader', { name: 'Студент' })).toBeInTheDocument();
    // поле питання тримає текст питання з адреси
    expect(screen.getByRole('textbox', { name: 'Що хочете дізнатися?' })).toHaveValue(QUESTION);
  });

  it('правка фішки порогу перераховує таблицю на місці; «Як у питанні» повертає зрозуміле', async () => {
    const user = userEvent.setup();
    const runs: QueryDsl[] = [];
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/assist/query/run')) runs.push((await request.clone().json()) as QueryDsl);
    });
    renderWithProviders(<AskPage />, { route: at(QUESTION) });
    await screen.findByRole('table', {}, WAIT);
    const before = within(screen.getByRole('table')).getAllByRole('row').length;

    await user.click(screen.getByRole('button', { name: 'Поріг: більше 20. Змінити' }));
    const editor = await screen.findByRole('dialog', { name: 'Поріг' });
    const value = within(editor).getByRole('spinbutton', { name: 'Значення, год' });
    await user.clear(value);
    await user.type(value, '4');
    await user.click(within(editor).getByRole('button', { name: 'Застосувати' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Поріг: більше 4. Змінити' })).toBeInTheDocument());
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row').length).toBeGreaterThan(before), WAIT);
    expect(runs.at(-1)).toMatchObject({ comparator: 'GT', threshold: 4 });

    await user.click(screen.getByRole('button', { name: 'Як у питанні' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Поріг: більше 20. Змінити' })).toBeInTheDocument());
    server.events.removeAllListeners();
  });

  it('незрозуміле питання — пунктирні фішки, уточнення й примітка про вимкнений ШІ; таблиці немає', async () => {
    renderWithProviders(<AskPage />, { route: at('як справи в 4КІ1') });
    expect(await screen.findByRole('button', { name: 'Що рахуємо: оберіть, що рахувати' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText(/Не зрозуміли, що порахувати/)).toBeInTheDocument();
    expect(screen.getByText('ШІ для питань вимкнено, тож питання читали лише правила.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('обравши, що рахувати, неповне питання стає повним і рахується', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AskPage />, { route: at('як справи в 4КІ1') });
    await user.click(await screen.findByRole('button', { name: 'Що рахуємо: оберіть, що рахувати' }, WAIT));
    await user.click(within(await screen.findByRole('dialog', { name: 'Що рахуємо' })).getByRole('button', { name: 'Середній бал' }));
    expect(await screen.findByRole('table', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Оцінки рахуються за весь семестр, а не лише за обраний період.')).toBeInTheDocument();
  });

  it('чужа група — пояснення біля поля (403), без блоку помилки', async () => {
    server.use(
      http.get(apiPath('/assist/query'), () =>
        problem({ status: 403, code: 'ASSIST_SCOPE_FORBIDDEN', detail: 'Немає доступу до даних групи 1ЕМ1: питати можна лише про групи, де ви викладаєте або є куратором.' }),
      ),
    );
    renderWithProviders(<AskPage />, { route: at('пропуски 1ЕМ1') });
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Немає доступу до даних групи 1ЕМ1');
    expect(screen.getByRole('textbox', { name: 'Що хочете дізнатися?' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('button', { name: /Спробувати ще раз/ })).not.toBeInTheDocument();
  });

  it('збій сервера — блок помилки з повтором; повтор показує відповідь', async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get(apiPath('/assist/query'), () => {
        calls += 1;
        return calls === 1 ? problem({ status: 500, detail: 'Збій' }) : undefined;
      }),
    );
    renderWithProviders(<AskPage />, { route: at(QUESTION) });
    await user.click(await screen.findByRole('button', { name: /Спробувати ще раз/ }, WAIT));
    expect(await screen.findByRole('list', { name: 'Частини питання' }, WAIT)).toBeInTheDocument();
  });

  it('помилка запиту на підрахунок (400 з полями) — речення з повідомленням поля', async () => {
    server.use(
      http.post(apiPath('/assist/query/run'), () =>
        problem({ status: 400, detail: 'Перевірте запит.', errors: [{ field: 'period.to', message: 'Період не довший за рік.' }] }),
      ),
    );
    renderWithProviders(<AskPage />, { route: at(QUESTION) });
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Період не довший за рік.');
  });

  it('порожній результат — речення словами й «Без порогу» прибирає поріг', async () => {
    const user = userEvent.setup();
    const empty = (dsl: QueryDsl): AskResultDto => ({
      dsl: dsl as AskResultDto['dsl'],
      interpretation: { text: '', chips: [] },
      columns: [
        { key: 'student', label: 'Студент' },
        { key: 'value', label: 'Пропуски, год' },
      ],
      rows: [],
      total: 0,
      truncated: false,
      notices: [],
    });
    let lastBody: QueryDsl | null = null;
    server.use(
      http.post(apiPath('/assist/query/run'), async ({ request }) => {
        lastBody = (await request.json()) as QueryDsl;
        return HttpResponse.json(empty(lastBody));
      }),
    );
    renderWithProviders(<AskPage />, { route: at(QUESTION) });
    expect(await screen.findByRole('heading', { name: 'За цією умовою нікого не знайдено.' }, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Без порогу' }));
    await waitFor(() => expect(lastBody).toMatchObject({ comparator: null, threshold: null }));
    expect(await screen.findByRole('heading', { name: 'За цей період даних немає.' }, WAIT)).toBeInTheDocument();
  });

  it('«Завантажити Excel» і «CSV» віддають файли з назвою групи', async () => {
    const user = userEvent.setup();
    renderWithProviders(<AskPage />, { route: at(QUESTION) });
    await screen.findByRole('table', {}, WAIT);
    await user.click(screen.getByRole('button', { name: 'Завантажити Excel' }));
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    const calls = vi.mocked(saveFile).mock.calls;
    expect(calls).toHaveLength(2);
    const [xlsx, xlsxName] = calls[0] as [Blob, string];
    const [csv, csvName] = calls[1] as [Blob, string];
    expect(xlsxName).toMatch(/^Питання 4КІ1 \d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(xlsx.type).toContain('spreadsheetml');
    expect(csvName).toMatch(/\.csv$/);
    const text = await csv.text();
    expect(text.split('\r\n')[0]).toContain('Студент;Пропуски, год;З них з поважної причини');
  });

  it('питання з ШІ (DEMO) — позначка «Демо-ШІ» замість «за правилами»', async () => {
    server.use(
      http.get(apiPath('/assist/query'), () => {
        const body: InterpretDto = {
          dsl: { metric: null, scope: null, period: null, comparator: null, threshold: null, groupBy: 'STUDENT', order: 'DESC', limit: 100 },
          interpretation: { text: '', chips: [] },
          source: 'DEMO',
          complete: false,
          clarification: 'Оберіть групу.',
          notices: [],
          options: { groups: [], disciplines: [] },
        };
        return HttpResponse.json(body);
      }),
    );
    renderWithProviders(<AskPage />, { route: at('щось складне') });
    expect(await screen.findByText('Демо-ШІ: відповіді-зразки, ключ не налаштовано', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('Розібрали за правилами, без ШІ.')).not.toBeInTheDocument();
  });
});
