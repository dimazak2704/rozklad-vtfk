import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BindingCodeDto, BotStatusDto, ChatBindingDto } from '@/api/types';
import { groupNamed } from '@/mocks/fixtures/catalog';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { BindingCodeDialog } from './BindingCodeDialog';

const BOT: BotStatusDto = { username: 'college_test_bot', link: 'https://t.me/college_test_bot', mode: 'POLLING', connected: true, enabled: true };
const CODE: BindingCodeDto = {
  code: 'ABCD-EFGH',
  type: 'ADMIN_CHAT',
  label: 'Чат диспетчерів',
  expiresAt: '2036-11-09T09:00:00Z',
  deepLink: 'https://t.me/old_name_bot?start=ABCDEFGH',
  groupLink: null,
  command: null,
};

async function createCode() {
  const user = userEvent.setup();
  server.use(http.post(apiPath('/notify/bindings/codes'), () => HttpResponse.json(CODE, { status: 201 })));
  renderWithProviders(<BindingCodeDialog open onOpenChange={() => undefined} />);
  await user.click(screen.getByRole('radio', { name: /Чат диспетчерів/ }));
  await user.click(screen.getByRole('button', { name: 'Створити код' }));
  await screen.findByText('Код готовий');
}

describe('BindingCodeDialog: який бот', () => {
  it('називає бота, запущеного на сервері, і веде посилання та QR саме до нього', async () => {
    server.use(http.get(apiPath('/notify/bot'), () => HttpResponse.json(BOT)));
    await createCode();
    expect(screen.getByRole('link', { name: 'https://t.me/college_test_bot?start=ABCDEFGH' })).toBeInTheDocument();
    expect(screen.getByTitle('QR-код: https://t.me/college_test_bot?start=ABCDEFGH')).toBeInTheDocument();
  });

  it('назва в описі — з відповіді сервера', async () => {
    server.use(http.get(apiPath('/notify/bot'), () => HttpResponse.json(BOT)));
    renderWithProviders(<BindingCodeDialog open onOpenChange={() => undefined} />);
    expect(await screen.findByText('Що привʼязуємо до бота @college_test_bot?')).toBeInTheDocument();
  });

  it('стан бота не завантажився: без назви, а посилання — як дав сервер', async () => {
    server.use(http.get(apiPath('/notify/bot'), () => problem({ status: 503 })));
    await createCode();
    expect(screen.getByRole('link', { name: CODE.deepLink })).toBeInTheDocument();
  });

  it('поки бот невідомий, опис не називає жодного', () => {
    renderWithProviders(<BindingCodeDialog open onOpenChange={() => undefined} />);
    expect(screen.getByText('Що привʼязуємо до бота?')).toBeInTheDocument();
  });
});

describe('BindingCodeDialog: знову відкрите вікно починається з форми', () => {
  /** Як TelegramPage: вікно змонтоване весь час, відкриває його кнопка (чи «n»). */
  function Page() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Відкрити
        </button>
        {/* так вікно закриває батько, а не кнопка в ньому */}
        <button type="button" onClick={() => setOpen(false)}>
          Прибрати
        </button>
        <BindingCodeDialog open={open} onOpenChange={setOpen} />
      </>
    );
  }
  const outside = (name: string) => fireEvent.click(screen.getByRole('button', { name, hidden: true }));
  const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  async function openAdminForm(user: ReturnType<typeof userEvent.setup>) {
    outside('Відкрити');
    await user.click(await screen.findByRole('radio', { name: /Чат диспетчерів/ }));
    await user.click(screen.getByRole('button', { name: 'Створити код' }));
  }

  async function expectCleanForm() {
    outside('Відкрити');
    expect(await screen.findByRole('dialog', { name: 'Новий код привʼязки' })).toBeInTheDocument();
    expect(screen.queryByText(CODE.code)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  }

  it.each([
    ['«Готово»', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Готово' }))],
    ['Esc', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ['сторінка', () => Promise.resolve(outside('Прибрати'))],
  ])('код створено, вікно закрито (%s) — старого коду немає', async (_, close) => {
    const user = userEvent.setup();
    server.use(http.post(apiPath('/notify/bindings/codes'), () => HttpResponse.json(CODE, { status: 201 })));
    renderWithProviders(<Page />);
    await openAdminForm(user);
    await screen.findByText(CODE.code);
    await close(user);
    await closed();
    await expectCleanForm();
  });

  it('відмову сервера «Скасувати» теж забуває', async () => {
    const user = userEvent.setup();
    server.use(http.post(apiPath('/notify/bindings/codes'), () => problem({ status: 503, detail: 'Бот не відповідає' })));
    renderWithProviders(<Page />);
    await openAdminForm(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Бот не відповідає');
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    await closed();
    outside('Відкрити');
    await user.click(await screen.findByRole('radio', { name: /Чат диспетчерів/ }));
    expect(screen.queryByText('Бот не відповідає')).not.toBeInTheDocument();
  });

  /** Код створюється, доки тест не дасть відповідь. */
  function heldCode() {
    let answer = () => {};
    server.use(
      http.post(apiPath('/notify/bindings/codes'), async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return HttpResponse.json(CODE, { status: 201 });
      }),
    );
    return () => answer();
  }

  it('поки код створюється, Esc і хрестик вікна не закривають: код не загубиться', async () => {
    const user = userEvent.setup();
    const answer = heldCode();
    renderWithProviders(<Page />);
    await openAdminForm(user);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.getByRole('dialog', { name: 'Новий код привʼязки' })).toBeInTheDocument();
    answer();
    expect(await screen.findByText(CODE.code)).toBeInTheDocument();
  });

  it('відповідь, що прийшла після закриття, у нове вікно не потрапляє', async () => {
    const user = userEvent.setup();
    const answer = heldCode();
    renderWithProviders(<Page />);
    await openAdminForm(user);
    outside('Прибрати');
    await closed();
    await expectCleanForm();
    answer();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByText(CODE.code)).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Новий код привʼязки' })).toBeInTheDocument();
  });
});

