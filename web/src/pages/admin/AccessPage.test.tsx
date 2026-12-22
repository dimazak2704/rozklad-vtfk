import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost, notify } from '@/components/ui';
import { setMockTelegram } from '@/mocks/features';
import { teacherNamed } from '@/mocks/fixtures';
import { teachers } from '@/mocks/handlers/catalog';
import { isTeacherBound } from '@/mocks/handlers/telegram';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import type { AccessDto, UpdateAccessRequest } from '@/api/access';
import { qk } from '@/api/queryKeys';
import AccessPage from './AccessPage';

vi.setConfig({ testTimeout: 20_000 });

/** Хто дивиться: типово адміністратор (може змінювати), у блоці диспетчера — без права на систему. */
const viewer = vi.hoisted(() => ({ canManageSystem: true }));

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', canManageSystem: viewer.canManageSystem }),
}));

afterEach(() => {
  viewer.canManageSystem = true;
});

function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>;
}

function renderPage(route = '/admin/access', queryClient?: QueryClient) {
  return renderWithProviders(
    <>
      <AccessPage />
      <ConfirmDialogHost />
      <LocationProbe />
    </>,
    { route, queryClient },
  );
}

function account(patch: Partial<AccessDto> & Pick<AccessDto, 'id' | 'displayName'>): AccessDto {
  return {
    username: null,
    email: `${patch.id}@vtc.vn.ua`,
    roles: ['TEACHER'],
    status: 'ACTIVE',
    hasPassword: false,
    google: { linked: true },
    demo: false,
    lastLoginAt: null,
    teacher: null,
    ...patch,
  };
}

/** Таблиця доступів (поруч у DOM є ще список для телефона з тими самими іменами — його ховає CSS). */
async function inTable() {
  return within(await screen.findByRole('table', { name: 'Хто може увійти' }));
}

async function rowOf(name: string): Promise<HTMLElement> {
  const cell = await (await inTable()).findByText(name);
  const row = cell.closest<HTMLElement>('tr') ?? cell.closest<HTMLElement>('li') ?? cell.parentElement;
  if (!row) throw new Error(`немає рядка ${name}`);
  return row;
}

