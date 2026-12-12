import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotifyPreferencesDto } from '@/api/notify-preferences';
import { notify } from '@/components/ui';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { MATRIX_TABLE_QUERY, PreferencesMatrix } from './PreferencesMatrix';
import { UNDO_TOAST_ID } from './PreferencesMatrix.hooks';

const WAIT = { timeout: 4_000 };
const original = window.matchMedia;

/** Ширина вікна: `wide` — від 640 px (таблиця), інакше телефон (список). */
function viewport(wide: boolean) {
  window.matchMedia = ((query: string) => ({ ...original(query), matches: wide && query === MATRIX_TABLE_QUERY }));
}

const getPrefs = () => fetch(apiPath('/notify/preferences/me')).then((response) => response.json() as Promise<NotifyPreferencesDto>);
const cell = (prefs: NotifyPreferencesDto, kind: string, channel: string) =>
  prefs.kinds.find((k) => k.kind === kind)?.channels.find((c) => c.channel === channel);

function renderMatrix(props: Partial<{ telegram: boolean; curator: boolean }> = {}) {
  return renderWithProviders(<PreferencesMatrix telegram={props.telegram ?? true} curator={props.curator ?? false} />);
}

beforeEach(() => resetMockStores());
afterEach(() => {
  window.matchMedia = original;
  vi.restoreAllMocks();
});

describe('матриця від 640 px — таблиця', () => {
  beforeEach(() => viewport(true));

  it('стовпці каналів, рядки видів за групами; фіксоване правило — словом', async () => {
    renderMatrix();
    const table = await screen.findByRole('table', { name: 'Викладачу' }, WAIT);
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent);
    // «Коли» в кожній таблиці, бо вибір режиму є хоч в одній групі: стовпці стоять один під одним
    expect(headers).toEqual(['Сповіщення', 'У застосунку', 'Telegram', 'Пошта', 'Коли']);
    expect(within(table).getByRole('rowheader', { name: /Вам поставили заміну/ })).toBeInTheDocument();
    expect(within(table).getByText('Вам поставили заміну — Telegram: завжди, вимкнути не можна')).toBeInTheDocument();
    // вибір режиму — лише там, де режимів кілька; «Одразу» без вибору не пишемо
    const admin = screen.getByRole('table', { name: 'Диспетчеру' });
    expect(within(admin).getAllByRole('combobox')).toHaveLength(1);
    expect(within(table).queryByText('Одразу')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Куратору' })).not.toBeInTheDocument();
    expect(screen.queryByText('Нові оцінки')).not.toBeInTheDocument();
  });

  it('куратор бачить і кураторські види', async () => {
    renderMatrix({ curator: true });
    expect(await screen.findByRole('table', { name: 'Куратору' }, WAIT)).toBeInTheDocument();
  });

  it('перемикач клітинки зберігає одразу, «Скасувати» повертає як було', async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderMatrix();
    const toggle = await screen.findByRole('switch', { name: 'Вам поставили заміну — Пошта' }, WAIT);
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();

    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    expect(undo).toHaveBeenCalledWith('«Вам поставили заміну» більше не приходить на пошту', expect.objectContaining({ id: UNDO_TOAST_ID }));
    const saved = await getPrefs();
    expect(saved.version).toBe(1);
    expect(cell(saved, 'SUBSTITUTION_NOTICE', 'EMAIL')?.enabled).toBe(false);

    const success = vi.spyOn(notify, 'success');
    undo.mock.calls[0]![1].onUndo();
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Вам поставили заміну — Пошта' })).toBeChecked());
    await waitFor(() => expect(success).toHaveBeenCalledWith('«Вам поставили заміну» знову приходить на пошту', { id: UNDO_TOAST_ID }));
    // «Скасувати» саме себе не пропонує скасувати
    expect(undo).toHaveBeenCalledTimes(1);
    const restored = await getPrefs();
    expect(restored.version).toBe(2);
    expect(cell(restored, 'SUBSTITUTION_NOTICE', 'EMAIL')?.enabled).toBe(true);
  });

  it('головний перемикач пошти вимикає стовпець, вибір у клітинках лишається видно', async () => {
    const user = userEvent.setup();
    renderMatrix();
    await user.click(await screen.findByRole('switch', { name: 'Листи на пошту' }, WAIT));
    const cellSwitch = screen.getByRole('switch', { name: 'Вам поставили заміну — Пошта' });
    expect(cellSwitch).toBeDisabled();
    expect(cellSwitch).toBeChecked();
    expect(within(screen.getByRole('table', { name: 'Викладачу' })).getByText('вимкнено')).toBeInTheDocument();
    await waitFor(async () => expect((await getPrefs()).channels.find((c) => c.channel === 'EMAIL')?.enabled).toBe(false));
  });

  it('режим «Коли» вибирається зі списку', async () => {
    const user = userEvent.setup();
    renderMatrix();
    await user.click(await screen.findByRole('combobox', { name: 'Нова заява щодо рейтингу — коли' }, WAIT));
    await user.click(await screen.findByRole('option', { name: 'Раз на день' }));
    await waitFor(async () => expect((await getPrefs()).kinds.find((k) => k.kind === 'CLAIM_SUBMITTED')?.digestMode).toBe('DAILY'));
  });
});

