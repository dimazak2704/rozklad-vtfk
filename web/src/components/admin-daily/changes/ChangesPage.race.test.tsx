/**
 * Рішення для кількох пар поспіль: поки зберігається перше, диспетчер уже обирає для наступної. Завершення запиту
 * прибирає вибір лише своєї пари, другого запиту для тієї самої пари не буває, а чужі відповіді нічого не підміняють.
 * Коли завершиться запит, вирішує тест (`holdCreates`), а не час.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, CreateChangeRequest, LessonOptionsDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { resetToasts } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import { apiPath, conflict, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useConfirmStore } from '@/stores/confirm';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

// понеділок, 9 листопада, 10:05 за Києвом: без рішення 3Ф (Крисак, 4 пара) і 2Ф та 2ОБ (Масловата, 7 і 8 пари)
const DAY = '2026-11-09';
const WAIT = { timeout: 10_000 };

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => {
  vi.useRealTimers();
  resetToasts();
  useConfirmStore.getState().settle(false);
});

interface HeldRequest {
  body: CreateChangeRequest;
  /** Без відповіді — запит іде далі, у звичайний мок. */
  release: (response?: Response) => void;
}

/** POST /admin/changes чекає, доки тест його відпустить. */
function holdCreates(): HeldRequest[] {
  const held: HeldRequest[] = [];
  server.use(
    http.post(apiPath('/admin/changes'), async ({ request }) => {
      const body = (await request.clone().json()) as CreateChangeRequest;
      return new Promise<Response | undefined>((resolve) => held.push({ body, release: resolve }));
    }),
  );
  return held;
}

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

function renderPage() {
  return renderWithProviders(
    <>
      <NextDay />
      <Address />
      <ChangesPage />
      <ConfirmDialogHost />
      <ToasterHost />
    </>,
    { route: `/admin/changes?date=${DAY}` },
  );
}

const absence = (surname: string) => screen.getAllByRole('button', { name: new RegExp(`^${surname}`) })[0] as HTMLElement;
const lesson = (group: string) => screen.getByRole('button', { name: new RegExp(`пара\\s*${group}`) });
const currentLesson = (group: string) => screen.getByRole('button', { name: new RegExp(`пара\\s*${group}`), current: true });
const options = () => within(screen.getByRole('list', { name: 'Варіанти' }));
const option = (name: RegExp) => options().getByRole('button', { name, pressed: undefined });
const chosen = (name: RegExp) => options().getByRole('button', { name, pressed: true });
const send = () => options().getByRole('button', { name: 'Надіслати прохання' });
const changesOf = async (group: string) =>
  (await api.get<ChangeDto[]>('/admin/changes', { date: DAY })).filter((c) => c.group.code === group && c.status !== 'CANCELLED');

const IKT = /^ІКТ — Вернигора/;

/** Надсилає прохання для 3Ф і, не чекаючи відповіді, обирає «ІКТ — Вернигора» для 2Ф. */
async function sendFirstAndChooseSecond(user: ReturnType<typeof userEvent.setup>, held: HeldRequest[]) {
  await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
  await user.click(await waitFor(send, WAIT));
  await waitFor(() => expect(held).toHaveLength(1), WAIT);
  await user.click(absence('Масловата'));
  await waitFor(() => expect(currentLesson('2Ф')).toBeInTheDocument(), WAIT);
  await user.click(await waitFor(() => option(IKT), WAIT));
  expect(chosen(IKT)).toBeInTheDocument();
}