describe('Доступи', () => {
  it('показує людей з ролями, станом і способом входу', async () => {
    renderPage();
    await (await inTable()).findByText('Диспетчер Розкладу');
    const table = screen.getByRole('table', { name: 'Хто може увійти' });
    expect(within(table).getByText('former.dispatcher@vtc.vn.ua')).toBeInTheDocument();
    expect(within(table).getAllByText('Відкликано')).toHaveLength(1);
    expect(within(table).getAllByText('Активний').length).toBeGreaterThan(1);
    expect(within(table).getAllByText('демо').length).toBe(3);
  });

  it('надати доступ викладачеві: потрібен викладач; зайнята адреса — помилка у формі', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.type(within(dialog).getByLabelText(/E-mail/), 'krentsin@rozklad.local');
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    expect(await within(dialog).findByText('Виберіть викладача')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: 'Адміністратор' }));
    await user.type(within(dialog).getByLabelText(/Ім’я/), 'Ще один диспетчер');
    server.use(http.post(apiPath('/admin/access'), () => problem({ status: 409, code: 'EMAIL_TAKEN', detail: 'Ця адреса вже має доступ.' })));
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Ця адреса вже має доступ.');
    await user.type(within(dialog).getByLabelText(/E-mail/), 'x');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('«Надати доступ» з порожніми полями ставить фокус на першу помилку за порядком на екрані', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    // викладач — вище за e-mail: фокус на ньому, а не на другій помилці
    expect(await within(dialog).findByText('Виберіть викладача')).toBeInTheDocument();
    expect(within(dialog).getByText('Вкажіть e-mail')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).toHaveFocus());

    // у диспетчера викладача немає: першою стає адреса
    await user.click(within(dialog).getByRole('radio', { name: 'Диспетчер' }));
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    await waitFor(() => expect(within(dialog).getByLabelText(/E-mail/)).toHaveFocus());
  });

  it('підставлена адреса йде за вибраним викладачем, а написана вручну лишається', async () => {
    const first = teacherNamed('Прокопчук');
    const second = teacherNamed('Андрух');
    teachers.update(first.id, (current) => ({ ...current, email: 'prokopchuk@example.test' }));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    const email = within(dialog).getByLabelText(/E-mail/);
    const pick = async (surname: string) => {
      await user.click(within(dialog).getByRole('combobox', { name: /Викладач/ }));
      await user.click(await screen.findByRole('option', { name: new RegExp(surname) }));
    };
    await pick(first.lastName);
    expect(email).toHaveValue('prokopchuk@example.test');
    await pick(second.lastName);
    expect(email).toHaveValue('');

    await user.type(email, 'own@example.test');
    await pick(first.lastName);
    expect(email).toHaveValue('own@example.test');
  });

  it('пошук викладача нічого не знайшов — це не «викладачів без доступу немає»', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.click(within(dialog).getByRole('combobox', { name: /Викладач/ }));
    await user.keyboard('ххххххх');
    expect(await screen.findByText('Нічого не знайдено. Можливо, викладач уже має доступ.')).toBeInTheDocument();
  });

  it('після надання доступу — лише вікно «Доступ надано», без сповіщення з тим самим текстом', async () => {
    const success = vi.spyOn(notify, 'success');
    try {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('table', { name: 'Хто може увійти' });
      await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
      const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
      await user.click(within(dialog).getByRole('radio', { name: 'Диспетчер' }));
      await user.type(within(dialog).getByLabelText(/E-mail/), 'oleksandra.velykodovha-prizvyshchenko.testova@vtc.vn.ua');
      await user.type(within(dialog).getByLabelText(/Ім’я/), 'Олександра Великодовга');
      await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
      const granted = await screen.findByRole('dialog', { name: 'Доступ надано' });
      await within(granted).findByRole('textbox', { name: 'Посилання для пароля' });
      expect(success).not.toHaveBeenCalled();
      // довга адреса переноситься посеред слова, а не виходить за край шторки на телефоні
      expect(within(granted).getByText('oleksandra.velykodovha-prizvyshchenko.testova@vtc.vn.ua', { selector: 'span' })).toHaveClass('wrap-anywhere');
    } finally {
      success.mockRestore();
    }
  });

  it('з клавіатури: у формах фокус на першому керуванні, а зайвий Enter не закриває вікно з одноразовим посиланням', async () => {
    let ready: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (ready = resolve));
    server.use(
      http.post(apiPath('/admin/access/:id/password-link'), async () => {
        await gate;
        return HttpResponse.json({ url: 'https://rozklad.test/password/abc', expiresAt: '2026-12-08T10:00:00Z' }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Викладач' })).toHaveFocus());
    await user.click(within(dialog).getByRole('radio', { name: 'Диспетчер' }));
    await user.type(within(dialog).getByLabelText(/Ім’я/), 'Олена Тестова');
    await user.type(within(dialog).getByLabelText(/E-mail/), 'olena.testova@vtc.vn.ua');
    within(dialog).getByRole('button', { name: 'Надати доступ' }).focus();
    await user.keyboard('{Enter}');

    // посилання ще вантажиться: Enter не має на чому спрацювати
    const granted = await screen.findByRole('dialog', { name: 'Доступ надано' });
    await waitFor(() => expect(granted).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(granted).toBeInTheDocument();
    // готове — фокус на ньому, і Enter теж нічого не закриває
    await act(async () => {
      ready();
      await gate;
    });
    const url = await within(granted).findByRole('textbox', { name: 'Посилання для пароля' });
    await waitFor(() => expect(url).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: 'Доступ надано' })).toBeInTheDocument();
  });

  it('«Змінити доступ»: фокус на першій ролі, а не на хрестику', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    await user.click(within(row).getByRole('button', { name: 'М. В. Непийвода' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    await waitFor(() => expect(within(dialog).getByRole('checkbox', { name: 'Адміністратор' })).toHaveFocus());
  });

  it('надати доступ адміністраторові за e-mail', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.click(within(dialog).getByRole('radio', { name: 'Адміністратор' }));
    await user.type(within(dialog).getByLabelText(/E-mail/), 'deputy@vtc.vn.ua');
    await user.type(within(dialog).getByLabelText(/Ім’я/), 'Заступник директора');
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Надати доступ' })).not.toBeInTheDocument());

    // одразу після надання — посилання для пароля, щоб не шукати його в меню рядка
    const granted = await screen.findByRole('dialog', { name: 'Доступ надано' });
    const url = await within(granted).findByRole<HTMLInputElement>('textbox', { name: 'Посилання для пароля' });
    await waitFor(() => expect(url.value).toMatch(/\/password\/demo-password-\d+$/));
    expect(granted).toHaveTextContent('deputy@vtc.vn.ua');
    expect(granted).toHaveTextContent(/спрацює один раз/);
    // акаунт щойно створено, тож «попереднього» посилання в нього не було
    expect(granted).not.toHaveTextContent('Попереднє посилання');
    expect(within(granted).getByRole('button', { name: 'Копіювати' })).toBeInTheDocument();
    // лист надсилає сам адміністратор зі своєї пошти: посилання веде в mailto з адресою й посиланням
    const letter = within(granted).getByRole('link', { name: 'Написати листа' });
    const href = letter.getAttribute('href') ?? '';
    expect(href.startsWith('mailto:deputy@vtc.vn.ua?')).toBe(true);
    expect(decodeURIComponent(href)).toContain(url.value);
    expect(granted).toHaveTextContent('сайт сам листа не шле');
    await user.click(within(granted).getByRole('button', { name: 'Готово' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Доступ надано' })).not.toBeInTheDocument());
    expect(await (await inTable()).findByText('Заступник директора')).toBeInTheDocument();
  });

  it('без e-mail кнопки «Написати листа» немає', async () => {
    server.use(
      http.get(apiPath('/admin/access'), () =>
        HttpResponse.json([account({ id: 'no-mail', displayName: 'Без Пошти', email: null, username: 'nomail' })]),
      ),
      http.post(apiPath('/admin/access/:id/password-link'), () =>
        HttpResponse.json({ url: 'https://rozklad.test/password/abc', expiresAt: '2026-12-08T10:00:00Z' }, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('Без Пошти');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Створити посилання для пароля' }));
    const dialog = await screen.findByRole('dialog', { name: 'Посилання для пароля' });
    // запитання з двома кнопками: фокус — на безпечній, а не на хрестику
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Скасувати' })).toHaveFocus());
    await user.click(within(dialog).getByRole('button', { name: 'Створити посилання' }));
    await within(dialog).findByRole('textbox', { name: 'Посилання для пароля' });
    expect(within(dialog).queryByRole('link', { name: 'Написати листа' })).not.toBeInTheDocument();
    // нове посилання з меню скасовує попереднє — про це варто сказати
    expect(dialog).toHaveTextContent('Попереднє посилання вже не працює.');
  });

  it('відкликати доступ — після підтвердження з поясненням; повернути — з меню рядка', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Відкликати доступ' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog).toHaveTextContent('коли працівник іде з коледжу');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Відкликати доступ' }));
    await waitFor(async () => expect(within((await rowOf('М. В. Непийвода'))).getByText('Відкликано')).toBeInTheDocument());

    await user.click(within((await rowOf('М. В. Непийвода'))).getByRole('button', { name: /Дії/ }));
    expect(screen.queryByRole('menuitem', { name: 'Створити посилання для пароля' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: 'Повернути доступ' }));
    await waitFor(async () => expect(within((await rowOf('М. В. Непийвода'))).getByText('Активний')).toBeInTheDocument());
  });

  it('відкликаний доступ відвʼязує й Telegram викладача: діалог каже про це, коли бот увімкнено', async () => {
    setMockTelegram(true);
    const teacherId = teacherNamed('Непийвода').id;
    expect(isTeacherBound(teacherId)).toBe(true);
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Відкликати доступ' }));
    const dialog = await screen.findByRole('alertdialog');
    await waitFor(() => expect(dialog).toHaveTextContent('Telegram викладача відвʼяжеться.'));
    await user.click(within(dialog).getByRole('button', { name: 'Відкликати доступ' }));
    await waitFor(async () => expect(within((await rowOf('М. В. Непийвода'))).getByText('Відкликано')).toBeInTheDocument());
    expect(isTeacherBound(teacherId)).toBe(false);
  });

  it('з вимкненим ботом діалог відкликання не згадує Telegram', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Відкликати доступ' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('коли працівник іде з коледжу');
    expect(dialog).not.toHaveTextContent('Telegram');
    // вікно підтвердження живе в спільному сховищі: незакрите воно накрило б сторінку наступного тесту
    await user.click(within(dialog).getByRole('button', { name: 'Не зараз' }));
  });

  it('відвʼязати Google — попереджає, що відкриті сеанси людини завершаться', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('prokopchuk@vtc.vn.ua');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Google/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Усі відкриті сеанси цієї людини завершаться');
    await user.click(within(dialog).getByRole('button', { name: 'Не зараз' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('відмова сервера (LAST_ADMIN) не змінює стан рядка', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/admin/access/:id/revoke'), () =>
        problem({ status: 409, code: 'LAST_ADMIN', detail: 'Має залишитися хоча б один адміністратор, який може увійти.' }),
      ),
    );
    renderPage();
    const row = await rowOf('prokopchuk@vtc.vn.ua');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Відкликати доступ' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Відкликати доступ' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(within((await rowOf('prokopchuk@vtc.vn.ua'))).getByText('Активний')).toBeInTheDocument();
  });

  it('свого доступу відкликати не можна: пункту немає', async () => {
    const user = userEvent.setup();
    renderPage();
    // у моках /api/me — демо-викладач krentsin
    const row = await rowOf('М. Д. Кренцін');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    expect(await screen.findByRole('menuitem', { name: 'Змінити доступ' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Відкликати доступ' })).not.toBeInTheDocument();
  });

  it.each([
    ['доступ відкликано', { status: 'REVOKED', roles: ['ADMIN'] }],
    ['роль адміністратора забрали', { status: 'ACTIVE', roles: ['DISPATCHER'] }],
  ] as const)('%s у мене самого: токен ще діє, але сторінка — лише перегляд, без «Повернути доступ»', async (_, own) => {
    server.use(
      http.get(apiPath('/me'), () => HttpResponse.json({ userId: 'own', username: 'own', roles: ['ADMIN'], teacher: null })),
      http.get(apiPath('/admin/access'), ({ request }) => {
        const q = new URL(request.url).searchParams.get('q') ?? '';
        const accounts = [
          account({ id: 'own', displayName: 'Я Сам', status: own.status, roles: [...own.roles] }),
          account({ id: 'other', displayName: 'Інша Людина', roles: ['ADMIN'], status: 'REVOKED' }),
        ];
        return HttpResponse.json(accounts.filter((a) => a.displayName.includes(q)));
      }),
    );
    renderPage();
    await rowOf('Я Сам');
    expect(await screen.findByRole('note')).toHaveTextContent('Лише перегляд');
    expect(screen.queryByRole('button', { name: /Дії/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Надати доступ' })).not.toBeInTheDocument();

    // пошук ховає мій рядок, але прав від цього не додає
    await userEvent.type(screen.getByRole('textbox', { name: /Пошук/ }), 'Інша');
    await waitFor(() => expect(screen.queryByText('Я Сам')).not.toBeInTheDocument());
    await rowOf('Інша Людина');
    expect(screen.getByRole('note')).toHaveTextContent('Лише перегляд');
    expect(screen.queryByRole('button', { name: /Дії/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Надати доступ' })).not.toBeInTheDocument();
  });

  describe('«Змінити доступ» надсилає лише змінене', () => {
    async function openEdit(user: ReturnType<typeof userEvent.setup>, sent: UpdateAccessRequest[]) {
      const both = account({
        id: 'both',
        displayName: 'Іван Коваль',
        roles: ['ADMIN', 'TEACHER'],
        teacher: { id: 't-k', shortName: 'Коваль І.П.', displayName: 'Коваль' },
        google: { linked: false },
      });
      server.use(
        http.get(apiPath('/admin/access'), () => HttpResponse.json([both])),
        http.patch(apiPath('/admin/access/:id'), async ({ request }) => {
          sent.push((await request.json()) as UpdateAccessRequest);
          return HttpResponse.json(both);
        }),
      );
      renderPage();
      await user.click(within(await rowOf('Іван Коваль')).getByRole('button', { name: /Дії/ }));
      await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
      return within(await screen.findByRole('dialog', { name: 'Змінити доступ' }));
    }

    it('лише імʼя: ролей і викладача в запиті немає, тож застаріла форма не поверне забраної ролі', async () => {
      const user = userEvent.setup();
      const sent: UpdateAccessRequest[] = [];
      const dialog = await openEdit(user, sent);
      const name = dialog.getByLabelText(/Ім’я/);
      await user.clear(name);
      await user.type(name, 'Іван Петрович Коваль');
      // роль зняли й повернули — вона не змінилася
      await user.click(dialog.getByRole('checkbox', { name: 'Адміністратор' }));
      await user.click(dialog.getByRole('checkbox', { name: 'Адміністратор' }));
      await user.click(dialog.getByRole('button', { name: 'Зберегти' }));
      await waitFor(() => expect(sent).toEqual([{ displayName: 'Іван Петрович Коваль' }]));
    });

    it('змінена роль іде повним набором разом з викладачем, а імʼя — ні', async () => {
      const user = userEvent.setup();
      const sent: UpdateAccessRequest[] = [];
      const dialog = await openEdit(user, sent);
      await user.click(dialog.getByRole('checkbox', { name: 'Адміністратор' }));
      await user.click(dialog.getByRole('button', { name: 'Зберегти' }));
      await waitFor(() => expect(sent).toEqual([{ roles: ['TEACHER'], teacherId: 't-k' }]));
    });
  });

  it('посилання з меню створюється лише кнопкою: спершу попередження, що надіслане раніше перестане діяти', async () => {
    const user = userEvent.setup();
    const created = vi.fn();
    server.use(
      http.post(apiPath('/admin/access/:id/password-link'), () => {
        created();
        return HttpResponse.json({ url: 'https://rozklad.test/password/abc', expiresAt: '2026-12-08T10:00:00Z' }, { status: 201 });
      }),
    );
    renderPage();
    const open = async () => {
      await user.click(within(await rowOf('М. Д. Кренцін')).getByRole('button', { name: /Дії/ }));
      await user.click(await screen.findByRole('menuitem', { name: /осилання для пароля$/ }));
      return screen.findByRole('dialog', { name: 'Посилання для пароля' });
    };
    let dialog = await open();
    expect(dialog).toHaveTextContent('Якщо ви вже надсилали посилання раніше, воно перестане діяти.');
    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(created).not.toHaveBeenCalled();

    dialog = await open();
    await user.click(within(dialog).getByRole('button', { name: 'Створити посилання' }));
    // кнопка зникла — фокус на готовому посиланні
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: 'Посилання для пароля' })).toHaveFocus());
    expect(created).toHaveBeenCalledOnce();
  });

  it('роль: під вибраною — чим вона відрізняється, і в новому доступі, і в зміні', async () => {
    const user = userEvent.setup();
    renderPage();
    await rowOf('М. Д. Кренцін');
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const grant = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.click(within(grant).getByRole('radio', { name: 'Диспетчер' }));
    expect(grant).toHaveTextContent('Веде заміни й розклад, системні налаштування лише переглядає.');
    await user.click(within(grant).getByRole('radio', { name: 'Адміністратор' }));
    expect(grant).toHaveTextContent('Усе, що диспетчер, а також налаштування й доступи.');
    expect(grant).not.toHaveTextContent('лише переглядає');
  });

  it('посилання для пароля показується один раз з терміном дії', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. Д. Кренцін');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Створити посилання для пароля' }));
    const dialog = await screen.findByRole('dialog', { name: 'Посилання для пароля' });
    await user.click(within(dialog).getByRole('button', { name: 'Створити посилання' }));
    const url = await within(dialog).findByRole<HTMLInputElement>('textbox', { name: 'Посилання для пароля' });
    await waitFor(() => expect(url.value).toMatch(/\/password\/demo-password-\d+$/));
    expect(dialog).toHaveTextContent('для логіна krentsin');
    expect(dialog).toHaveTextContent(/Діє до/);
    // «Копіювати» — поруч із полем, а не поверх нього: довге посилання обрізається й не ховає кнопку
    const copy = within(dialog).getByRole('button', { name: 'Копіювати' });
    expect(url.contains(copy)).toBe(false);
    expect(url.parentElement?.contains(copy)).toBe(true);
    expect(url.className).toMatch(/text-ellipsis/);
    expect(url.className).toMatch(/min-w-0/);
    expect(copy.className).toMatch(/shrink-0/);
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(url.value);
    expect(await within(dialog).findByRole('button', { name: 'Скопійовано' })).toBeInTheDocument();

    // браузер не дав буфера обміну: посилання показують лише раз, тож мовчати не можна
    writeText.mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'));
    const failed = vi.spyOn(notify, 'error');
    await user.click(within(dialog).getByRole('button', { name: 'Скопійовано' }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith('Не вдалося скопіювати. Посилання виділено — скопіюйте його вручну.'));
    expect(url).toHaveFocus();
    expect([url.selectionStart, url.selectionEnd]).toEqual([0, url.value.length]);
  });

  it('змінити e-mail: нова адреса зберігається, зайнята — помилка біля поля, стерти не можна', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await rowOf('М. В. Непийвода')).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    const email = within(dialog).getByLabelText(/E-mail/);
    expect(email).toHaveValue('nepyivoda@rozklad.local');
    expect(email).toHaveAccessibleDescription(/Сюди приходять листи про заміни/);

    await user.clear(email);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByText('Адресу можна змінити, але не стерти')).toBeInTheDocument();

    await user.type(email, 'admin@rozklad.local');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByText('Ця адреса вже має доступ.')).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');

    await user.clear(email);
    await user.type(email, 'nepyivoda@vtc.vn.ua');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Змінити доступ' })).not.toBeInTheDocument());
    // у списку видно логін, тож адресу перевіряємо, відкривши доступ знову
    await user.click(within(await rowOf('М. В. Непийвода')).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
    const reopened = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    await waitFor(() => expect(within(reopened).getByLabelText(/E-mail/)).toHaveValue('nepyivoda@vtc.vn.ua'));
  });

  it('після зміни e-mail картка заміни наново питає, чи дійде лист до викладача', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reach = qk.notify.email.reach('t-1', 'NOTIFY');
    queryClient.setQueryData(reach, [{ teacherId: 't-1', reached: false, obstacle: 'NO_ADDRESS' }]);
    renderPage('/admin/access', queryClient);
    await user.click(within(await rowOf('М. В. Непийвода')).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    const email = within(dialog).getByLabelText(/E-mail/);
    await user.clear(email);
    await user.type(email, 'm.nepyivoda@vtc.vn.ua');
    expect(queryClient.getQueryState(reach)?.isInvalidated).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(queryClient.getQueryState(reach)?.isInvalidated).toBe(true));
  });

  it('адресу, яку підтвердив Google, тут не змінити: поле лише для читання з поясненням', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await rowOf('prokopchuk@vtc.vn.ua')).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    const email = within(dialog).getByLabelText(/E-mail/);
    expect(email).toHaveAttribute('readonly');
    expect(email).toHaveAccessibleDescription(/спершу відвʼяжіть Google/);
  });

  it('«Вхід» без пароля й Google: «ще не входили», «Google ще не привʼязано» або прочерк для відкликаних', async () => {
    const person = (id: string, displayName: string, status: string, lastLoginAt: string | null) => ({
      id,
      username: null,
      email: `${id}@vtc.vn.ua`,
      displayName,
      roles: ['ADMIN'],
      status,
      hasPassword: false,
      google: { linked: false },
      demo: false,
      lastLoginAt,
      teacher: null,
    });
    server.use(
      http.get(apiPath('/admin/access'), () =>
        Response.json([
          person('unbound', 'Відвʼязаний диспетчер', 'ACTIVE', '2026-11-12T09:28:00Z'),
          person('was', 'Колишній диспетчер', 'REVOKED', '2026-11-12T09:28:00Z'),
          person('never', 'Новий диспетчер', 'ACTIVE', null),
        ]),
      ),
    );
    renderPage();
    const table = await screen.findByRole('table', { name: 'Хто може увійти' });
    await within(table).findByText('Відвʼязаний диспетчер');
    const signInCell = (name: string) => {
      const row = within(table).getByText(name).closest('tr') as HTMLElement;
      const column = within(table)
        .getAllByRole('columnheader')
        .findIndex((header) => header.textContent === 'Вхід');
      return row.querySelectorAll('th, td')[column];
    };
    // активний акаунт з e-mail: наступний вхід через Google привʼяже акаунт, тож «способу входу немає» було б неправдою
    expect(signInCell('Відвʼязаний диспетчер')).toHaveTextContent(/^Google ще не привʼязано$/);
    // відкликаний: чому входу немає, пояснює «Стан»
    expect(signInCell('Колишній диспетчер')).toHaveTextContent(/^—$/);
    expect(signInCell('Новий диспетчер')).toHaveTextContent(/^ще не входили$/);
  });

  it('введене у формі не зникає мовчки: Esc і «Скасувати» питають, порожня форма закривається одразу', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    const grant = screen.getByRole('button', { name: 'Надати доступ' });
    await user.click(grant);
    await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Надати доступ' })).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await user.click(grant);
    let dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    await user.type(within(dialog).getByLabelText(/E-mail/), 'new.person@vtc.vn.ua');
    await user.keyboard('{Escape}');
    const ask = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    await user.click(within(ask).getByRole('button', { name: 'Повернутися до форми' }));
    dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    expect(within(dialog).getByLabelText(/E-mail/)).toHaveValue('new.person@vtc.vn.ua');

    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Надати доступ' })).not.toBeInTheDocument());
  });

  it('фільтр без результатів пропонує показати всіх', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.type(screen.getByRole('textbox', { name: /Пошук/ }), 'немає-такої-людини');
    expect(await screen.findByText('За цим фільтром нікого немає.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Показати всіх' }));
    expect(await (await inTable()).findByText('Диспетчер Розкладу')).toBeInTheDocument();
  });

  it('активні — нагорі, відкликані — внизу; під фільтрами — скільки всього й скільки активних', async () => {
    renderPage();
    const table = await screen.findByRole('table', { name: 'Хто може увійти' });
    await within(table).findByText('Колишній диспетчер');
    const names = within(table)
      .getAllByRole('rowheader')
      .map((cell) => cell.querySelector('.font-\\[650\\]')?.textContent);
    // за абеткою «Колишній диспетчер» стояв би перед «М. Д. Кренцін»
    expect(names.at(-1)).toBe('Колишній диспетчер');
    expect(names.indexOf('М. Д. Кренцін')).toBeLessThan(names.indexOf('Колишній диспетчер'));
    expect(screen.getByText(/^\d+\sоблікових записів · \d+\sактивн/)).toBeInTheDocument();
  });

  it('роль «Викладач» без запису викладача — попередження в колонці «Викладач» і в рядку на телефоні', async () => {
    server.use(
      http.get(apiPath('/admin/access'), () =>
        HttpResponse.json([
          account({ id: 'yelisieieva', displayName: 'І. О. Єлісєєва' }),
          account({ id: 'old', displayName: 'Стара викладачка', status: 'REVOKED' }),
          account({ id: 'krentsin', displayName: 'М. Д. Кренцін', teacher: { id: 't-k', shortName: 'Кренцін М.Д.', displayName: 'Кренцін' } }),
        ]),
      ),
    );
    renderPage();
    const table = await screen.findByRole('table', { name: 'Хто може увійти' });
    const row = (await within(table).findByText('І. О. Єлісєєва')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Не повʼязано з викладачем')).toBeInTheDocument();
    // відкликаному попередження ні до чого
    const revoked = within(table).getByText('Стара викладачка').closest('tr') as HTMLElement;
    expect(revoked).not.toHaveTextContent('Не повʼязано');

    const list = screen.getByRole('list', { name: 'Хто може увійти' });
    const item = within(list).getByText('І. О. Єлісєєва').closest('li') as HTMLElement;
    // логін і роль — окремими рядками: адреса не рветься посеред домену
    expect(item).toHaveTextContent('yelisieieva@vtc.vn.uaВикладач');
    expect(within(item).getByText('Без викладача')).toBeInTheDocument();
    expect(item).not.toHaveTextContent(/Стан:/);
  });

  it('пошук і фільтри — в адресі: відкриваються з неї й пишуться в неї', async () => {
    const user = userEvent.setup();
    renderPage('/admin/access?status=REVOKED&role=ADMIN');
    const table = await screen.findByRole('table', { name: 'Хто може увійти' });
    expect(await within(table).findByText('Колишній диспетчер')).toBeInTheDocument();
    await waitFor(() => expect(within(table).queryByText('Диспетчер Розкладу')).not.toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'Стан' })).toHaveTextContent('Відкликані');
    expect(screen.getByRole('combobox', { name: 'Роль' })).toHaveTextContent('Адміністратори');

    await user.click(screen.getByRole('combobox', { name: 'Стан' }));
    await user.click(await screen.findByRole('option', { name: 'Усі стани' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\?role=ADMIN$/));
    await user.type(screen.getByRole('textbox', { name: /Пошук/ }), 'розкладу');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('q=%D1%80%D0%BE%D0%B7%D0%BA%D0%BB%D0%B0%D0%B4%D1%83'));
  });
});

