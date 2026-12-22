/**
 * Адресна ціль «Замін» (посилання зі стрічки «Сьогодні», від колеги, «Назад»): відкривається саме та пара, а
 * якщо її вже немає — пояснення з дорогою до дня, без підміни чужою парою та її кнопкою дії.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ChangeDto, OrderDto, ScheduleDto } from '@/api/types';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';
import { changeHref } from '../model';

// понеділок, 9 листопада, 10:05 за Києвом — ранок з рев'ю: 4КІ2 (4 пара) чекає відповіді Паламарчука
const NOW = new Date('2026-11-09T08:05:00Z');
const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

async function pendingChange(group: string): Promise<ChangeDto> {
  const changes = await api.get<ChangeDto[]>('/admin/changes', { date: DAY });
  const found = changes.find((c) => c.group.code === group && c.status === 'PENDING_CONFIRMATION');
  if (!found) throw new Error(`Немає прохання для ${group}`);
  return found;
}

/** Перехід усередині застосунку, як «Назад» чи інше посилання: сторінка лишається змонтованою. */
function GoTo({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => void navigate(to)}>
      {label}
    </button>
  );
}

/** Як перемикач дня у верхній панелі: дата змінюється, решта адреси лишається. */
function NextDay() {
  const { setDate } = useWorkingDate();
  return (
    <button type="button" onClick={() => setDate('2026-11-10')}>
      Наступний день
    </button>
  );
}

function Address() {
  return <output aria-label="Адреса">{useLocation().search}</output>;
}

const lessonRow = (group: RegExp) => screen.getByRole('button', { name: group, current: true });

