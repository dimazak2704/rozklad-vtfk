import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useFocusRescue } from './useFocusRescue';

/** Як колонка рішення: «Надіслати прохання» зникає, на її місці — картка рішення. */
function Panel() {
  const [decided, setDecided] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLElement>(null);
  useFocusRescue(root, heading);
  return (
    <>
      <button type="button">Поза колонкою</button>
      <div ref={root}>
        <header ref={heading} tabIndex={-1}>
          3Ф, 4 пара
        </header>
        {decided ? <p>Чекає відповіді</p> : <button type="button" onClick={() => setDecided(true)}>Надіслати прохання</button>}
        <button type="button" onClick={() => setDecided(false)}>Скинути</button>
      </div>
    </>
  );
}

describe('useFocusRescue', () => {
  it('натиснута кнопка зникла — фокус на шапці тієї ж пари, а не на body', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    screen.getByRole('button', { name: 'Надіслати прохання' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Чекає відповіді')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('3Ф, 4 пара')).toHaveFocus());
  });

  it('людина сама прибрала фокус (клік повз) — живе оновлення не тягне його назад', async () => {
    render(<Panel />);
    const send = screen.getByRole('button', { name: 'Надіслати прохання' });
    send.focus();
    // клік по порожньому місці: фокус на body, кнопка лишається на місці
    send.blur();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // тепер кнопка зникає (рішення прийшло наживо) — фокус лишається там, де його лишила людина
    send.click();
    expect(await screen.findByText('Чекає відповіді')).toBeInTheDocument();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.body).toHaveFocus();
  });

  it('кнопку з фокусом вимкнули на час запиту («Підтвердити за викладача») — фокус на шапці, а не на body', async () => {
    render(<Panel />);
    const reset = screen.getByRole('button', { name: 'Скинути' });
    reset.focus();
    // браузер знімає фокус з вимкненої кнопки: focusout без relatedTarget, а сама кнопка лишається в DOM
    reset.setAttribute('disabled', '');
    reset.blur();
    await waitFor(() => expect(screen.getByText('3Ф, 4 пара')).toHaveFocus());
  });
});
