import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/Toaster';
import { groupNamed } from '@/mocks/fixtures';
import { mockOwnClassroomGradebooks, setMockClassroomFailure, setMockClassroomSend } from '@/mocks/handlers/classroom';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import type * as Files from '@/lib/files';
import { renderWithProviders } from '@/test/render';
import ClassroomsPage from './ClassroomsPage';

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/files', async (original) => ({
  ...(await original<typeof Files>()),
  downloadFile,
}));

beforeEach(() => {
  downloadFile.mockReset();
  downloadFile.mockResolvedValue('downloaded');
});

function renderPage(route = '/me/classroom') {
  return renderWithProviders(
    <>
      <ClassroomsPage />
      <Toaster />
    </>,
    { route },
  );
}

const summary = () => screen.findByTestId('classroom-summary');
const table = async () => screen.findByRole('table', { name: /^Класи/ });

describe('сторінка «Google Classroom»', () => {
  it('мої журнали: речення, демо-позначка, таблиця з кодом і станом', async () => {
    renderPage();
    expect(await summary()).toHaveTextContent('Класи є в 1 з 3 журналів.');
    expect(screen.getByText(/^Демо-Classroom: класи справжнього Google не створюються/)).toBeInTheDocument();
    const rows = within(await table()).getAllByTestId('classroom-row');
    expect(rows).toHaveLength(3);
    const linked = rows.find((row) => within(row).queryByTestId('class-code'));
    expect(linked).toBeDefined();
    expect(within(linked!).getByText('Активний')).toBeInTheDocument();
    expect(within(linked!).getByRole('link', { name: /нова вкладка/ })).toHaveAttribute('target', '_blank');
    expect(rows.filter((row) => within(row).queryByText('Класу ще немає'))).toHaveLength(2);
    // надсилання через бота сховане, поки відправника немає
    expect(screen.queryByRole('button', { name: 'Надіслати групі через бота' })).not.toBeInTheDocument();
  });

  it('«Створити відсутні»: назви наперед, хід рядок за рядком, далі кнопки немає', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Створити відсутні' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Створити класи в Google Classroom',
    });
    const names = within(dialog).getAllByTestId('create-run-row');
    expect(names).toHaveLength(2);
    expect(names[0]).toHaveTextContent(/^Сучасні технології проєктування · 4КІ\d · 2026\/27$/);

    await user.click(within(dialog).getByRole('button', { name: /^Створити 2\sкласи$/ }));
    expect(await within(dialog).findByText('Створено 2 класи.')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Створено')).toHaveLength(2);
    expect(within(dialog).getAllByTestId('class-code')).toHaveLength(2);

    await user.click(within(dialog).getByRole('button', { name: 'Готово' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(async () => expect(await summary()).toHaveTextContent('Усі журнали мають класи.'));
    expect(screen.queryByRole('button', { name: 'Створити відсутні' })).not.toBeInTheDocument();
  });

  it('другий клік подвійного натискання влучає в ту саму кнопку, а не в «Зупинити», і нічого не дублює', async () => {
    const user = userEvent.setup();
    const creates: string[] = [];
    const listen = ({ request }: { request: Request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/me/classroom/create')) creates.push(request.url);
    };
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(apiPath('/me/classroom/create'), async () => {
        await gate;
      }),
    );
    server.events.on('request:start', listen);
    try {
      renderPage();
      await user.click(await screen.findByRole('button', { name: 'Створити відсутні' }));
      const dialog = await screen.findByRole('dialog');
      const start = within(dialog).getByRole('button', { name: /^Створити 2\sкласи$/ });
      await user.click(start);
      // браузер шле другий клік у ту саму точку: там має стояти та сама кнопка, що вже чекає
      const footerButtons = within(dialog).getAllByRole('button');
      expect(footerButtons.at(-1)).toBe(start);
      await user.click(start);
      release();
      expect(await within(dialog).findByText('Створено 2 класи.')).toBeInTheDocument();
      expect(creates).toHaveLength(2);
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    } finally {
      server.events.removeListener('request:start', listen);
    }
  });

  it('«Зупинити» лишає решту нествореною, а не помилкою', async () => {
    const user = userEvent.setup();
    // перший клас «створюється», доки вчитель не натисне «Зупинити»; далі запит іде до звичайного мока
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(apiPath('/me/classroom/create'), async () => {
        await gate;
      }),
    );
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Створити відсутні' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Створити 2\sкласи$/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Зупинити' }));
    release();
    expect(await within(dialog).findByText('Створено 1 клас, 1 не створено.')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Ви зупинили створення');
    expect(within(dialog).queryByText('Не вдалося')).not.toBeInTheDocument();
  });

  it('квота Google зупиняє решту з поясненням, помилка рядка — лише свій рядок', async () => {
    const user = userEvent.setup();
    const [first, second] = mockOwnClassroomGradebooks().filter((g) => !g.linked);
    setMockClassroomFailure(first!.id, 'row');
    setMockClassroomFailure(second!.id, 'rate-limit');
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Створити відсутні' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Створити 2\sкласи$/ }));

    expect(await within(dialog).findByText('2 не вдалося.')).toBeInTheDocument();
    expect(within(dialog).getByText(/немає пошти коледжу в Google Workspace/)).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Google тимчасово обмежив кількість запитів');
    expect(within(dialog).getByRole('button', { name: 'Готово' })).toBeInTheDocument();
  });

  it('код копіюється одним дотиком', async () => {
    const user = userEvent.setup();
    renderPage();
    const code = within(await table()).getByTestId('class-code');
    await user.click(code);
    expect(await within(await table()).findByText('Скопійовано')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toMatch(/^[a-z0-9]{7}$/);
  });

  it('відвʼязати: підтвердження з назвою класу, клас лишається в Google', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = within(await table())
      .getAllByTestId('classroom-row')
      .find((r) => within(r).queryByTestId('class-code'))!;
    await user.click(within(row).getByRole('button', { name: /^Дії:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Відвʼязати клас' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Відвʼязати клас від журналу?',
    });
    expect(confirm).toHaveTextContent('Клас лишиться в Google Classroom');
    await user.click(within(confirm).getByRole('button', { name: 'Відвʼязати' }));
    await waitFor(async () => expect(await summary()).toHaveTextContent('Жоден журнал ще не має класу.'));
  });

  it('привʼязати наявний: архівний клас вибрати не можна, активний — привʼязується', async () => {
    const user = userEvent.setup();
    renderPage();
    const row = within(await table())
      .getAllByTestId('classroom-row')
      .find((r) => within(r).queryByText('Класу ще немає'))!;
    await user.click(within(row).getByRole('button', { name: /^Дії:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Привʼязати наявний клас' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Привʼязати наявний клас',
    });
    expect(
      await within(dialog).findByRole('radio', {
        name: /Проєктування ІС · 4КІ1 · 2025\/26/,
      }),
    ).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Привʼязати' })).toBeDisabled();
    await user.click(within(dialog).getByRole('radio', { name: /Методичне обʼєднання/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Привʼязати' }));
    await waitFor(async () => expect(await summary()).toHaveTextContent('Класи є в 2 з 3 журналів.'));
    expect(await screen.findByText('Клас привʼязано')).toBeInTheDocument();
  });

  it('куратор: журнали групи лише для перегляду, експорт XLSX через файли з токеном', async () => {
    const user = userEvent.setup();
    const group = groupNamed('4КІ1');
    renderPage(`/me/classroom?group=${group.id}`);
    expect(await screen.findByRole('radio', { name: 'Група 4КІ1' })).toBeChecked();
    const rows = within(await screen.findByRole('table', { name: 'Класи журналів групи 4КІ1' })).getAllByTestId('classroom-row');
    expect(rows.length).toBeGreaterThan(3);
    // група одна — стовпця «Група» немає
    expect(screen.queryByRole('columnheader', { name: 'Група' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Завантажити XLSX' }));
    expect(downloadFile).toHaveBeenCalledWith('/me/classroom/export.xlsx', 'Класи 4КІ1.xlsx', { query: { groupId: group.id } });
  });

  it('надіслати групі через бота — лише коли відправник є', async () => {
    const user = userEvent.setup();
    setMockClassroomSend(true);
    renderPage(`/me/classroom?group=${groupNamed('4КІ1').id}`);
    await user.click(await screen.findByRole('button', { name: 'Надіслати групі через бота' }));
    expect(await screen.findByText('Коди надіслано: 3 чати')).toBeInTheDocument();
  });

  it('помилка завантаження — банер зі спробою ще раз', async () => {
    server.use(http.get(apiPath('/me/classroom'), () => problem({ status: 503, detail: 'Сервер перевантажено.' })));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
  });
});