/** Чат, привʼязаний до групи (або диспетчерський, коли групи немає). */
function chat(id: string, title: string, groupId: string | null): ChatBindingDto {
  return {
    id,
    type: groupId ? 'GROUP_CHAT' : 'ADMIN_CHAT',
    chatId: '-•••1234',
    title,
    groupId,
    groupCode: null,
    teacherId: null,
    digestEnabled: false,
    createdAt: '2026-11-19T15:08:42Z',
    telegramAccount: null,
  };
}

describe('BindingCodeDialog: код використали в Telegram', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Наступне перечитування списку чатів, поки вікно показує код. */
  const nextRead = () => act(() => vi.advanceTimersByTimeAsync(4_100));

  it('вікно саме каже, який чат привʼязано, і прибирає використаний код', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const chats = [chat('b1', 'Старий чат диспетчерів', null)];
    server.use(http.get(apiPath('/notify/bindings'), () => HttpResponse.json(chats)));
    await createCode();
    // чат, що вже був, нового коду не означає
    await nextRead();
    expect(screen.getByText('Код готовий')).toBeInTheDocument();

    chats.push(chat('b2', 'Диспетчерська', null));
    await nextRead();

    expect(await screen.findByText('Чат привʼязано')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('У чат «Диспетчерська» надходитимуть нові відсутності');
    expect(screen.queryByText(CODE.code)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Створити ще один' })).toBeInTheDocument();
  });

  it('чат іншої групи — не цей код; той самий чат, перепривʼязаний до обраної групи, — цей', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const [mine, other] = [groupNamed('4КІ2').id, groupNamed('4КІ1').id];
    let chats = [chat('b1', 'Чат курсу', other)];
    server.use(
      http.get(apiPath('/notify/bindings'), () => HttpResponse.json(chats)),
      http.post(apiPath('/notify/bindings/codes'), () => HttpResponse.json({ ...CODE, type: 'GROUP_CHAT', label: '4КІ2' }, { status: 201 })),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProviders(<BindingCodeDialog open onOpenChange={() => undefined} />);
    await user.click(await screen.findByRole('combobox', { name: /Група/ }));
    await user.keyboard('4КІ2');
    await user.click(await screen.findByRole('option', { name: /4КІ2/ }));
    await user.click(screen.getByRole('button', { name: 'Створити код' }));
    await screen.findByText('Код готовий');

    chats = [...chats, chat('b2', 'Чужий чат', groupNamed('3КІ1').id)];
    await nextRead();
    expect(screen.getByText('Код готовий')).toBeInTheDocument();

    chats = [chat('b1', 'Чат курсу', mine)];
    await nextRead();
    expect(await screen.findByText('Чат привʼязано')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Чат «Чат курсу» отримуватиме свої рядки розпорядження');
  });
});
