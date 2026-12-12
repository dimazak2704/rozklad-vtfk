import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui';
import { renderWithProviders } from '@/test/render';
import GradebookSettingsPage from './GradebookSettingsPage';

function renderSettings() {
  return renderWithProviders(
    <>
      <GradebookSettingsPage />
      <ConfirmDialogHost />
    </>,
    { route: '/me/journal/settings' },
  );
}

describe('«Налаштування журналу»: позначки й мітки', () => {
  it('позначки й мітки коледжу — лише для читання, мої — з діями', async () => {
    renderSettings();
    const marks = await screen.findByRole('list', { name: 'Позначки' }, { timeout: 5000 });
    const items = within(marks).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^нВідсутній на паріпропуск \(години пари\) · у середньому не рахуєтьсяКоледж$/),
      expect.stringMatching(/^вЗапізнився/),
      expect.stringMatching(/^наНе атестований.*у середньому як 0Коледж$/),
      expect.stringMatching(/^допДопущено до захисту лабораторної/),
    ]);
    expect(within(items[0] as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    expect(within(items[3] as HTMLElement).getByRole('button', { name: 'Дії: позначка «доп»' })).toBeInTheDocument();

    const labels = screen.getByRole('list', { name: 'Мітки' });
    expect(within(labels).getAllByRole('listitem')[0]).toHaveTextContent('Дистанційне навчанняСтудент навчається дистанційно · для студентаКоледж');
  });

  it('нова позначка: код коледжу не можна (і «Н» = «н»), своє значення вимагає числа', async () => {
    const user = userEvent.setup();
    renderSettings();
    await screen.findByRole('list', { name: 'Позначки' }, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Додати позначку' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова позначка' });
    await user.type(within(dialog).getByRole('textbox', { name: /Код/ }), 'Н');
    await user.type(within(dialog).getByRole('textbox', { name: /Що означає/ }), 'Немає');
    await user.click(within(dialog).getByRole('button', { name: 'Додати позначку' }));
    expect(await within(dialog).findByText('Код «н» уже має позначка коледжу «Відсутній на парі».')).toBeInTheDocument();

    const code = within(dialog).getByRole('textbox', { name: /Код/ });
    await user.clear(code);
    await user.type(code, 'зк');
    await user.click(within(dialog).getByRole('radio', { name: 'Рахується як число' }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати позначку' }));
    expect(await within(dialog).findByText('Вкажіть число від 0 до 12')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('spinbutton', { name: /Число в середньому/ }), '12');
    await user.click(within(dialog).getByRole('checkbox', { name: /Це пропуск/ }));
    await user.click(within(dialog).getByRole('radio', { name: 'зелений' }));
    await user.click(within(dialog).getByRole('button', { name: 'Додати позначку' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Нова позначка' })).not.toBeInTheDocument());
    const marks = screen.getByRole('list', { name: 'Позначки' });
    await waitFor(() => expect(within(marks).getAllByRole('listitem').at(-1)).toHaveTextContent('зкНемаєпропуск (години пари) · у середньому як 12'));
  });

  it('нова мітка: що позначає, назва, значення для легенди', async () => {
    const user = userEvent.setup();
    renderSettings();
    await screen.findByRole('list', { name: 'Мітки' }, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Додати мітку' }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова мітка' });
    await user.click(within(dialog).getByRole('radio', { name: 'Студента' }));
    await user.type(within(dialog).getByRole('textbox', { name: /Назва/ }), 'Староста');
    await user.click(within(dialog).getByRole('button', { name: 'Додати мітку' }));
    expect(await within(dialog).findByText('Обовʼязкове поле: це легенда журналу')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: /Що означає/ }), 'Староста групи');
    await user.click(within(dialog).getByRole('button', { name: 'Додати мітку' }));
    const labels = screen.getByRole('list', { name: 'Мітки' });
    await waitFor(() => expect(within(labels).getAllByRole('listitem').at(-1)).toHaveTextContent('СтаростаСтароста групи · для студента'));
  });

  it('використану мітку не видалити: причина в діалозі підтвердження', async () => {
    const user = userEvent.setup();
    renderSettings();
    const labels = await screen.findByRole('list', { name: 'Мітки' }, { timeout: 5000 });
    await user.click(within(labels).getByRole('button', { name: 'Дії: мітка «Модульний контроль»' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Видалити…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Видалити мітку?' });
    await user.click(within(dialog).getByRole('button', { name: 'Видалити' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Мітку «Модульний контроль» уже використано в журналах: її можна вимкнути.');
  });
});
