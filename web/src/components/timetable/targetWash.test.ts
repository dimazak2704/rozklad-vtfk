/**
 * Підказка «де я» після переходу: тонування стартує, лише коли ціль перестала рухатись, згасає саме,
 * не нашаровується на інше виділення й зовсім вимкнене для тих, хто просив менше руху.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WASH_ATTRIBUTE, WASH_MS, washWhenSettled } from './targetWash';

function target(): { element: HTMLElement; moveTo: (top: number) => void } {
  const element = document.createElement('button');
  document.body.append(element);
  let top = 0;
  element.getBoundingClientRect = () => ({ top, left: 0, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) });
  return { element, moveTo: (next) => (top = next) };
}

function reducedMotion(reduce: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] });
  reducedMotion(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('washWhenSettled', () => {
  it('чекає кінця прокрутки: поки ціль рухається, тонування немає', () => {
    const { element, moveTo } = target();
    washWhenSettled(element);
    for (let frame = 1; frame <= 10; frame += 1) {
      moveTo(frame * 40);
      vi.advanceTimersToNextFrame();
      expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(false);
    }
    vi.advanceTimersByTime(16 * 4);
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(true);
  });

  it('згасає саме: атрибут знімається після animationend і не лишається назавжди без нього', () => {
    const { element } = target();
    washWhenSettled(element);
    vi.advanceTimersByTime(16 * 5);
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(true);
    element.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'target-wash' }));
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(false);

    const hidden = target().element;
    washWhenSettled(hidden);
    vi.advanceTimersByTime(16 * 5);
    expect(hidden.hasAttribute(WASH_ATTRIBUTE)).toBe(true);
    vi.advanceTimersByTime(WASH_MS + 300);
    expect(hidden.hasAttribute(WASH_ATTRIBUTE)).toBe(false);
  });

  it('без вподобання руху нічого не тонує: зміну показують фокус, вибір і текст', () => {
    reducedMotion(true);
    const { element } = target();
    washWhenSettled(element);
    vi.advanceTimersByTime(2000);
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(false);
  });

  it('не нашаровується: друга підказка на ту саму ціль, поки триває перша, нічого не додає', () => {
    const { element } = target();
    washWhenSettled(element);
    vi.advanceTimersByTime(16 * 5);
    const setAttribute = vi.spyOn(element, 'setAttribute');
    washWhenSettled(element);
    vi.advanceTimersByTime(16 * 5);
    expect(setAttribute).not.toHaveBeenCalled();
  });

  it('скасований до кінця прокрутки (новий перехід) — не тонує стару ціль', () => {
    const { element } = target();
    const cancel = washWhenSettled(element);
    vi.advanceTimersToNextFrame();
    cancel();
    vi.advanceTimersByTime(2000);
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(false);
  });

  it('ціль зникла з DOM, поки чекали, — тихо нічого', () => {
    const { element } = target();
    washWhenSettled(element);
    element.remove();
    vi.advanceTimersByTime(2000);
    expect(element.hasAttribute(WASH_ATTRIBUTE)).toBe(false);
  });
});
