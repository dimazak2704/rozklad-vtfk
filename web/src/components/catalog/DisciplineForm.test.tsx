import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { disciplineAliases, disciplines } from '@/mocks/handlers/catalog';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { DisciplineFormDialog } from './DisciplineForm';

vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => resetMockStores());

it('неправильний свій колір — помилка біля поля, а не «збережено»; вибрана лінія її прибирає', async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  renderWithProviders(<DisciplineFormDialog discipline={null} open onOpenChange={onOpenChange} />);
  await user.type(await screen.findByRole('textbox', { name: /Скорочення/ }), 'Тест9');
  await user.type(screen.getByRole('textbox', { name: /Повна назва/ }), 'Тестова дисципліна');
  const custom = screen.getByRole('textbox', { name: 'Свій колір' });
  await user.type(custom, 'зелений');
  await user.click(screen.getByRole('button', { name: 'Додати дисципліну' }));

  await waitFor(() => expect(custom).toHaveAccessibleDescription('Колір має вигляд #1a2b3c'));
  expect(custom).toBeInvalid();
  expect(custom).toHaveFocus();
  expect(onOpenChange).not.toHaveBeenCalled();

  await user.click(screen.getByRole('radio', { name: 'Лінія: бірюзова' }));
  await waitFor(() => expect(custom).not.toBeInvalid());
  expect(custom).toHaveValue('');
  await user.type(custom, '#1A2B3C');
  await user.click(screen.getByRole('button', { name: 'Додати дисципліну' }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(disciplines.all().find((d) => d.shortName === 'Тест9')?.color?.toLowerCase()).toBe('#1a2b3c');
});

it('«Зберегти» додає введений, але не доданий псевдонім дисципліни', async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const discipline = disciplines.all()[0];
  if (!discipline) throw new Error('немає дисциплін у фікстурах');
  renderWithProviders(<DisciplineFormDialog discipline={discipline} open onOpenChange={onOpenChange} />);
  await user.type(await screen.findByRole('textbox', { name: /^Новий псевдонім/ }), 'Тест-псевдонім');
  await user.click(screen.getByRole('button', { name: 'Зберегти' }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(disciplineAliases.all().filter((a) => a.ownerId === discipline.id).map((a) => a.alias)).toContain('Тест-псевдонім');
});
