import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Dialog, DialogContent } from '@/components/ui';
import { renderWithProviders } from '@/test/render';
import { DateInput } from './DateInput';

function InDialog() {
  const [value, setValue] = useState('2026-12-21');
  const [open, setOpen] = useState(true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Форма">
        <DateInput aria-label="Від" value={value} onChange={setValue} />
      </DialogContent>
    </Dialog>
  );
}

it('календар усередині діалогу: фокус на вибраному дні, стрілки, Enter і Escape працюють, фокус вертається на кнопку', async () => {
  const user = userEvent.setup();
  renderWithProviders(<InDialog />);
  const button = await screen.findByRole('button', { name: 'Вибрати в календарі' });
  button.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByRole('button', { name: '21 грудень 2026' })).toHaveFocus());

  await user.keyboard('{ArrowRight}');
  await waitFor(() => expect(screen.getByRole('button', { name: '22 грудень 2026' })).toHaveFocus());
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
  expect(screen.getByRole('textbox', { name: 'Від' })).toHaveValue('22.12.2026');
  await waitFor(() => expect(button).toHaveFocus());

  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByRole('button', { name: '22 грудень 2026' })).toHaveFocus());
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
  // Escape закрив лише календар, не форму
  expect(screen.getByRole('dialog', { name: 'Форма' })).toBeInTheDocument();
  await waitFor(() => expect(button).toHaveFocus());
});