describe('«Заміни»: рішення, поки зберігається попереднє', () => {
  it('A → B: завершення A не скидає вибір B, а B зберігається для своєї пари', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await sendFirstAndChooseSecond(user, held);

    held[0]?.release();
    expect(await screen.findByText(/^Запропоновано Харченко.* — 3Ф, 4 пара$/, undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(absence('Крисак')).toHaveAccessibleName(/усе вирішено|^((?!без рішення).)*$/), WAIT);

    expect(currentLesson('2Ф')).toBeInTheDocument();
    expect(chosen(IKT)).toBeInTheDocument();
    expect(send()).toBeEnabled();
    expect(held).toHaveLength(1);

    await user.click(send());
    await waitFor(() => expect(held).toHaveLength(2), WAIT);
    held[1]?.release();
    expect(await screen.findByText(/^Запропоновано Вернигора.* — 2Ф, 7 пара$/, undefined, WAIT)).toBeInTheDocument();
    const [created] = await changesOf('2Ф');
    expect(created?.new.teacher?.shortName).toBe('Вернигора');
    expect(created?.pairFrom).toBe(7);
    expect(await changesOf('3Ф')).toHaveLength(1);
  });

  it('друге рішення, поки перше в дорозі, чекає своєї черги з поясненням і йде саме для своєї пари', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await sendFirstAndChooseSecond(user, held);

    await user.click(send());
    expect(await options().findByText('Збережемо одразу після попереднього рішення: 3Ф, 4 пара.')).toBeInTheDocument();
    expect(held).toHaveLength(1);

    held[0]?.release();
    await waitFor(() => expect(held).toHaveLength(2), WAIT);
    expect(held.map(({ body }) => body.pairFrom)).toEqual([4, 7]);
    held[1]?.release();
    await waitFor(async () => expect(await changesOf('2Ф')).toHaveLength(1), WAIT);
    expect(await changesOf('3Ф')).toHaveLength(1);
  });

  it('A → B → A з новим вибором: поки A зберігається, другого запиту для неї немає; відмова лишає новий вибір, і він діє', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await sendFirstAndChooseSecond(user, held);

    await user.click(absence('Крисак'));
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    await user.click(await waitFor(() => option(/^Пари не буде/), WAIT));
    const cancelLesson = options().getByRole('button', { name: 'Застосувати' });
    expect(cancelLesson).toBeDisabled();
    expect(cancelLesson).toHaveAccessibleDescription('Для цієї пари вже зберігається інше рішення.');
    // Enter на обраному рядку теж нічого не надсилає
    chosen(/^Пари не буде/).focus();
    await user.keyboard('{Enter}');
    expect(held).toHaveLength(1);

    held[0]?.release(problem({ status: 503, detail: 'Сервіс тимчасово недоступний.' }));
    expect(await screen.findByText('Не вдалося застосувати варіант — 3Ф, 4 пара', undefined, WAIT)).toBeInTheDocument();
    expect(chosen(/^Пари не буде/)).toBeInTheDocument();
    await waitFor(() => expect(options().getByRole('button', { name: 'Застосувати' })).toBeEnabled(), WAIT);

    // і вибір для 2Ф теж на місці
    await user.click(absence('Масловата'));
    await waitFor(() => expect(currentLesson('2Ф')).toBeInTheDocument(), WAIT);
    await waitFor(() => expect(chosen(IKT)).toBeInTheDocument(), WAIT);
  });

  it('викладача вже зайняли (409): помилка називає пару A, а вибір і дія B лишаються', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await sendFirstAndChooseSecond(user, held);

    held[0]?.release(
      conflict('Не можна застосувати.', [
        { kind: 'TEACHER', severity: 'HARD', message: 'Харченко О. А. уже веде 4 пару в 2КІ1', groupCode: null, pair: 4 } as never,
      ]),
    );
    expect(await screen.findByText('Цей варіант уже недоступний — 3Ф, 4 пара', undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByText('Харченко О. А. уже веде 4 пару в 2КІ1')).toBeInTheDocument();
    expect(chosen(IKT)).toBeInTheDocument();
    expect(send()).toBeEnabled();
    expect(await changesOf('3Ф')).toHaveLength(0);
  });

  it('подвійний клік і Enter разом із кліком — один запит', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    const button = await waitFor(send, WAIT);
    act(() => {
      button.click();
      button.click();
    });
    await user.dblClick(button);
    chosen(/^Найкращий варіант/).focus();
    await user.keyboard('{Enter}{Enter}');
    await waitFor(() => expect(held).toHaveLength(1), WAIT);
    held[0]?.release();
    await waitFor(async () => expect(await changesOf('3Ф')).toHaveLength(1), WAIT);
    expect(held).toHaveLength(1);
  });

  it('список змін ще не оновився, а рішення вже видно: кнопки «Надіслати» для цієї пари немає', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    await user.click(await waitFor(send, WAIT));
    await waitFor(() => expect(held).toHaveLength(1), WAIT);

    // наступне читання змін і пар відсутніх не відповідає, доки тест не дозволить
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const wait = async () => {
      await gate;
    };
    server.use(http.get(apiPath('/admin/changes'), wait), http.get(apiPath('/admin/absences/*'), wait));
    held[0]?.release();
    try {
      expect(await screen.findByRole('button', { name: 'Нагадати' }, WAIT)).toBeEnabled();
      expect(currentLesson('3Ф')).toHaveTextContent('Чекає відповіді');
      expect(screen.queryByRole('button', { name: 'Надіслати прохання' })).not.toBeInTheDocument();
    } finally {
      open();
    }
  });

  it('скасування рішення однієї пари не скидає вибору для іншої', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    await user.click(await waitFor(() => option(/^Пари не буде/), WAIT));

    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let deletes = 0;
    server.use(
      http.delete(apiPath('/admin/changes/:id'), async () => {
        deletes += 1;
        await gate;
      }),
    );
    await user.click(lesson('1М'));
    await user.click(await screen.findByRole('button', { name: 'Ще дії з рішенням' }, WAIT));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }, WAIT));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Скасувати рішення?' }, WAIT)).getByRole('button', { name: 'Скасувати рішення' }));
    await waitFor(() => expect(deletes).toBe(1), WAIT);

    await user.click(lesson('3Ф'));
    expect(chosen(/^Пари не буде/)).toBeInTheDocument();
    open();
    expect(await screen.findByText(/^Рішення скасовано: 1М, 3 пара знову без рішення$/, undefined, WAIT)).toBeInTheDocument();
    expect(currentLesson('3Ф')).toBeInTheDocument();
    expect(chosen(/^Пари не буде/)).toBeInTheDocument();
    expect(deletes).toBe(1);
  });

  it('інша дата, поки A зберігається: завершення не повертає на стару пару і не чіпає нового дня', async () => {
    const user = userEvent.setup();
    const held = holdCreates();
    renderPage();
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    await user.click(await waitFor(send, WAIT));
    await waitFor(() => expect(held).toHaveLength(1), WAIT);

    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Адреса' })).not.toHaveTextContent('lesson='), WAIT);
    const address = screen.getByRole('status', { name: 'Адреса' }).textContent;
    expect(address).toContain('date=2026-11-10');
    held[0]?.release();
    // сповіщення називає пару, якої стосується, хоч на екрані вже інший день
    expect(await screen.findByText(/— 3Ф, 4 пара$/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Адреса' })).toHaveTextContent(address ?? '');
    expect(await changesOf('3Ф')).toHaveLength(1);
  });

  it('відповідь чи рішення іншої людини оновлюють список, а обраний варіант лишається; пару, яку вирішив колега, не підмінено наступною', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage();
    const refresh = () => act(() => queryClient.invalidateQueries({ queryKey: qk.admin.all }));
    await waitFor(() => expect(currentLesson('3Ф')).toBeInTheDocument(), WAIT);
    await user.click(await waitFor(() => option(/^Пари не буде/), WAIT));

    // викладач відповів на прохання для 1М
    const pending = (await changesOf('1М')).find((c) => c.status === 'PENDING_CONFIRMATION');
    await api.post(`/admin/changes/${pending?.id ?? ''}/confirm`);
    await refresh();
    await waitFor(() => expect(lesson('1М')).toHaveTextContent('Підтверджено'), WAIT);
    expect(currentLesson('3Ф')).toBeInTheDocument();
    expect(chosen(/^Пари не буде/)).toBeInTheDocument();

    // колега сам вирішив 3Ф: видно його рішення, а не варіанти сусідньої пари
    expect(await changesOf('3Ф')).toHaveLength(0);
    const url = new URLSearchParams(screen.getByRole('status', { name: 'Адреса' }).textContent ?? '');
    const { lesson: chosenLesson } = await api.get<LessonOptionsDto>(`/admin/lessons/${url.get('lesson') ?? ''}/options`);
    const colleague: CreateChangeRequest = {
      kind: 'CANCEL',
      date: DAY,
      pairFrom: chosenLesson.pair,
      groupId: chosenLesson.group.id,
      subgroup: chosenLesson.subgroup,
      originalLessonId: chosenLesson.id,
      reasonCode: 'ABSENT',
      absenceId: url.get('absence'),
    };
    await api.post('/admin/changes', colleague);
    await refresh();
    await waitFor(() => expect(currentLesson('3Ф')).toHaveTextContent('Пари не буде'), WAIT);
    expect(screen.queryByRole('list', { name: 'Варіанти' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Рішення щодо пари' })).toHaveTextContent('пари не буде');
  });
});
