import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useClearOfToast } from './useClearOfToast';

function Action() {
  return (
    <div role="dialog" aria-label="Шторка">
      <button type="button" ref={useClearOfToast()}>
        Призначити
      </button>
    </div>
  );
}

const RESERVE = '--toast-reserve';
const scrollIntoView = vi.fn();
let bottom = 0;

beforeEach(() => {
  vi.stubGlobal('innerHeight', 900);
  vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, bottom - 40, 170, 40));
  HTMLButtonElement.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  document.documentElement.style.removeProperty(RESERVE);
  Reflect.deleteProperty(HTMLButtonElement.prototype, 'scrollIntoView');
  scrollIntoView.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('сповіщення лягло на кнопку — прокручуємо до неї; не лягло — не чіпаємо', async () => {
  bottom = 700;
  render(<Action />);
  document.documentElement.style.setProperty(RESERVE, '106px');
  await Promise.resolve();
  expect(scrollIntoView).not.toHaveBeenCalled();

  // шторка виїхала — кнопка опинилася під сповіщенням, що вже висіло
  bottom = 860;
  screen.getByRole('dialog').dispatchEvent(new Event('animationend'));
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });

  document.documentElement.style.setProperty(RESERVE, '120px');
  await Promise.resolve();
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
});

it('кнопки вже немає — нічого не слухаємо', async () => {
  bottom = 860;
  const { unmount } = render(<Action />);
  unmount();
  document.documentElement.style.setProperty(RESERVE, '106px');
  await Promise.resolve();
  expect(scrollIntoView).not.toHaveBeenCalled();
});
