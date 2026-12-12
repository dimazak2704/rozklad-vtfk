import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { qk } from '@/api/queryKeys';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import { PublicFooter } from './PublicFooter';

describe('PublicFooter', () => {
  it('без бота (курсова) посилання на бота немає', async () => {
    const { queryClient } = renderWithProviders(<PublicFooter />);
    await waitFor(() => expect(queryClient.getQueryData(qk.public.meta())).toBeDefined());
    expect(screen.getByRole('link', { name: 'Про систему' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Telegram/ })).not.toBeInTheDocument();
  });

  it('з ботом — посилання на бота першим', async () => {
    setMockTelegram(true);
    renderWithProviders(<PublicFooter />);
    expect(await screen.findByRole('link', { name: /Telegram.бот/ })).toHaveAttribute('target', '_blank');
  });
});
