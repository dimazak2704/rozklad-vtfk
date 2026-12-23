import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { HeaderParity } from '@/components/public/HeaderParity';
import { renderWithProviders } from '@/test/render';
import { ParityBadge } from './ParityBadge';

describe('парність тижня', () => {
  it.each([
    ['ParityBadge', <ParityBadge key="badge" parity="DENOMINATOR" />],
    ['HeaderParity', <HeaderParity key="header" parity="DENOMINATOR" />],
  ])('%s: пояснення не каже «цього тижня», бо на екрані може бути інший', async (_name, badge) => {
    renderWithProviders(badge);
    await userEvent.setup().click(screen.getByRole('button', { name: /^Знаменник\. Як чергуються тижні$/ }));
    const card = await screen.findByRole('dialog');
    expect(card).toHaveTextContent(/^Знаменник/);
    expect(card).not.toHaveTextContent(/цього тижня/i);
  });
});