describe('матриця на телефоні — список', () => {
  beforeEach(() => viewport(false));

  it('без таблиці: під кожним видом речення «як прийде», воно оновлюється з перемикачем', async () => {
    const user = userEvent.setup();
    renderMatrix();
    expect(await screen.findByRole('switch', { name: 'Вам поставили заміну — Пошта' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const item = screen.getByText('Вам поставили заміну').closest('li')!;
    expect(within(item).getByText('Одразу: у Telegram і на пошту.')).toBeInTheDocument();
    expect(within(item).getByText('Завжди')).toBeInTheDocument();
    await user.click(within(item).getByRole('switch', { name: 'Вам поставили заміну — Пошта' }));
    expect(within(item).getByText('Одразу: у Telegram.')).toBeInTheDocument();
  });

  it('режим перемикається сегментами', async () => {
    const user = userEvent.setup();
    renderMatrix();
    const group = await screen.findByRole('radiogroup', { name: 'Нова заява щодо рейтингу — коли' }, WAIT);
    await user.click(within(group).getByRole('radio', { name: 'Раз на день' }));
    const item = screen.getByText('Нова заява щодо рейтингу').closest('li')!;
    expect(within(item).getByText(/^Раз на день:/)).toBeInTheDocument();
  });
});

describe('стани й помилки', () => {
  beforeEach(() => viewport(false));

  it('застаріле збереження (409): повідомлення в матриці, стан перечитано, «Зрозуміло» ховає', async () => {
    const failed = vi.spyOn(notify, 'error');
    // хтось уже зберіг налаштування в іншій вкладці
    await fetch(apiPath('/notify/preferences/me'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 0, emailEnabled: false }),
    });
    const user = userEvent.setup();
    const { queryClient } = renderMatrix();
    await screen.findByRole('switch', { name: 'Листи на пошту' }, WAIT);
    // кеш тримає версію 0, а сервер — уже 1
    queryClient.setQueryData<NotifyPreferencesDto>(['notify', 'preferences', 'me'], (prefs) => prefs && { ...prefs, version: 0 });

    const claim = screen.getByRole('switch', { name: 'Нова заява щодо рейтингу — Telegram' });
    await user.click(claim);
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Налаштування щойно змінили в іншій вкладці чи на іншому пристрої, тому цю зміну не збережено.');
    expect(failed).not.toHaveBeenCalled();
    // перечитали збережений стан: зміну не застосовано
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Нова заява щодо рейтингу — Telegram' })).toBeChecked());
    expect((await getPrefs()).version).toBe(1);

    await user.click(within(alert).getByRole('button', { name: 'Зрозуміло' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('інша помилка збереження — сповіщення, без повідомлення про застарілі дані', async () => {
    const failed = vi.spyOn(notify, 'error');
    server.use(http.put(apiPath('/notify/preferences/me'), () => problem({ status: 503, detail: 'Сервіс недоступний.' })));
    const user = userEvent.setup();
    renderMatrix();
    const toggle = await screen.findByRole('switch', { name: 'Вам поставили заміну — Пошта' }, WAIT);
    await user.click(toggle);
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.anything(), 'Не вдалося зберегти налаштування сповіщень'));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Вам поставили заміну — Пошта' })).toBeChecked());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('без бота про Telegram ані слова', async () => {
    renderMatrix({ telegram: false });
    expect(await screen.findByRole('switch', { name: 'Листи на пошту' }, WAIT)).toBeInTheDocument();
    // назви видів приходять із сервера (без бота він сам не перелічує Telegram-види), тож тут — канал
    expect(screen.queryByRole('switch', { name: /— Telegram$/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Сповіщення в Telegram')).not.toBeInTheDocument();
    const notice = screen.getByText('Вам поставили заміну').closest('li')!;
    expect(within(notice).getByText('Одразу: на пошту.')).toBeInTheDocument();
  });

  it('пошта не працює на сервері: головний перемикач недоступний і пояснено чому', async () => {
    const prefs = await getPrefs();
    server.use(
      http.get(apiPath('/notify/preferences/me'), () =>
        HttpResponse.json({ ...prefs, channels: prefs.channels.map((c) => (c.channel === 'EMAIL' ? { ...c, available: false } : c)) }),
      ),
    );
    renderMatrix();
    const master = await screen.findByRole('switch', { name: 'Листи на пошту' }, WAIT);
    expect(master).toBeDisabled();
    expect(master).toHaveAccessibleDescription('Сервер поки не надсилає листи.');
    expect(screen.getByRole('switch', { name: 'Вам поставили заміну — Пошта' })).toBeDisabled();
  });

  it('тихі години: час зберігається, коли поле втратило фокус; однаковий початок і кінець — підказка без запиту', async () => {
    const put = vi.fn();
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'PUT') put();
    });
    renderMatrix();
    const from = await screen.findByLabelText('З', {}, WAIT);
    const to = screen.getByLabelText('До');
    expect(screen.getByText('З 22:00 до 07:30 сповіщення чекають кінця тихих годин. Термінові, як-от заміни, приходять одразу.')).toBeInTheDocument();

    fireEvent.change(from, { target: { value: '07:30' } });
    fireEvent.blur(from);
    expect(screen.getByText('Тихі години мають закінчуватися в інший час, ніж починаються.')).toBeInTheDocument();
    expect(from).toHaveAttribute('aria-invalid', 'true');
    expect(put).not.toHaveBeenCalled();

    fireEvent.change(from, { target: { value: '23:00' } });
    fireEvent.blur(from);
    await waitFor(async () => expect((await getPrefs()).quietHours).toEqual({ enabled: true, from: '23:00', to: '07:30' }));
    expect(to).toHaveValue('07:30');
    server.events.removeAllListeners();
  });

  it('вимкнені тихі години ховають поля часу', async () => {
    const user = userEvent.setup();
    renderMatrix();
    await user.click(await screen.findByRole('switch', { name: 'Тихі години' }, WAIT));
    expect(screen.queryByLabelText('З')).not.toBeInTheDocument();
    expect(screen.getByText('Сповіщення приходять у будь-який час.')).toBeInTheDocument();
  });

  it('одна група видів — без видимого заголовка групи', async () => {
    const prefs = await getPrefs();
    server.use(
      http.get(apiPath('/notify/preferences/me'), () => HttpResponse.json({ ...prefs, kinds: prefs.kinds.filter((k) => k.audience === 'TEACHER') })),
    );
    renderMatrix();
    expect(await screen.findByRole('heading', { name: 'Що надсилати' }, WAIT)).toHaveClass('sr-only');
    expect(screen.queryByRole('heading', { name: 'Викладачу' })).not.toBeInTheDocument();
  });

  it('налаштування не завантажились — помилка з повтором', async () => {
    server.use(http.get(apiPath('/notify/preferences/me'), () => problem({ status: 503, detail: 'Сервіс недоступний.' })));
    renderMatrix();
    expect(await screen.findByText(/Налаштування сповіщень не завантажено/, {}, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
  });
});
