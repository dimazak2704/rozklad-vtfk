import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

describe('QrCode: бібліотека QR-кодів окремою частиною коду', () => {
  it('поки вантажиться — порожнє місце того ж розміру, далі сам код', async () => {
    vi.resetModules();
    const { QrCode } = await import('./QrCode');
    const { container } = render(<QrCode value="https://rozklad.example" size={96} title="Розклад 4КІ1" />);
    expect(container.querySelector('span')).toHaveStyle({ width: '96px', height: '96px' });
    expect(await screen.findByRole('img', { name: 'Розклад 4КІ1' })).toBeInTheDocument();
  });

  it('не завантажилась — підпис замість коду; наступна спроба вантажить знову', async () => {
    vi.resetModules();
    vi.doMock('qrcode.react', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { QrCode } = await import('./QrCode');
    render(<QrCode value="https://rozklad.example" size={96} />);
    expect(await screen.findByRole('img', { name: 'QR-код не завантажився' })).toBeInTheDocument();
    vi.doUnmock('qrcode.react');

    const { loadQrCode } = await import('./qr-code');
    const working = vi.fn(() => Promise.resolve({ QRCodeSVG: () => null }));
    await expect(loadQrCode(working)).resolves.toBeTypeOf('function');
    expect(working).toHaveBeenCalledTimes(1);
  });
});
