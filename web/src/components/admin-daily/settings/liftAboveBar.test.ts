import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liftAboveBar } from './liftAboveBar';

function box(top: number, bottom: number): HTMLElement {
  const element = document.createElement('div');
  element.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
  document.body.append(element);
  return element;
}

describe('liftAboveBar', () => {
  let scrollBy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    scrollBy = vi.fn();
    window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('scrolls a field that ended up under the bar so it sits above it with a gap', () => {
    liftAboveBar(box(400, 440), box(420, 470));
    expect(scrollBy).toHaveBeenCalledWith({ top: 28, behavior: 'instant' });
  });

  it('leaves a field that is already above the bar alone, as Chromium places it', () => {
    liftAboveBar(box(300, 340), box(420, 470));
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('ignores focus inside the bar itself and a missing bar', () => {
    const bar = box(420, 470);
    const save = document.createElement('button');
    bar.append(save);
    liftAboveBar(save, bar);
    liftAboveBar(box(400, 440), null);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('does nothing when the field is gone by the next frame', () => {
    const field = box(400, 440);
    const bar = box(420, 470);
    vi.mocked(window.requestAnimationFrame).mockImplementation((callback) => {
      field.remove();
      callback(0);
      return 0;
    });
    liftAboveBar(field, bar);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
