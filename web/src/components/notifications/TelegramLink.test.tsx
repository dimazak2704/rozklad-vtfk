import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@/components/ui';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { setMockTelegram } from '@/mocks/features';
import { redeemMockStudentCode, setMockTelegramAudience } from '@/mocks/handlers/my-telegram';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { TelegramLink } from './TelegramLink';

const WAIT = { timeout: 10_000 };

function renderStudent() {
  return renderWithProviders(
    <>
      <TelegramLink audience="STUDENT" allowUnlink />
      <ConfirmDialogHost />
    </>,
  );
}

beforeEach(() => {
  setMockTelegram(true);
  setMockTelegramAudience('STUDENT');
});
afterEach(() => vi.restoreAllMocks());

describe('Telegram студента', () => {
  it('не підключено: запрошення з ботом сервера, одноразове посилання з QR і «Відкрити Telegram»', async () => {
    const user = userEvent.setup();
    renderStudent();
    expect(await screen.findByText(/Підключіть бота @scheduler_vtfk_bot: нові оцінки, пропуски й заміни/, {}, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Підключити Telegram' }));
    const open = await screen.findByRole('link', { name: /Відкрити Telegram/ }, WAIT);
    expect(open).toHaveAttribute('href', expect.stringMatching(/^https:\/\/t\.me\/scheduler_vtfk_bot\?start=[A-Z2-9]{8}$/));
    expect(screen.getByRole('img', { name: 'QR-код для підключення бота' })).toBeInTheDocument();
    expect(screen.getByText(/діє ще/)).toHaveTextContent(/діє ще 1[56]\s?хв/);
  });

  it('після «Start» у боті рядок сам стає «привʼязано» (опитування), з рухом появи', async () => {
    const user = userEvent.setup();
    renderStudent();
    await user.click(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT));
    await screen.findByRole('link', { name: /Відкрити Telegram/ }, WAIT);
    expect(redeemMockStudentCode()).toBe(true);
    // поки посилання відкрите, стан питається кожні 5 с
    const status = await screen.findByRole('status', {}, { timeout: 8_000 });
    expect(status).toHaveTextContent(/Telegram привʼязано: .+ \(@student_demo\)/);
    expect(status).toHaveTextContent('Оцінки, пропуски й заміни приходять в особистий чат з ботом.');
    expect(status).toHaveClass('anim-word-in');
    expect(screen.queryByRole('link', { name: /Відкрити Telegram/ })).not.toBeInTheDocument();
  }, 15_000);

  it('уже привʼязаний при відкритті — стан без руху й «Відвʼязати» з поясненням для студента', async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(notify, 'success');
    // привʼязка зʼявилась ще до цього показу
    await fetch(apiPath('/notify/bindings/me/codes'), { method: 'POST', body: '{}' });
    redeemMockStudentCode();
    renderStudent();
    const status = await screen.findByRole('status', {}, WAIT);
    expect(status).not.toHaveClass('anim-word-in');
    await user.click(screen.getByRole('button', { name: 'Відвʼязати' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Бот більше не надсилатиме вам оцінки й заміни. У кабінеті все лишиться.');
    await user.click(within(dialog).getByRole('button', { name: 'Відвʼязати' }));
    expect(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT)).toBeInTheDocument();
    expect(success).toHaveBeenCalledWith('Telegram відвʼязано', expect.anything());
  });

  it('обліковий запис не повʼязаний зі студентом (422) — пояснення сервера замість кнопки', async () => {
    server.use(
      http.get(apiPath('/notify/bindings/me'), () =>
        problem({ status: 422, code: 'student-not-linked', detail: 'Ваш обліковий запис не повʼязаний зі студентом. Зверніться до куратора.' }),
      ),
    );
    renderStudent();
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Ваш обліковий запис не повʼязаний зі студентом. Зверніться до куратора.');
    expect(screen.queryByRole('button', { name: 'Підключити Telegram' })).not.toBeInTheDocument();
  });

  it('студент поза групою (422 student-not-enrolled на код) — пояснення в картці, без тосту', async () => {
    const failed = vi.spyOn(notify, 'error');
    server.use(
      http.post(apiPath('/notify/bindings/me/codes'), () =>
        problem({ status: 422, code: 'student-not-enrolled', detail: 'Підключити Telegram можна, коли ви навчаєтеся в групі.' }),
      ),
    );
    const user = userEvent.setup();
    renderStudent();
    await user.click(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT));
    expect(await screen.findByRole('alert', {}, WAIT)).toHaveTextContent('Підключити Telegram можна, коли ви навчаєтеся в групі.');
    expect(failed).not.toHaveBeenCalled();
  });

  it('бот вимкнено на сервері (409) — тост з причиною, кнопка лишається', async () => {
    setMockTelegram(false);
    const failed = vi.spyOn(notify, 'error');
    const user = userEvent.setup();
    renderStudent();
    await user.click(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT));
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.anything(), 'Не вдалося отримати посилання для Telegram'));
    expect(screen.getByRole('button', { name: 'Підключити Telegram' })).toBeInTheDocument();
  });

  it('збій перевірки стану — помилка з «Спробувати ще раз»', async () => {
    server.use(http.get(apiPath('/notify/bindings/me'), () => problem({ status: 503, slug: 'unavailable', detail: 'Сервіс недоступний.' })));
    renderStudent();
    expect(await screen.findByText(/Не вдалося перевірити привʼязку Telegram/, {}, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати ще раз/ })).toBeInTheDocument();
  });

  it('прострочене посилання — «Нове посилання»', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(apiPath('/notify/bindings/me/codes'), () =>
        HttpResponse.json({
          code: 'ABCD-EFGH',
          deepLink: 'https://t.me/scheduler_vtfk_bot?start=ABCDEFGH',
          expiresAt: new Date(Date.now() - 1_000).toISOString(),
          type: 'STUDENT',
          label: 'Студент',
          groupLink: null,
          command: null,
        }),
      ),
    );
    renderStudent();
    await user.click(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT));
    expect(await screen.findByRole('button', { name: 'Нове посилання' }, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Посилання прострочене — отримайте нове.')).toBeInTheDocument();
  });

  it('студент просить код для себе: тіло без чужих id', async () => {
    const bodies: unknown[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/notify/bindings/me/codes')) void request.clone().json().then((b) => bodies.push(b));
    });
    const user = userEvent.setup();
    renderStudent();
    await user.click(await screen.findByRole('button', { name: 'Підключити Telegram' }, WAIT));
    await screen.findByRole('link', { name: /Відкрити Telegram/ }, WAIT);
    await act(async () => {
      await Promise.resolve();
    });
    expect(bodies).toEqual([{}]);
    server.events.removeAllListeners();
  });
});
