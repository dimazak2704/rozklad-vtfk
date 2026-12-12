import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GroupStudentDto } from '@/api/types';
import { groupNamed } from '@/mocks/fixtures';
import { setMockAiProvider } from '@/mocks/handlers/assist';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import StudentsImportPage from './StudentsImportPage';

const group = groupNamed('4КІ1');
const roster = () => api.get<GroupStudentDto[]>(`/admin/groups/${group.id}/students`);
/** countLabel ставить нерозривний пробіл між числом і словом. */
const saveButton = (n: number, word: string) => screen.findByRole('button', { name: new RegExp(`^Зберегти ${n}\\s${word}$`) });

/**
 * jsdom підміняє File і FormData своїми, а fetch з Node не вміє їх серіалізувати. Повертаємо рідні: File — з
 * node:buffer, FormData — конструктор екземпляра, який дає сам fetch.
 */
async function useNativeMultipart() {
  const nodeBuffer = 'node:buffer';
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as { File: typeof File };
  const native = await new Request('http://localhost/', { method: 'POST', body: new URLSearchParams('a=1') }).formData();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', native.constructor);
}

function renderPage(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/admin/students/import" element={<StudentsImportPage />} />
      <Route path="/admin/students/paste" element={<StudentsImportPage />} />
    </Routes>,
    { route },
  );
}

/** Вибір файлу, як з діалогу (input прихований — кнопка-зона його відкриває). */
function pick(name: string, size = 64) {
  fireEvent.change(screen.getByLabelText('Файл зі списком групи'), { target: { files: [new File([new Uint8Array(size)], name)] } });
}

async function chooseRole(user: ReturnType<typeof userEvent.setup>, column: RegExp, role: RegExp) {
  await user.click(screen.getByRole('combobox', { name: column }));
  await user.click(await screen.findByRole('option', { name: role }));
}