describe('адресна ціль «Замін»', () => {
  it('подія зі стрічки відкриває саму пару 4КІ2, а не першу проблему дня (3Ф)', async () => {
    const change = await pendingChange('4КІ2');
    renderWithProviders(<ChangesPage />, { route: changeHref(change) });

    await waitFor(() => expect(lessonRow(/4КІ2/)).toBeInTheDocument(), WAIT);
    expect(screen.getByRole('heading', { level: 3, name: '4КІ2, 4 пара' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /3Ф/, current: true })).not.toBeInTheDocument();
    // дія — над рішенням саме цієї пари
    expect(screen.getByRole('button', { name: 'Нагадати' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Надіслати прохання' })).not.toBeInTheDocument();
    // фокус — на обраній парі: з клавіатури видно, куди привело посилання
    await waitFor(() => expect(lessonRow(/4КІ2/)).toHaveFocus(), WAIT);
  });

  it('застаріле посилання: пояснення й дорога до дня, без рішення чужої пари', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}&lesson=no-such-lesson` });

    const notice = await screen.findByRole('status', { name: 'Цієї пари вже немає серед замін' }, WAIT);
    await waitFor(() => expect(notice).toHaveFocus(), WAIT);
    // відсутніх видно, але жодна пара не обрана й кнопок рішення немає
    expect(screen.getAllByRole('button', { name: /Крисак Л\.\sВ\./ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { current: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Варіанти' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Надіслати прохання' })).not.toBeInTheDocument();

    await user.click(within(notice).getByRole('button', { name: 'Показати цей день' }));
    // звичайний вхід: перша проблема дня, як і без посилання
    await waitFor(() => expect(lessonRow(/3Ф/)).toBeInTheDocument(), WAIT);
    expect(screen.queryByRole('status', { name: 'Цієї пари вже немає серед замін' })).not.toBeInTheDocument();
  });

  it('пари відсутніх не завантажилися: лише помилка з повтором, без «вже немає»; після повтору відкрито саму пару', async () => {
    const change = await pendingChange('4КІ2');
    let broken = true;
    server.use(http.get(apiPath('/admin/absences/:id/affected'), () => (broken ? problem({ status: 500, detail: 'Внутрішня помилка' }) : undefined)));
    const user = userEvent.setup();
    renderWithProviders(<ChangesPage />, { route: `/admin/changes?date=${DAY}&lesson=${change.originalLessonId ?? ''}` });

    const error = await screen.findByText(/Не вдалося завантажити пари відсутніх/, undefined, WAIT);
    expect(error).toBeInTheDocument();
    expect(screen.queryByText(/вже немає/)).not.toBeInTheDocument();
    broken = false;
    await user.click(screen.getAllByRole('button', { name: /Повторити|Спробувати/ })[0] as HTMLElement);
    await waitFor(() => expect(lessonRow(/4КІ2/)).toBeInTheDocument(), WAIT);
  });

  it('пара й чужа зміна в одній адресі: відкрито пару, про зміну сказано; звичне посилання — без застереження', async () => {
    const foreign = await pendingChange('1М');
    const own = await pendingChange('4КІ2');
    const outdated = 'Посилання застаріло: зміна з нього стосується іншої пари. Відкрито пару з посилання.';
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <GoTo to={changeHref(own)} label="Звичне посилання" />
        <ChangesPage />
      </>,
      { route: `/admin/changes?date=${DAY}&lesson=${own.originalLessonId ?? ''}&change=${foreign.id}` },
    );

    await waitFor(() => expect(lessonRow(/4КІ2/)).toBeInTheDocument(), WAIT);
    expect(await screen.findByText(outdated)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('heading', { level: 3, name: '4КІ2, 4 пара' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /1М/, current: true })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Звичне посилання' }));
    await waitFor(() => expect(screen.queryByText(outdated)).not.toBeInTheDocument(), WAIT);
    expect(lessonRow(/4КІ2/)).toBeInTheDocument();
  });

  it('скасована зміна, чиєї пари вже немає: показано саму зміну, чужу пару не відкрито', async () => {
    const change = await pendingChange('4КІ2');
    // відсутність Кренціна скасовано разом з її рішеннями — пари 4КІ2 більше немає серед пар відсутніх
    await api.delete(`/admin/absences/${change.absenceId ?? ''}`);
    renderWithProviders(<ChangesPage />, { route: changeHref(change) });

    // скасовано разом з відсутністю: так і кажемо, з самою зміною (група, пара, хто мав вести)
    const notice = await screen.findByRole('status', { name: 'Цю зміну вже скасовано' }, WAIT);
    expect(notice).toHaveTextContent(/4КІ2 · 4\s+пара/);
    expect(notice).toHaveTextContent(/Паламарчук/);
    expect(screen.queryByRole('button', { current: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Варіанти' })).not.toBeInTheDocument();
  });

  it('швидко A → B: заголовок, виділення й кнопка належать B, а дія A не блокує й не крутить кнопку B', async () => {
    const user = userEvent.setup();
    const a = await pendingChange('4КІ2');
    const b = await pendingChange('1М');
    // нагадування для A зависає в дорозі
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(apiPath('/admin/changes/:id/request-confirmation'), async () => {
        await gate;
      }),
    );
    try {
      renderWithProviders(
        <>
          <GoTo to={changeHref(b)} label="До B" />
          <ChangesPage />
        </>,
        { route: changeHref(a) },
      );
      await waitFor(() => expect(lessonRow(/4КІ2/)).toBeInTheDocument(), WAIT);
      await user.click(screen.getByRole('button', { name: 'Нагадати' }));
      await waitFor(() => expect(screen.getByRole('button', { name: /Нагадати/ })).toHaveAttribute('aria-busy', 'true'), WAIT);

      await user.click(screen.getByRole('button', { name: 'До B' }));
      await waitFor(() => expect(lessonRow(/1М/)).toBeInTheDocument(), WAIT);
      expect(screen.getByRole('heading', { level: 3, name: /^1М.*3 пара$/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /4КІ2/, current: true })).not.toBeInTheDocument();
      // кнопка B — своя: не вимкнена й не в стані «надсилаємо» через запит для A
      const remind = screen.getByRole('button', { name: 'Нагадати' });
      expect(remind).toBeEnabled();
      expect(remind).not.toHaveAttribute('aria-busy', 'true');
    } finally {
      release();
    }
  });

  it('інший день у верхній панелі: пару з адреси скинуто без «вже немає», відсутній, що триває, лишається', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <NextDay />
        <Address />
        <ChangesPage />
      </>,
      { route: `/admin/changes?date=${DAY}` },
    );
    // обираємо пару Крисак (відсутня 9–11 листопада) — в адресі пара й відсутній
    await user.click(await screen.findByRole('button', { name: /^12:10/ }, WAIT));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Адреса' })).toHaveTextContent(/lesson=.*absence=|absence=.*lesson=/), WAIT);
    const absence = new URLSearchParams(screen.getByRole('status', { name: 'Адреса' }).textContent ?? '').get('absence');

    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Адреса' })).not.toHaveTextContent('lesson='), WAIT);
    expect(new URLSearchParams(screen.getByRole('status', { name: 'Адреса' }).textContent ?? '').get('absence')).toBe(absence);
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    expect(screen.queryByRole('status', { name: /вже немає|скасовано/ })).not.toBeInTheDocument();
  });
});

describe('дата поза семестром', () => {
  it('пояснює, чому замін немає, і веде до найближчого навчального дня', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Address />
        <ChangesPage />
      </>,
      { route: '/admin/changes?date=2027-08-10' },
    );
    expect(await screen.findByText(/^Вівторок, 10\s+серпня — поза семестром, замін немає\.$/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Додати відсутність' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^До .*грудня$/ }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Адреса' })).toHaveTextContent('date=2026-12-'), WAIT);
    expect(screen.queryByText(/поза семестром/)).not.toBeInTheDocument();
  });
});

describe('стрічка «Останні дії» → рішення з виправлення', () => {
  it('відкриває рядок пари, яку воно змінило', async () => {
    const publish = async () => {
      const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
      await api.post(`/admin/orders/${draft.id}/publish`);
    };
    for (const change of await api.get<ChangeDto[]>('/admin/changes', { date: DAY })) {
      if (change.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${change.id}/confirm`);
    }
    await publish();
    const first = (await api.get<ChangeDto[]>('/admin/changes', { date: DAY })).find((c) => c.group.code === '1КІ2' && c.status === 'APPLIED');
    if (!first) throw new Error('Немає опублікованої заміни 1КІ2');
    const placed = (await api.get<ScheduleDto>(`/public/schedule/group/${first.group.id}`, { from: DAY, to: DAY })).days
      .flatMap((day) => day.lessons)
      .find((lesson) => lesson.changeId === first.id);
    const correction = await api.post<ChangeDto>('/admin/changes', {
      kind: 'CANCEL',
      date: DAY,
      groupId: first.group.id,
      pairFrom: first.pairFrom,
      originalLessonId: placed?.id,
      reasonCode: 'ABSENT',
    });
    await publish();
    expect(correction.originalLessonId).not.toBe(first.originalLessonId);

    renderWithProviders(<ChangesPage />, { route: changeHref(correction) });
    await waitFor(() => expect(lessonRow(/^09:40.*1КІ2/)).toHaveFocus(), WAIT);
    expect(screen.getByRole('region', { name: 'Рішення щодо пари' })).toHaveTextContent('пари не буде');
  });
});
