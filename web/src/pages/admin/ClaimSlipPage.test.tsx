import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { DEMO_GROUP_CODE } from '@/mocks/handlers/contingent';
import { mockId } from '@/mocks/ids';
import { renderWithProviders } from '@/test/render';
import ClaimSlipPage from './ClaimSlipPage';

const studentId = (index: number) => mockId('student', `${DEMO_GROUP_CODE}-${index}`);

function renderFor(id: string) {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/admin/students/:id/claim" element={<ClaimSlipPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/admin/students/${id}/claim` },
  );
}

describe('Код доступу студента (адмінка)', () => {
  it('створює код і показує листок з QR, кодом і строком дії', async () => {
    const user = userEvent.setup();
    renderFor(studentId(5));
    expect(await screen.findByText(/Код ще не видавали/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Створити код' }));

    const slip = await screen.findByRole('article', { name: /Листок з кодом доступу/ });
    expect(within(slip).getByText(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/)).toBeInTheDocument();
    expect(within(slip).getByText(/Діє до/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Друкувати листок' })).toBeInTheDocument();
    // аркуш для друку вже в документі, поза застосунком
    expect(document.body.querySelector(':scope > .print-sheet--door')).not.toBeNull();
  });

  it('чинний код без листка: новий — лише після підтвердження, бо старий перестане діяти', async () => {
    const user = userEvent.setup();
    renderFor(studentId(0));
    expect(await screen.findByText('Чинний код')).toBeInTheDocument();
    expect(screen.getByText(/показується лише одразу після створення/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Створити новий код' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Чинний код перестане діяти одразу/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Не зараз' }));
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('відкликає чинний код', async () => {
    const user = userEvent.setup();
    renderFor(studentId(0));
    await user.click(await screen.findByRole('button', { name: 'Відкликати код' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Відкликати' }));
    expect(await screen.findByText(/Останній код відкликано/)).toBeInTheDocument();
  });

  it('використаний код: кнопки створення немає', async () => {
    renderFor(studentId(1));
    expect(await screen.findByText('Код використано')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Створити/ })).not.toBeInTheDocument();
  });

  it('невідомий студент — пояснення замість сторінки', async () => {
    renderFor('00000000-0000-4000-8000-000000000000');
    expect(await screen.findByText(/Студента не знайдено/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Створити/ })).not.toBeInTheDocument();
  });
});
