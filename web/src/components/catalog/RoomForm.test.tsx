import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { RoomFormDialog } from './RoomForm';

it('підказка про паралельні групи — без числа: ліміт у кожної аудиторії свій', async () => {
  renderWithProviders(<RoomFormDialog open onOpenChange={() => undefined} room={null} />);
  expect(await screen.findByText('Скільки груп можуть займатися тут водночас')).toBeVisible();
  expect(screen.queryByText(/приймає/)).not.toBeInTheDocument();
});

it('«уже існує» зникає, щойно назву змінили, і не стоїть поруч з новою помилкою поля', async () => {
  const user = userEvent.setup();
  renderWithProviders(<RoomFormDialog open onOpenChange={() => undefined} room={null} />);
  const name = await screen.findByRole('textbox', { name: /Назва/ });
  await user.type(name, '301');
  await user.click(screen.getByRole('button', { name: 'Додати аудиторію' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('уже існує');
  await user.click(name);
  await user.paste('0'.repeat(50));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Додати аудиторію' }));
  expect(await screen.findByText('Не довше за 50 символів')).toBeInTheDocument();
  expect(screen.queryByText(/уже існує/)).not.toBeInTheDocument();
});

it('біля місткості названо межі: поле без попередження міняє «-5» на 0, а «5000» на 1000', async () => {
  renderWithProviders(<RoomFormDialog open onOpenChange={() => undefined} room={null} />);
  expect(await screen.findByRole('spinbutton', { name: /Місткість/ })).toHaveAccessibleDescription(/^Від 0 до 1000\. Порожньо/);
});
