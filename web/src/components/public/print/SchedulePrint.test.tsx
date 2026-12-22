import { act, render, renderHook, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('тиждень без пар: на папері причина з календаря, а на межі років — обидва роки', () => {
    const block = {
      periodId: 'p-ns',
      title: 'Основи національного спротиву',
      startsOn: '2026-12-28',
      endsOn: '2027-01-08',
      supervisors: [],
      groups: [],
      courses: [],
      kind: { code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' as const },
      room: { id: 'r-401', name: '401', type: 'CLASSROOM' as const },
    };
    const days = DEMO_WEEK.days.map((day) => ({ ...day, studyDay: false, note: block.title, lessons: [], practices: [block] }));
    const schedule = { ...DEMO_WEEK, from: '2026-12-28', to: '2027-01-01', days };
    renderWithProviders(<SchedulePrint mode="week" schedule={schedule} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={URL} />);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    const text = sheet()?.textContent?.replace(/\s/g, ' ') ?? '';
    expect(text).toContain('28 грудня 2026 – 1 січня 2027');
    expect(text).toContain('На цей тиждень пар немає.');
    expect(text).toContain('Національний спротив: Основи національного спротиву, ауд. 401, до 8 січня.');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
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

describe('SchedulePrint: адреса на папері', () => {
  // `target.url` приходить закодованою: «/g/4%D0%9A%D0%861» з паперу не перепише ніхто
  it.each(['week', 'door'] as const)('%s: код групи літерами, а не відсотками', async (mode) => {
    await loadQrCode();
    renderWithProviders(<SchedulePrint mode={mode} schedule={DEMO_WEEK} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={encodeURI(URL)} />);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(sheet()).toHaveTextContent(URL);
    expect(sheet()).not.toHaveTextContent('%D0');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
  });
});

describe('SchedulePrint: причина зміни', () => {
  it('на папері причина словами, як на екрані, а не скороченням із розпорядження', async () => {
    await loadQrCode();
    const days = DEMO_WEEK.days.map((day) => ({
      ...day,
      lessons: day.lessons.slice(0, 1).map((lesson) => ({ ...lesson, kind: 'CANCELLED' as const, reasonText: 'Відр.' })),
    }));
    renderWithProviders(<SchedulePrint mode="week" schedule={{ ...DEMO_WEEK, days }} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={URL} />);
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    expect(sheet()).toHaveTextContent('ПАРИ НЕ БУДЕ (відрядження)');
    expect(sheet()).not.toHaveTextContent('Відр.');
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
  });
});

describe('SchedulePrint: час пʼятниці', () => {
  it('дні з іншим часом пари названо під основним, як у сітці на екрані', async () => {
    await loadQrCode();
    // шоста пара: будні о 14:40, пʼятниця о 14:50
    const days = DEMO_WEEK.days.map((day, index) => ({
      ...day,
      lessons: [{ ...DEMO_WEEK.days[0]!.lessons[0]!, id: `six-${index}`, pair: 6, startsAt: index === 4 ? '14:50' : '14:40', endsAt: index === 4 ? '15:50' : '15:40' }],
    }));
    renderWithProviders(
      <SchedulePrint mode="week" schedule={{ ...DEMO_WEEK, days }} perspective="teacher" kindLabel="Розклад викладача" title="Стахова" url={URL} />,
    );
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    const row = [...(sheet()?.querySelectorAll('tbody th') ?? [])].map((cell) => cell.textContent);
    expect(row).toEqual(['614:40–15:40Пт 14:50–15:50']);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
  });
});

describe('Друк одразу після відкриття сторінки', () => {
  afterEach(() => vi.restoreAllMocks());

  it('без бібліотеки QR-кодів аркуш відсилає до адреси, а не до коду', async () => {
    vi.resetModules();
    const { SchedulePrint: Fresh } = await import('./SchedulePrint');
    const { renderWithProviders: renderFresh } = await import('@/test/render');
    for (const mode of ['week', 'door'] as const) {
      const view = renderFresh(<Fresh mode={mode} schedule={DEMO_WEEK} perspective="group" kindLabel="Розклад групи" title="4КІ1" url={URL} />);
      act(() => {
        window.dispatchEvent(new Event('beforeprint'));
      });
      expect(sheet()?.textContent).toContain(URL);
      expect(sheet()?.textContent).not.toMatch(/код/i);
      view.unmount();
    }
  });

  it('пункт меню чекає на бібліотеку, але збій чи повільна мережа друк не зривають', async () => {
    vi.resetModules();
    const qr = await import('../qr-code');
    const { usePrintMode: useFresh } = await import('./usePrintMode');
    const printed = vi.fn(() => qr.loadedQrCode() !== null);
    vi.stubGlobal('print', printed);
    const { result } = renderHook(() => useFresh());
    act(() => result.current.print('week'));
    expect(printed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(printed).toHaveBeenCalledTimes(1));
    expect(printed).toHaveReturnedWith(true);
    // далі — одразу
    act(() => result.current.print('week'));
    expect(printed).toHaveBeenCalledTimes(2);

    vi.resetModules();
    vi.doMock('qrcode.react', () => {
      throw new Error('offline');
    });
    const { usePrintMode: useOffline } = await import('./usePrintMode');
    const offline = renderHook(() => useOffline());
    act(() => offline.result.current.print('week'));
    await vi.waitFor(() => expect(printed).toHaveBeenCalledTimes(3));
    vi.doUnmock('qrcode.react');
    vi.unstubAllGlobals();
  });
});

describe('Друк, поки бібліотека QR-кодів ще вантажиться', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Свіжий модуль: бібліотеку ще не завантажено, відповідь — коли скаже тест. */
  async function freshPrint() {
    vi.resetModules();
    let loaded: () => void = () => undefined;
    const gate = new Promise<null>((resolve) => (loaded = () => resolve(null)));
    vi.doMock('../qr-code', () => ({ loadedQrCode: () => null, loadQrCode: () => gate }));
    const { usePrintMode } = await import('./usePrintMode');
    vi.doUnmock('../qr-code');
    const print = vi.fn();
    vi.stubGlobal('print', print);
    return { ...renderHook((page: string) => usePrintMode(page), { initialProps: '/t/a' }), print, finish: () => act(async () => (loaded(), await gate, await Promise.resolve())) };
  }

  it('повторний вибір — одне вікно друку, з останнім обраним аркушем', async () => {
    const { result, print, finish } = await freshPrint();
    result.current.print('week');
    result.current.print('door');
    await finish();
    expect(print).toHaveBeenCalledOnce();
    expect(result.current.mode).toBe('door');
  });

  it('та сама сторінка вже показує іншого викладача — друк скасовано, а новий відкривається', async () => {
    const { result, print, finish, rerender } = await freshPrint();
    result.current.print('week');
    rerender('/t/b');
    await finish();
    expect(print).not.toHaveBeenCalled();
    result.current.print('week');
    await finish();
    expect(print).toHaveBeenCalledOnce();
  });

  it('пішли зі сторінки — вікно друку не відкривається', async () => {
    const { result, print, finish, unmount } = await freshPrint();
    result.current.print('week');
    unmount();
    await finish();
    expect(print).not.toHaveBeenCalled();
  });
});
