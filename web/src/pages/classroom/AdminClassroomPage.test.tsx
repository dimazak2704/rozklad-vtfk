import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { ClassroomSettingsDto } from '@/api/classroom';
import { Toaster } from '@/components/ui/Toaster';
import { groupNamed } from '@/mocks/fixtures';
import { renderWithProviders } from '@/test/render';
import AdminClassroomPage from './AdminClassroomPage';

function renderPage(route: string) {
  return renderWithProviders(
    <>
      <AdminClassroomPage />
      <Toaster />
    </>,
    { route },
  );
}

describe('«Google Classroom» адміністратора', () => {
  it('без групи — підказка обрати групу; з групою — класи групи лише для перегляду', async () => {
    const { unmount } = renderPage('/admin/classroom');
    expect(await screen.findByText('Оберіть групу, щоб побачити класи її журналів.')).toBeInTheDocument();
    unmount();

    renderPage(`/admin/classroom?group=${groupNamed('4КІ1').id}`);
    const table = await screen.findByRole('table', {
      name: 'Класи журналів групи 4КІ1',
    });
    expect(within(table).getAllByTestId('classroom-row').length).toBeGreaterThan(3);
    expect(screen.queryByRole('button', { name: 'Створити відсутні' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Завантажити PDF' })).toBeInTheDocument();
  });

  it('налаштування: живий приклад назви, помилка невідомої заготовки, збереження з версією', async () => {
    const user = userEvent.setup();
    renderPage('/admin/classroom?tab=settings');
    const name = await screen.findByRole('textbox', { name: 'Шаблон назви' });
    const example = screen.getByTestId('template-example');
    expect(example).toHaveTextContent(/Сучасні технології проєктування · 4КІ1 · \d{4}\/\d{2}/);

    await user.clear(name);
    await user.type(name, '{{group} — {{teacher}');
    expect(await screen.findByText(/Невідома заготовка \{teacher\}/)).toBeInTheDocument();
    expect(example).toHaveTextContent('Виправте шаблон, щоб побачити приклад.');

    await user.clear(name);
    await user.type(name, '{{group} — {{discipline}');
    await waitFor(() => expect(example).toHaveTextContent('4КІ1 — Сучасні технології проєктування'));
    await user.click(screen.getByRole('switch', { name: /Додавати куратора/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Налаштування класів збережено')).toBeInTheDocument();
    const saved = await api.get<ClassroomSettingsDto>('/admin/classroom/settings');
    expect(saved).toMatchObject({
      nameTemplate: '{group} — {discipline}',
      addCurator: false,
      version: 1,
    });
  });

  it('чужа зміна між читанням і збереженням — пояснення і свіжі значення', async () => {
    const user = userEvent.setup();
    renderPage('/admin/classroom?tab=settings');
    const section = await screen.findByRole('textbox', {
      name: 'Розділ класу',
    });
    // інший адміністратор зберіг раніше
    const current = await api.get<ClassroomSettingsDto>('/admin/classroom/settings');
    await api.put('/admin/classroom/settings', {
      ...current,
      sectionTemplate: '{years}',
      version: current.version,
    });

    await user.type(section, ' {{years}');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Налаштування вже змінив інший адміністратор');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Розділ класу' })).toHaveValue('{years}'));
  });

  it('спосіб підключення: неналаштовані на сервері недоступні', async () => {
    renderPage('/admin/classroom?tab=settings');
    expect(await screen.findByRole('radio', { name: /Google Workspace коледжу/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /^Демо-Classroom/ })).toBeEnabled();
    expect(
      screen.getByRole('radio', {
        name: /Як налаштовано на сервері \(зараз: Демо-Classroom\)/,
      }),
    ).toBeChecked();
  });
});
