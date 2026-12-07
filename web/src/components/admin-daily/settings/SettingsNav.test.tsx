import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { SettingsForm } from './SettingsForm';
import { SETTINGS_SECTIONS } from './sections';
import { SettingsNav } from './SettingsNav';

/** Керований IntersectionObserver: тест сам каже, які розділи зараз у смузі спостереження. */
class FakeObserver {
  static last: FakeObserver | null = null;
  readonly targets: Element[] = [];
  private readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeObserver.last = this;
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  /** Розділ з цим id зайшов у смугу (або вийшов з неї). */
  emit(id: string, isIntersecting: boolean) {
    const target = this.targets.find((t) => t.id === id);
    if (!target) throw new Error(`розділ ${id} не спостерігається`);
    this.callback([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

function Sections() {
  return (
    <>
      <SettingsNav />
      {SETTINGS_SECTIONS.map((section) => (
        <section key={section.id} id={section.id}>
          <h2>{section.label}</h2>
        </section>
      ))}
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  FakeObserver.last = null;
});

describe('зміст налаштувань', () => {
  it('посилання на кожен розділ форми в порядку сторінки', () => {
    render(<SettingsNav />);
    const nav = screen.getByRole('navigation', { name: 'Розділи налаштувань' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Заміни', '#changes'],
      ['Розпорядження', '#orders'],
      ['Розклад', '#schedule'],
      ['Публічний сайт', '#public'],
      ['ШІ', '#ai'],
    ]);
    // до першої прокрутки поточний — перший розділ
    expect(screen.getByRole('link', { name: 'Заміни' })).toHaveAttribute('aria-current', 'location');
  });

  it('поточний розділ іде за прокруткою: перший з видимих у порядку сторінки', () => {
    render(<Sections />);
    const observer = FakeObserver.last as FakeObserver;
    expect(observer.targets.map((t) => t.id)).toEqual(['changes', 'orders', 'schedule', 'public', 'ai']);

    act(() => observer.emit('schedule', true));
    expect(screen.getByRole('link', { name: 'Розклад' })).toHaveAttribute('aria-current', 'location');
    expect(screen.getByRole('link', { name: 'Заміни' })).not.toHaveAttribute('aria-current');

    act(() => observer.emit('orders', true));
    expect(screen.getByRole('link', { name: 'Розпорядження' })).toHaveAttribute('aria-current', 'location');

    // розділ вийшов зі смуги — поточним стає наступний видимий
    act(() => observer.emit('orders', false));
    expect(screen.getByRole('link', { name: 'Розклад' })).toHaveAttribute('aria-current', 'location');
  });

  it('натискання — прокрутка до розділу і фокус на його заголовку, адреса не змінюється', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    render(<Sections />);
    await user.click(screen.getByRole('link', { name: 'Публічний сайт' }));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }));
    expect(scroll.mock.contexts[0]).toBe(document.getElementById('public'));
    expect(screen.getByRole('heading', { name: 'Публічний сайт' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Публічний сайт' })).toHaveAttribute('aria-current', 'location');
    expect(window.location.hash).toBe('');
  });

  it('вибраний у змісті розділ не перескакує на сусідній, поки до нього їде прокрутка', () => {
    vi.useFakeTimers();
    try {
      render(<Sections />);
      const observer = FakeObserver.last as FakeObserver;
      fireEvent.click(screen.getByRole('link', { name: 'Публічний сайт' }));
      // плавна прокрутка: внизу сторінки в смугу заходить «ШІ», а вибір лишається
      act(() => {
        window.dispatchEvent(new Event('scroll'));
        observer.emit('ai', true);
      });
      expect(screen.getByRole('link', { name: 'Публічний сайт' })).toHaveAttribute('aria-current', 'location');

      // прокрутка стихла — далі знову веде те, що на екрані
      act(() => {
        vi.advanceTimersByTime(200);
      });
      act(() => observer.emit('schedule', true));
      expect(screen.getByRole('link', { name: 'Розклад' })).toHaveAttribute('aria-current', 'location');
    } finally {
      vi.useRealTimers();
    }
  });

  it('без IntersectionObserver (старий браузер) — зміст працює, поточний перший', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<SettingsNav />);
    expect(screen.getByRole('link', { name: 'Заміни' })).toHaveAttribute('aria-current', 'location');
  });
});

describe('форма налаштувань: розділи', () => {
  const settings: SettingsDto = {
    approvalMode: 'CONFIRM',
    confirmTimeoutMinutes: 15,
    signatoryPosition: 'Заступник директора з НР',
    signatoryName: 'Микола ПОЛІЩУК',
    collegeName: 'Вінницький технічний фаховий коледж',
    hoursPerPair: 2,
    showTeacherFullNames: false,
    changesHistoryDays: 7,
    activeBellProfileId: null,
    teacherMaxPairsPerDay: 4,
    version: 0,
  };

  it('кожен розділ зі змісту є у формі й названий своїм заголовком; застарілої статистики в підказці немає', () => {
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    for (const section of SETTINGS_SECTIONS) {
      const element = document.getElementById(section.id);
      expect(element, section.id).not.toBeNull();
      expect(screen.getByRole('region', { name: section.label })).toBe(element);
    }
    expect(screen.queryByText(/35 з 781/)).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: /^Найбільше пар на день у викладача/ })).toHaveAccessibleDescription(
      /мʼяке порушення «Рівномірні дні», а не заборона\.$/,
    );
  });
});
