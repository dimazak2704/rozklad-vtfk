import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { renderWithProviders } from '@/test/render';
import { UploadPanel } from './UploadPanel';

afterEach(() => vi.restoreAllMocks());

async function pick(name: string) {
  const user = userEvent.setup({ applyAccept: false });
  const { container } = renderWithProviders(<UploadPanel onUploaded={vi.fn()} />);
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('немає поля файла');
  await user.upload(input, new File(['x'], name));
  return { user, submit: await screen.findByRole('button', { name: 'Завантажити й розібрати' }) };
}

describe('форма завантаження питає лише те, що потрібно виду файлу', () => {
  it('розпорядження знаходить семестр за своєю датою: поля немає, і сервер його не отримує', async () => {
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({});
    const { user, submit } = await pick('Доповнення №35.docx');
    expect(screen.getByRole('combobox', { name: 'Що імпортуємо' })).toHaveTextContent('Розпорядження');
    expect(screen.queryByRole('combobox', { name: 'Семестр' })).not.toBeInTheDocument();
    await user.click(submit);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const form = upload.mock.calls[0]?.[1] as FormData;
    expect([form.get('kind'), form.get('semesterId')]).toEqual(['ORDER_DOCUMENT', null]);
  });

  it('розклад записують у семестр, тож поле є', async () => {
    await pick('Розклад 2026-2027.xlsx');
    expect(await screen.findByRole('combobox', { name: 'Семестр' })).toBeInTheDocument();
  });
});
