import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogTeacher } from '@/api/catalog';
import { ConfirmDialogHost } from '@/components/ui';
import { teacherAliases, teachers } from '@/mocks/handlers/catalog';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { TeacherFormDialog } from './TeacherForm';

vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => {
  resetMockStores();
  viewer.canManageSystem = true;
});

const viewer = vi.hoisted(() => ({ canManageSystem: true }));
vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', canManageSystem: viewer.canManageSystem }),
}));

function krentsin(): CatalogTeacher {
  const found = teachers.all().find((t) => t.lastName === 'Кренцін');
  if (!found) throw new Error('немає Кренціна у фікстурах');
  return found;
}

function renderForm(teacher: CatalogTeacher | null) {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <>
      <TeacherFormDialog teacher={teacher} open onOpenChange={onOpenChange} />
      <ConfirmDialogHost />
    </>,
    { route: '/admin/catalog/teachers' },
  );
  return onOpenChange;
}

describe('форма викладача: зміна ПІБ', () => {
  it('нове прізвище переходить у «Як у розкладі» й «Публічне імʼя» і зберігається', async () => {
    const user = userEvent.setup();
    const teacher = krentsin();
    const onOpenChange = renderForm(teacher);

    const lastName = await screen.findByRole('textbox', { name: /Прізвище/ });
    await user.clear(lastName);
    await user.type(lastName, 'Кренцин');
    const firstName = screen.getByRole('textbox', { name: 'Імʼя' });
    await user.clear(firstName);
    await user.type(firstName, 'Микола');

    expect(screen.getByRole('textbox', { name: 'Як у розкладі' })).toHaveValue('Кренцин');
    expect(screen.getByRole('textbox', { name: 'Публічне імʼя' })).toHaveValue('Кренцин');
    expect(screen.getAllByText(/^Оновлено разом з/)).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(teachers.find(teacher.id)).toMatchObject({
      lastName: 'Кренцин',
      firstName: 'Микола',
      middleName: 'Дмитрович',
      shortName: 'Кренцин',
      displayName: 'Кренцин',
    });
  });

  it('написане вручну коротке імʼя більше не йде за прізвищем, а розбіжність підказано', async () => {
    const user = userEvent.setup();
    renderForm(krentsin());

    const short = await screen.findByRole('textbox', { name: 'Як у розкладі' });
    await user.clear(short);
    await user.type(short, 'Кренцін М. Д.');
    const lastName = screen.getByRole('textbox', { name: /Прізвище/ });
    await user.clear(lastName);
    await user.type(lastName, 'Коваль');

    expect(short).toHaveValue('Кренцін М. Д.');
    expect(screen.getByText('Прізвище тут інше, ніж вище. Так буде в розкладі.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Публічне імʼя' })).toHaveValue('Коваль');
  });

  it('коротке імʼя, яке вже є в іншого викладача, — повідомлення сервера у формі', async () => {
    const user = userEvent.setup();
    const other = teachers.all().find((t) => t.lastName !== 'Кренцін');
    if (!other) throw new Error('потрібен інший викладач');
    renderForm(krentsin());

    const short = await screen.findByRole('textbox', { name: 'Як у розкладі' });
    await user.clear(short);
    await user.type(short, other.shortName);
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    expect(await screen.findByText(`Викладач «${other.shortName}» уже існує.`, { exact: false })).toBeInTheDocument();
  });

  it('заповнене «Як у розкладі» не підписано «Порожньо — буде …»: підказка каже, що з ПІБ вийшло б інакше', async () => {
    const user = userEvent.setup();
    renderForm(krentsin());
    const short = await screen.findByRole('textbox', { name: 'Як у розкладі' });
    expect(short).toHaveValue('Кренцін');
    expect(short).toHaveAccessibleDescription('Так у таблицях розкладу. З ПІБ вийшло б «Кренцін М.Д.»');

    await user.clear(short);
    expect(short).toHaveAccessibleDescription('Порожньо — буде «Кренцін М.Д.»');
    await user.type(short, 'Кренцін М. Д.');
    expect(short).toHaveAccessibleDescription('Так у таблицях розкладу');
  });

  it('викладач без облікового запису: форма веде в «Доступи», а не обіцяє запрошення, якого ніхто не надсилає', async () => {
    renderForm({ ...krentsin(), linked: false });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('надайте доступ у «Доступах»');
    expect(dialog).not.toHaveTextContent(/запрошенн/);
    expect(await screen.findByRole('textbox', { name: 'Електронна пошта' })).toHaveAccessibleDescription(
      'Підставиться, коли надаватимете доступ у «Доступах»',
    );
  });
});

describe('форма викладача: недоданий псевдонім не губиться', () => {
  const aliasField = () => screen.findByRole('textbox', { name: /^Новий псевдонім/ });

  it('«Зберегти» додає введений псевдонім разом із формою', async () => {
    const user = userEvent.setup();
    const teacher = krentsin();
    const onOpenChange = renderForm(teacher);
    await user.type(await aliasField(), 'Кренцин');
    await user.type(screen.getByRole('textbox', { name: 'Електронна пошта' }), 'k@example.test');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(teacherAliases.all().filter((a) => a.ownerId === teacher.id).map((a) => a.alias)).toContain('Кренцин');
    expect(teachers.find(teacher.id)?.email).toBe('k@example.test');
  });

  it('псевдонім з помилкою лишає форму відкритою: причина біля поля й фокус у ньому', async () => {
    const user = userEvent.setup();
    const onOpenChange = renderForm(krentsin());
    const field = await aliasField();
    await user.type(field, 'Кренцін');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(field).toHaveAccessibleDescription(/це вже основне/));
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Кренцін');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('Escape з введеним псевдонімом питає «Закрити без збереження?»', async () => {
    const user = userEvent.setup();
    const onOpenChange = renderForm(krentsin());
    await user.type(await aliasField(), 'Кренцин');
    await user.keyboard('{Escape}');
    const question = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(question).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe('форма викладача: той самий викладач уже є', () => {
  it('те саме ПІБ (без різниці в регістрі й пробілах) — підказка, а зберегти можна', async () => {
    const user = userEvent.setup();
    const twin = krentsin();
    const onOpenChange = renderForm(null);
    await user.type(await screen.findByRole('textbox', { name: /Прізвище/ }), `${twin.lastName.toUpperCase()} `);
    await user.type(screen.getByRole('textbox', { name: 'Імʼя' }), twin.firstName ?? '');
    expect(screen.queryByText(/Такий викладач уже є/)).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'По батькові' }), twin.middleName ?? '');
    expect(await screen.findByText(`Такий викладач уже є: у розкладі «${twin.shortName}»`, { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Додати викладача' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('у картці самого викладача підказки немає', async () => {
    renderForm(krentsin());
    await screen.findByRole('textbox', { name: /Прізвище/ });
    expect(screen.queryByText(/Такий викладач уже є/)).not.toBeInTheDocument();
  });
});

it('диспетчер «Доступи» лише переглядає: форма радить звернутися до адміністратора', async () => {
  viewer.canManageSystem = false;
  renderForm({ ...krentsin(), linked: false });
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('попросіть адміністратора надати доступ');
  expect(dialog).not.toHaveTextContent('«Доступах»');
});
