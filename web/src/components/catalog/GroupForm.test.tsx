import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogGroup } from '@/api/catalog';
import { ConfirmDialogHost, notify } from '@/components/ui';
import { groups } from '@/mocks/handlers/catalog';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { GroupFormDialog } from './GroupForm';

vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => resetMockStores());

function groupWith(subgroups: number): CatalogGroup {
  const found = groups.all().find((g) => g.subgroups.length === subgroups);
  if (!found) throw new Error(`немає групи з ${subgroups} підгрупами у фікстурах`);
  return found;
}

function renderForm(group: CatalogGroup | null) {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <>
      <GroupFormDialog group={group} open onOpenChange={onOpenChange} />
      <ConfirmDialogHost />
    </>,
  );
  return onOpenChange;
}

describe('форма групи: недодана підгрупа не губиться', () => {
  it('«Зберегти» додає підгрупу, для якої не натиснули «✓», і не каже «Змін немає»', async () => {
    const info = vi.spyOn(notify, 'info');
    const user = userEvent.setup();
    const group = groupWith(0);
    const onOpenChange = renderForm(group);
    await screen.findByText(/Групу не поділено/);
    await user.click(screen.getByRole('button', { name: 'Додати підгрупу' }));
    await user.type(screen.getByRole('textbox', { name: 'Назва' }), 'перша');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(groups.find(group.id)?.subgroups).toMatchObject([{ number: 1, name: 'перша' }]);
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it('підгрупа з помилкою лишає форму відкритою: причина поруч, фокус на номері, решту не збережено', async () => {
    const user = userEvent.setup();
    const group = groupWith(2);
    const onOpenChange = renderForm(group);
    const size = await screen.findByRole('spinbutton', { name: 'Студентів' });
    await user.clear(size);
    await user.type(size, '11');
    await user.click(await screen.findByRole('button', { name: 'Редагувати підгрупу 2' }));
    const number = screen.getByRole('spinbutton', { name: 'Номер підгрупи' });
    await user.clear(number);
    await user.type(number, '1');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`У групі ${group.code} уже є підгрупа 1.`);
    expect(number).toHaveFocus();
    expect(number).toHaveAccessibleDescription(/уже є підгрупа 1/);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(groups.find(group.id)?.size).toBe(group.size);

    // скасована чернетка забирає із собою й причину відмови, решта форми зберігається
    await user.click(screen.getAllByRole('button', { name: 'Скасувати' })[0] as HTMLElement);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(groups.find(group.id)?.size).toBe(11);
  });

  it('Escape з недоданою підгрупою питає; відкрита без змін наявна підгрупа — ні', async () => {
    const user = userEvent.setup();
    const onOpenChange = renderForm(groupWith(2));
    await user.click(await screen.findByRole('button', { name: 'Редагувати підгрупу 1' }));
    const name = screen.getByRole('textbox', { name: 'Назва' });
    await user.type(name, 'а');
    await user.keyboard('{Escape}');
    const question = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    await user.click(within(question).getByRole('button', { name: 'Повернутися до форми' }));
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.type(name, '{Backspace}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

it('помилка сервера зникає, щойно код змінили', async () => {
  const user = userEvent.setup();
  renderForm(null);
  const code = await screen.findByRole('textbox', { name: /Код групи/ });
  await user.type(code, '4КІ1');
  await user.click(screen.getByRole('button', { name: 'Додати групу' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('4КІ1');
  await user.type(code, '{Backspace}');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
