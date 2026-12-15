import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import type { AccessDto } from '@/api/access';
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

function renderPage(route = '/admin/access') {
  return renderWithProviders(
    <>
      <AccessPage />
      <ConfirmDialogHost />
      <LocationProbe />
    </>,
    { route },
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
    await user.click(await screen.findByRole('menuitem', { name: 'Посилання для пароля' }));
    const dialog = await screen.findByRole('dialog', { name: 'Посилання для пароля' });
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
    expect(screen.queryByRole('menuitem', { name: 'Посилання для пароля' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: 'Повернути доступ' }));
    await waitFor(async () => expect(within((await rowOf('М. В. Непийвода'))).getByText('Активний')).toBeInTheDocument());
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

  it('посилання для пароля показується один раз з терміном дії', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = await rowOf('М. Д. Кренцін');
    await user.click(within(row).getByRole('button', { name: /Дії/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Посилання для пароля' }));
    const dialog = await screen.findByRole('dialog', { name: 'Посилання для пароля' });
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
    expect(item).toHaveTextContent('yelisieieva@vtc.vn.ua · Викладач');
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
    // клік по рядку теж нічого не відкриває
    await user.click(within(row).getByText('М. В. Непийвода'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // фільтри й пошук — це перегляд, вони лишаються
    expect(screen.getByRole('combobox', { name: 'Роль' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: /Пошук/ })).toBeEnabled();
  });

  it('адміністратор примітки «Лише перегляд» не бачить', async () => {
    renderPage();
    await rowOf('М. В. Непийвода');
    expect(screen.queryByText('Лише перегляд: змінювати може адміністратор.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Надати доступ' })).toBeInTheDocument();
  });
});
