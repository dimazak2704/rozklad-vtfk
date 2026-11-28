import { act, render, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { loadQrCode } from '../qr-code';
import { SchedulePrint } from './SchedulePrint';

const URL = 'https://rozklad.example/g/4КІ1';

function sheet() {
  return document.querySelector('.print-sheet');
}

describe('SchedulePrint: аркуш лише під час друку', () => {
  it('на екрані аркуша в документі немає; перед друком він будується синхронно, після — зникає', async () => {
    await loadQrCode();
    renderWithProviders(<SchedulePrint mode="week" schedule={DEMO_WEEK} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={URL} />);
    expect(sheet()).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(sheet()).not.toBeNull();
    expect(sheet()?.querySelector('svg')).not.toBeNull();
    expect(screen.getByText(/Станом на/)).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(sheet()).toBeNull();
  });

  it('бібліотека QR-кодів довантажується сама невдовзі після відкриття сторінки', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { SchedulePrint: Fresh } = await import('./SchedulePrint');
    const qr = await import('../qr-code');
    render(<Fresh mode="door" schedule={undefined} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={URL} />);
    expect(qr.loadedQrCode()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    vi.useRealTimers();
    await vi.waitFor(() => expect(qr.loadedQrCode()).not.toBeNull());
  });
});