/** Телефон: усі запити `max-width` збігаються. */
function asPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
  );
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
  await useNativeMultipart();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('імпорт списку з файлу', () => {
  it('демо-ШІ розпізнає стовпці; людина пропускає зламаний e-mail, перевірка оновлюється, потім збереження', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const before = (await roster()).length;
    renderPage(`/admin/students/import?group=${group.id}`);
    expect(screen.getByRole('heading', { level: 1, name: 'Завантажити список групи' })).toBeInTheDocument();
    pick('список 4КІ1.xlsx');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));

    expect(await screen.findByRole('heading', { name: 'Ми зрозуміли так' })).toBeInTheDocument();
    expect(screen.getByText(/Демо-ШІ: відповіді-зразки/)).toBeInTheDocument();
    expect(screen.getByText(/у рядках 5–11 аркуша «Список»/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /стовпці B «Здобувач освіти»/ })).toHaveTextContent('ПІБ');
    expect(await screen.findByRole('table', { name: 'Рядки списку 4КІ1' })).toBeInTheDocument();
    expect(screen.getByText('Є помилки — нічого не збережеться')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();

    await chooseRole(user, /стовпці D «Ел\. пошта»/, /^Пропустити/);
    const save = await screen.findByRole('button', { name: /^Зберегти \d+\sстудент/ });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByText(/^Збережеться \d+\sстудент\S* у 4КІ1$/)).toBeInTheDocument();
    await user.click(save);

    expect(await screen.findByRole('heading', { name: 'Збережено' })).toBeInTheDocument();
    expect(screen.getByText(/4 додано/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ми зрозуміли так' })).not.toBeInTheDocument();
    expect((await roster()).length).toBe(before + 4);
  });

  it('ШІ вимкнено: сторінка просить позначити стовпець з ПІБ, далі перевіряє сама', async () => {
    setMockAiProvider('OFF');
    const user = userEvent.setup();
    renderPage(`/admin/students/import?group=${group.id}`);
    pick('список.xlsx');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));

    expect(await screen.findByText(/ШІ вимкнено, тому стовпці впізнано лише за заголовками/)).toBeInTheDocument();
    expect(screen.getByText('За заголовками, без ШІ')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Позначте стовпець з ПІБ');
    expect(screen.queryByRole('heading', { name: 'Що станеться' })).not.toBeInTheDocument();
    expect(screen.getByText('Спершу позначте ролі стовпців')).toBeInTheDocument();

    await chooseRole(user, /стовпці B «Здобувач освіти»/, /^ПІБ/);
    expect(await screen.findByRole('heading', { name: 'Що станеться' })).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Рядки списку 4КІ1' })).toBeInTheDocument();
  });

  it('ODS і не таблиця відмовляються одразу, без запиту', async () => {
    const sent = vi.fn();
    server.use(
      http.post(apiPath('/admin/students/import/preview'), () => {
        sent();
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    renderPage(`/admin/students/import?group=${group.id}`);
    pick('список.ods');
    expect(screen.getByRole('alert')).toHaveTextContent('Файли ODS не читаються');
    pick('фото.jpg');
    expect(screen.getByRole('alert')).toHaveTextContent('Підходять файли .xlsx, .xls або .csv');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Додайте файл зі списком групи.');
    expect(sent).not.toHaveBeenCalled();
  });

  it('без групи й без стовпця «Група» — просить групу; вибір групи запускає перевірку', async () => {
    const user = userEvent.setup();
    renderPage('/admin/students/import');
    pick('список.xlsx');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Оберіть групу або позначте стовпець «Група».');

    await user.click(screen.getByRole('combobox', { name: 'Група' }));
    await user.click(await screen.findByRole('option', { name: /^4КІ1/ }));
    expect(await screen.findByRole('table', { name: 'Рядки списку 4КІ1' })).toBeInTheDocument();
  });

  it('сервер забув файл — пропозиція зникає, підказка розпізнати знову', async () => {
    server.use(
      http.post(apiPath('/admin/students/import/apply'), () =>
        HttpResponse.json(
          { status: 404, code: 'ROSTER_IMPORT_EXPIRED', detail: 'Сервер уже не памʼятає цей файл. Завантажте його ще раз.' },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const user = userEvent.setup();
    renderPage(`/admin/students/import?group=${group.id}`);
    pick('список.xlsx');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));
    await screen.findByRole('heading', { name: 'Ми зрозуміли так' });
    await chooseRole(user, /стовпці D «Ел\. пошта»/, /^Пропустити/);

    expect(await screen.findByText(/Натисніть «Розпізнати» ще раз/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ми зрозуміли так' })).not.toBeInTheDocument();
  });

  it('на телефоні стовпці — список, рядки перевірки — картки', async () => {
    asPhone();
    const user = userEvent.setup();
    renderPage(`/admin/students/import?group=${group.id}`);
    pick('список.xlsx');
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));
    const list = await screen.findByRole('list', { name: 'Стовпці таблиці' });
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThanOrEqual(8);
    const cards = await screen.findByRole('list', { name: 'Рядки списку 4КІ1' });
    // рядок з помилкою — першим
    expect(within(cards).getAllByRole('listitem')[0]).toHaveTextContent('Помилка');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('вставка з таблиці', () => {
  it('вкладки — дві адреси; чиста вставка одразу готова до збереження', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderPage(`/admin/students/import?group=${group.id}`);
    await user.click(screen.getByRole('radio', { name: 'Вставити з таблиці' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Вставити список групи' })).toBeInTheDocument();

    const text = ['ПІБ\tНомер залікової книжки\tФінансування', 'Нестеренко Ілля Олегович\tКІ-26-900\tконтракт', 'Кириленко Мирослава Андріївна\t\tбюджет'].join('\n');
    fireEvent.change(screen.getByRole('textbox', { name: /Рядки з таблиці/ }), { target: { value: text } });
    await user.click(screen.getByRole('button', { name: 'Розпізнати' }));

    expect(await screen.findByText('За заголовками, без ШІ')).toBeInTheDocument();
    expect(screen.getByText(/Студенти — у рядках 2–3\./)).toBeInTheDocument();
    const save = await saveButton(2, 'студенти');
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    expect(await screen.findByRole('heading', { name: 'Збережено' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити список 4КІ1' })).toHaveAttribute('href', `/admin/students?group=${group.id}`);
  });
});