describe('Доступи: диспетчер', () => {
  it('для адміністратора роль «Диспетчер» видно в списку й у фільтрі ролей', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('О. В. Ярош');
    expect(row).toHaveTextContent('Диспетчер');
    await user.click(screen.getByRole('combobox', { name: 'Роль' }));
    await user.click(await screen.findByRole('option', { name: 'Диспетчери' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/role=DISPATCHER/));
    const table = await inTable();
    await waitFor(() => expect(table.queryByText('Диспетчер Розкладу')).not.toBeInTheDocument());
    expect(table.getByText('О. В. Ярош')).toBeInTheDocument();
  });

  it('адміністратор надає доступ диспетчерові: потрібне імʼя, викладача не питає, на сервер іде [DISPATCHER]', async () => {
    const bodies: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/admin/access')) {
        void request.clone().json().then((body: unknown) => bodies.push(body));
      }
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('table', { name: 'Хто може увійти' });
    await user.click(screen.getByRole('button', { name: 'Надати доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Надати доступ' });
    // порядок вибору: Викладач, Диспетчер, Адміністратор — від найвужчих прав до найширших
    const [teacher, dispatcher, admin] = ['Викладач', 'Диспетчер', 'Адміністратор'].map((name) => within(dialog).getByRole('radio', { name }));
    expect(within(dialog).getAllByRole('radio')).toEqual([teacher, dispatcher, admin]);
    await user.click(within(dialog).getByRole('radio', { name: 'Диспетчер' }));
    expect(within(dialog).queryByRole('combobox', { name: /Викладач/ })).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/E-mail/), 'office@vtc.vn.ua');
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    expect(await within(dialog).findByText('Вкажіть ім’я')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Ім’я/), 'Нова Диспетчерка');
    await user.click(within(dialog).getByRole('button', { name: 'Надати доступ' }));
    const granted = await screen.findByRole('dialog', { name: 'Доступ надано' });
    await user.click(within(granted).getByRole('button', { name: 'Готово' }));
    expect(await rowOf('Нова Диспетчерка')).toHaveTextContent('Диспетчер');
    server.events.removeAllListeners();
    expect(bodies).toEqual([{ email: 'office@vtc.vn.ua', roles: ['DISPATCHER'], displayName: 'Нова Диспетчерка' }]);
  });

  it('адміністратор робить викладача ще й диспетчером: TEACHER + DISPATCHER з тим самим викладачем', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(within(await rowOf('М. В. Непийвода')).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити доступ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити доступ' });
    expect(within(dialog).getByRole('checkbox', { name: 'Викладач' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Диспетчер' })).not.toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Адміністратор' })).not.toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Диспетчер' }));
    // викладач лишається: вибір викладача — доки є роль «Викладач»
    expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Змінити доступ' })).not.toBeInTheDocument());
    const row = await rowOf('М. В. Непийвода');
    await waitFor(() => expect(row).toHaveTextContent('Диспетчер, викладач'));
  });

  it('диспетчер бачить список лише для перегляду: примітка, без «Надати доступ» і без дій у рядках', async () => {
    viewer.canManageSystem = false;
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    expect(screen.getByRole('note')).toHaveTextContent('Лише перегляд: змінювати може адміністратор.');
    expect(screen.queryByRole('button', { name: 'Надати доступ' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Дії/ })).not.toBeInTheDocument();
    // імʼя — звичайний текст, не кнопка «змінити доступ»; клік по рядку теж нічого не відкриває
    expect(within(row).queryByRole('button', { name: 'М. В. Непийвода' })).not.toBeInTheDocument();
    await user.click(within(row).getByText('М. В. Непийвода'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // фільтри й пошук — це перегляд, вони лишаються
    expect(screen.getByRole('combobox', { name: 'Роль' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: /Пошук/ })).toBeEnabled();
  });

  it('адміністратор відкриває доступ з клавіатури: імʼя — кнопка, Esc повертає фокус на неї', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. В. Непийвода');
    within(row).getByRole('button', { name: 'М. В. Непийвода' }).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Змінити доступ' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(within(row).getByRole('button', { name: 'М. В. Непийвода' })).toHaveFocus());
  });

  it('адміністратор примітки «Лише перегляд» не бачить', async () => {
    renderPage();
    await rowOf('М. В. Непийвода');
    expect(screen.queryByText('Лише перегляд: змінювати може адміністратор.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Надати доступ' })).toBeInTheDocument();
  });
});
