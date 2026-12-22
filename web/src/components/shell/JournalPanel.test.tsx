import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useJournal } from '@/lib/undo/journal';
import { renderWithProviders } from '@/test/render';
import { JournalPanel } from './JournalPanel';

const CANCEL_NOTE = 'Якщо викладачу вже повідомили про заміну, він отримає й повідомлення про скасування.';
const FINAL_NOTE = 'Викладачам надсилаємо листи.';
const journal = () => useJournal.getState();

beforeEach(() => journal().clear());
afterEach(() => journal().setPanelOpen(false));

it('про повідомлення про скасування сказано лише там, де рішення ще можна скасувати', async () => {
  journal().record({ label: 'Опубліковано розпорядження №35', note: FINAL_NOTE });
  const cancelled = journal().record({ label: 'Призначено Коваль', note: CANCEL_NOTE, undo: vi.fn().mockResolvedValue(undefined) });
  journal().record({ label: 'Призначено Гордієнко', note: CANCEL_NOTE, undo: vi.fn() });
  await journal().undo(cancelled.id);
  journal().setPanelOpen(true);
  renderWithProviders(<JournalPanel />);

  const row = async (label: string) => (await screen.findByText(label)).closest('li') as HTMLElement;
  expect(within(await row('Призначено Гордієнко')).getByText(CANCEL_NOTE)).toBeInTheDocument();
  expect(await row('Призначено Коваль')).toHaveTextContent('Скасовано');
  expect(await row('Призначено Коваль')).not.toHaveTextContent(CANCEL_NOTE);
  // незворотна дія: примітка каже, що вже сталося, тож лишається
  expect(await row('Опубліковано розпорядження №35')).toHaveTextContent(FINAL_NOTE);
});
