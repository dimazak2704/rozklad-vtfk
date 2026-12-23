import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Meta from '@/api/meta';
import { ApiError } from '@/api/errors';
import type { ChangeDto, MailObstacle } from '@/api/types';
import { ROOMS } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import type { LessonState } from '../model';
import { DecisionCard } from './DecisionCard';

const SUBSTITUTE = { id: 't-sub', shortName: 'Михальчук О.', displayName: 'Михальчук' };

// типово бот працює й замінник привʼязав Telegram: прохання доходить, тож «Нагадати» має сенс — поки пара не минула;
// окремі тести вимикають бота (курсова), забирають привʼязку або кажуть, чому не дійде лист (`null` — дійде)
const setup = vi.hoisted((): { telegram: boolean | undefined; bound: boolean; obstacle: MailObstacle | null | undefined } => ({
  telegram: true,
  bound: true,
  obstacle: null,
}));
const askReach = vi.hoisted(() => vi.fn());
const updateChange = vi.hoisted(() => vi.fn());
vi.mock('@/api/meta', async (importOriginal) => ({
  ...(await importOriginal<typeof Meta>()),
  useTelegramStatus: () => setup.telegram,
}));
vi.mock('@/api/telegram', () => ({
  useBindings: () => ({ data: setup.bound ? [{ type: 'TEACHER', teacherId: 't-sub' }] : [] }),
  useBotStatus: () => ({ data: { connected: true } }),
}));
vi.mock('@/api/email', () => ({
  useTeacherMailReach: (teacherId: string, mode: string, { enabled }: { enabled: boolean }) => {
    if (enabled) askReach(teacherId, mode);
    return { data: enabled && setup.obstacle !== undefined ? { teacherId, reached: setup.obstacle === null, obstacle: setup.obstacle } : undefined };
  },
}));
vi.mock('@/api/admin-daily', () => ({ useUpdateChange: () => ({ isPending: false, mutateAsync: updateChange }) }));

const discipline = { id: 'd-1', shortName: 'КМ', name: 'Комп’ютерні мережі', color: null };

function change(patch: Partial<ChangeDto>): ChangeDto {
  return {
    id: 'c-1',
    kind: 'REPLACE_TEACHER',
    status: 'PENDING_CONFIRMATION',
    date: '2026-11-09',
    pairFrom: 3,
    pairTo: 3,
    group: { id: 'g', code: '4КІ1', course: 4 },
    subgroup: 0,
    original: { discipline, teacher: { id: 't-abs', shortName: 'Колесник А.І.', displayName: 'Колесник' }, room: null },
    new: { discipline, teacher: SUBSTITUTE, room: null },
    reasonCode: 'ABSENT',
    reasonText: null,
    absenceId: 'a-1',
    confirmDeadline: '2026-11-09T09:00:00Z',
    respondedAt: null,
    orderId: null,
    approvalMode: 'CONFIRM',
    originalLessonId: 'l-1',
    swapLessonId: null,
    swapFromPair: null,
    printedReason: 'Відп.',
    responseComment: null,
    remindedAt: null,
    createdBy: 'admin',
    createdAt: '2026-11-09T06:00:00Z',
    version: 1,
    history: [],
    ...patch,
  };
}

function renderCard(
  props: Pick<ComponentProps<typeof DecisionCard>, 'change' | 'replaced' | 'later' | 'returned'> & { state: LessonState; onRevise?: () => void },
) {
  return renderWithProviders(
    <DecisionCard lessonEndsAt="12:20" busy={null} onResend={vi.fn()} onConfirm={vi.fn()} onCancel={vi.fn()} onRevise={vi.fn()} {...props} />,
  );
}

// 3 пара 11:00–12:20 за Києвом (UTC+2 у листопаді): кінець — 10:20Z
const DURING = new Date('2026-11-09T09:30:00Z');
const AFTER = new Date('2026-11-09T10:20:00Z');
/** Строк відповіді ще не минув о DURING. */
const IN_TIME = '2026-11-09T10:00:00Z';

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => {
  vi.useRealTimers();
  setup.telegram = true;
  setup.bound = true;
  setup.obstacle = null;
  askReach.mockClear();
});

describe('DecisionCard: зняту пару вже повернули', () => {
  const nothing = { discipline: null, teacher: null, room: null };
  const removed = change({ kind: 'CANCEL', status: 'APPLIED', new: nothing, orderId: 'o-1' });
  const back = change({ id: 'c-back', kind: 'ADDITIONAL', status: 'APPLIED', originalLessonId: null, original: nothing });

  it('картка каже, чим її повернули, і вдруге повертати не пропонує', () => {
    renderCard({ change: removed, state: 'applied', returned: back });
    expect(screen.getByText('Пару повернуто додатковою: КМ · Михальчук О.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Повернути пару' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити розпорядження' })).toBeInTheDocument();
  });

  it('повернення ще не опубліковане — каже, що воно піде у виправлення', () => {
    renderCard({ change: removed, state: 'applied', returned: { ...back, status: 'CONFIRMED' } });
    expect(screen.getByText('Пару повертаємо додатковою, вона піде у виправлення: КМ · Михальчук О.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Повернути пару' })).not.toBeInTheDocument();
  });

  it('не повернули — повернути можна', () => {
    renderCard({ change: removed, state: 'applied' });
    expect(screen.getByRole('button', { name: 'Повернути пару' })).toBeInTheDocument();
  });
});

describe('DecisionCard без бота (курсова): прохання — у кабінеті й листом', () => {
  beforeEach(() => {
    setup.telegram = false;
    // привʼязок немає ні в кого — без бота це не означає «прохання не надіслано»
    setup.bound = false;
  });

  it('очікування: чекаємо відповіді в кабінеті, нагадати можна, про Telegram ані слова', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Чекаємо відповіді в кабінеті — /);
    expect(screen.getByRole('button', { name: 'Нагадати' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Підтвердити за викладача' })).toBeInTheDocument();
    expect(screen.queryByText(/не надіслано|Telegram/)).not.toBeInTheDocument();
  });

  const assigned = change({ status: 'CONFIRMED', approvalMode: 'NOTIFY', confirmDeadline: null });

  // сервер знає лише, чи дійде лист зараз: заміну могли призначити ще до появи адреси, тож лист про неї не обіцяємо
  it('«Призначити й повідомити» без відповіді: викладач бачить заміну в кабінеті, листа не обіцяємо', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: assigned, state: 'confirmed' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Михальчук О\. бачить заміну в кабінеті\.$/);
    expect(askReach).toHaveBeenCalledWith('t-sub', 'NOTIFY');
  });

  it('викладач відповів: тими самими словами, що й на його кнопці «Підтверджую»', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: { ...assigned, teacherAnswer: 'CONFIRM', respondedAt: '2026-11-09T09:20:00Z' }, state: 'confirmed' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Викладач підтвердив о 11:20\.$/);
  });

  it('без облікового запису ні листа, ні кабінету: повідомити має диспетчер', () => {
    setup.obstacle = 'NO_ACCOUNT';
    vi.setSystemTime(DURING);
    const { unmount } = renderCard({ change: assigned, state: 'confirmed' });
    expect(screen.getByRole('alert')).toHaveTextContent('Михальчук О. не має облікового запису й листа не отримає — повідомте про заміну самі.');
    expect(screen.queryByText(/отримує лист|в кабінеті/)).not.toBeInTheDocument();
    unmount();

    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    expect(askReach).toHaveBeenLastCalledWith('t-sub', 'CONFIRM');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Михальчук О. не має облікового запису, тож прохання не надіслано. Домовтеся телефоном і підтвердьте за викладача.',
    );
    // нагадувати нікому: лишається домовитися й підтвердити самим
    expect(screen.queryByRole('button', { name: 'Нагадати' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Підтвердити за викладача' })).toBeEnabled();
  });

  it.each([
    ['NO_ADDRESS', 'в обліковому записі немає e-mail'],
    ['UNVERIFIED', 'адресу пошти не підтверджено'],
    ['OPTED_OUT', 'листи про заміни вимкнено'],
    ['MAIL_OFF', 'сайт зараз не надсилає листів'],
  ] as const)('лист не дійде (%s): заміна видна лише в кабінеті, і сказано чому', (obstacle, why) => {
    setup.obstacle = obstacle;
    vi.setSystemTime(DURING);
    const { unmount } = renderCard({ change: assigned, state: 'confirmed' });
    expect(screen.getByRole('alert')).toHaveTextContent(`Михальчук О. бачить заміну лише в кабінеті: ${why}. Повідомте про неї самі.`);
    unmount();
    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    expect(screen.getByRole('alert')).toHaveTextContent(`Михальчук О. бачить прохання лише в кабінеті: ${why}.`);
    expect(screen.queryByRole('button', { name: 'Нагадати' })).not.toBeInTheDocument();
  });

  it('чи дійде лист, ще невідомо: нічого не обіцяємо', () => {
    setup.obstacle = undefined;
    vi.setSystemTime(DURING);
    renderCard({ change: assigned, state: 'confirmed' });
    expect(screen.getByRole('status')).toHaveTextContent('Відповіді від викладача ще немає.');
    expect(screen.queryByText(/лист|кабінеті/)).not.toBeInTheDocument();
  });

  it('пара вже минула: повідомляти нікого не просимо', () => {
    setup.obstacle = 'NO_ACCOUNT';
    vi.setSystemTime(AFTER);
    renderCard({ change: { ...assigned, status: 'APPLIED', orderId: 'o-36' }, state: 'applied' });
    expect(screen.getByText('У розпорядженні')).toBeInTheDocument();
    expect(screen.queryByText(/повідомте|облікового запису|отримує/)).not.toBeInTheDocument();
  });

  it('поки не відомо, чи є бот, канал не називаємо', () => {
    setup.telegram = undefined;
    vi.setSystemTime(DURING);
    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Чекаємо відповіді — /);
    expect(screen.queryByText(/Telegram|кабінеті/)).not.toBeInTheDocument();
  });
});

describe('DecisionCard: рішення, з яким пари нікому провести', () => {
  const card = (patch: Partial<ChangeDto>, state: 'teacherKept' | 'substituteAbsent', absentSubstitute: ChangeDto['new']['teacher'] = null) => {
    vi.setSystemTime(DURING);
    const onCancel = vi.fn();
    renderWithProviders(
      <DecisionCard
        change={change({ confirmDeadline: IN_TIME, ...patch })}
        state={state}
        absentSubstitute={absentSubstitute}
        lessonEndsAt="12:20"
        busy={null}
        onResend={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={onCancel}
        onRevise={vi.fn()}
      />,
    );
    return onCancel;
  };

  it('змінено лише аудиторію: пояснення й одна дія — скасувати її, без підтвердження за викладача', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onCancel = card({ kind: 'ROOM_CHANGE', status: 'CONFIRMED', new: { discipline: null, teacher: null, room: { id: 'r', name: '304', type: 'CLASSROOM' } } }, 'teacherKept');
    expect(screen.getByText('Без викладача')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Змінено лише аудиторію, а Колесник А. І. відсутній. Скасуйте заміну аудиторії, щоб обрати рішення для пари.',
    );
    expect(screen.queryByRole('button', { name: /Підтвердити|Нагадати/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Скасувати заміну аудиторії' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('іншу дисципліну веде сам відсутній: теж спершу скасувати', () => {
    card({ kind: 'REPLACE_DISCIPLINE', new: { discipline, teacher: { id: 't-abs', shortName: 'Колесник А.І.', displayName: 'Колесник' }, room: null } }, 'teacherKept');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'За цим рішенням пару веде Колесник А. І., а цього викладача не буде. Скасуйте рішення й оберіть інше.',
    );
    expect(screen.getByRole('button', { name: 'Скасувати рішення' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Підтвердити|Нагадати/ })).not.toBeInTheDocument();
  });

  it('замінник відсутній: названо саме того, кого не буде, і єдина дія — скасувати: правку причини core відхилить', () => {
    const second = { id: 't-2', shortName: 'Можаровська Л.', displayName: 'Можаровська' };
    const secondSubgroup = { discipline, teacher: second, room: null };
    card({ secondSubgroup }, 'substituteAbsent', second);
    expect(screen.getByRole('alert')).toHaveTextContent('Можаровська Л. теж відсутній на цій парі. Скасуйте рішення й оберіть інше.');
    expect(screen.queryByRole('button', { name: /Підтвердити|Нагадати/ })).not.toBeInTheDocument();
    // «⋯» тримало б лише «Змінити причину», а такої правки core не прийме (409)
    expect(screen.queryByRole('button', { name: 'Ще дії з рішенням' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Скасувати рішення' })).toBeInTheDocument();
  });

  it('пару поділено на двох, хто саме відсутній — невідомо', () => {
    card({ secondSubgroup: { discipline, teacher: { id: 't-2', shortName: 'Можаровська Л.', displayName: 'Можаровська' }, room: null } }, 'substituteAbsent');
    expect(screen.getByRole('alert')).toHaveTextContent('Один із двох замінників теж відсутній на цій парі. Скасуйте рішення й оберіть інше.');
  });
});

describe('DecisionCard: правку рішення відхилено', () => {
  it('показано, що саме заважає, а не лише загальне речення', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.setSystemTime(DURING);
    updateChange.mockRejectedValueOnce(
      new ApiError({
        status: 409,
        detail: 'Зміна створює конфлікти в розкладі',
        conflicts: [
          { kind: 'ROOM', severity: 'HARD', message: 'Аудиторія 304 зайнята на 3 парі: група 4КІ2', lessonIds: [], date: '2026-11-09', pair: 3 },
          { kind: 'UNAVAILABLE', severity: 'HARD', message: 'Михальчук О. відсутній 09.11.2026 на 3 парі.', lessonIds: [], date: '2026-11-09', pair: 3 },
        ],
      }),
    );
    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити причину' }));
    await user.click(await screen.findByRole('button', { name: /^Зберегти/ }));
    await waitFor(() => expect(updateChange).toHaveBeenCalled());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Зміна створює конфлікти в розкладі. Аудиторія 304 зайнята на 3 парі: група 4КІ2. Михальчук О. відсутній 09.11.2026 на 3 парі.',
    );
  });
});

describe('DecisionCard: інша аудиторія для вже ухваленого рішення', () => {
  const free = ROOMS.find((room) => room.name === '208') as (typeof ROOMS)[number];

  async function pickRoom() {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    updateChange.mockReset();
    vi.setSystemTime(DURING);
    renderCard({ change: change({ status: 'CONFIRMED' }), state: 'confirmed' });
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити аудиторію' }));
    const field = await screen.findByRole('combobox', { name: 'Нова аудиторія' });
    await waitFor(() => expect(field).toBeEnabled());
    await user.click(field);
    await user.click(await screen.findByRole('option', { name: /208/ }, { timeout: 5_000 }));
    return user;
  }

  it('зберігає лише нову аудиторію: причина й версія ті самі', async () => {
    const user = await pickRoom();
    updateChange.mockResolvedValueOnce({});
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(updateChange).toHaveBeenCalledWith({ id: 'c-1', body: { newRoomId: free.id, reasonCode: 'ABSENT', reasonText: null, version: 1 } });
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Нова аудиторія' })).not.toBeInTheDocument());
  });

  it('аудиторія замала: сервер попереджає, і зберегти можна все одно', async () => {
    const user = await pickRoom();
    const message = 'Аудиторія 208 розрахована на 10 місць, а в групі 4КІ1 — 25 студентів';
    updateChange.mockRejectedValueOnce(
      new ApiError({ status: 409, detail: 'Є попередження', conflicts: [{ kind: 'CAPACITY', severity: 'SOFT', message, lessonIds: [], date: '2026-11-09', pair: 3 }] }),
    );
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
    updateChange.mockResolvedValueOnce({});
    await user.click(screen.getByRole('button', { name: 'Зберегти все одно' }));
    expect(updateChange).toHaveBeenLastCalledWith({ id: 'c-1', body: expect.objectContaining({ newRoomId: free.id, acceptWarnings: true }) });
  });

  it('аудиторія, яку це рішення вже займає (іншої підгрупи після обʼєднання), — не «зайнята»', async () => {
    const [held, busy, vacant] = ROOMS.filter((room) => room.active).slice(-3) as [(typeof ROOMS)[number], (typeof ROOMS)[number], (typeof ROOMS)[number]];
    server.use(http.get(apiPath('/public/rooms/free'), () => HttpResponse.json({ rooms: [vacant] })));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.setSystemTime(DURING);
    renderCard({ change: change({ kind: 'MERGE_SUBGROUPS', status: 'CONFIRMED', new: { discipline, teacher: SUBSTITUTE, room: held } }), state: 'confirmed' });
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити аудиторію' }));
    await user.click(await screen.findByRole('combobox', { name: 'Нова аудиторія' }));
    expect(await screen.findByRole('option', { name: new RegExp(`${busy.name}.*зайнята`) }, { timeout: 5_000 })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: new RegExp(`${held.name}(?!.*зайнята)`) })).toBeInTheDocument();
  });

  it('пари не буде — аудиторії теж', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.setSystemTime(DURING);
    renderCard({ change: change({ kind: 'CANCEL', status: 'CONFIRMED', new: { discipline: null, teacher: null, room: null } }), state: 'cancelled' });
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    expect(await screen.findByRole('menuitem', { name: 'Змінити причину' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Змінити аудиторію' })).not.toBeInTheDocument();
  });
});

describe('DecisionCard з ботом (диплом)', () => {
  it('замінник без Telegram: прохання не надіслано, домовляються телефоном', () => {
    setup.bound = false;
    vi.setSystemTime(DURING);
    renderCard({ change: change({}), state: 'pending' });
    expect(screen.getByRole('alert')).toHaveTextContent('Михальчук О. не підключив Telegram, тож прохання не надіслано.');
    expect(screen.queryByRole('button', { name: /Нагадати/ })).not.toBeInTheDocument();
  });

  it('прохання дійшло: чекаємо відповіді в Telegram', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: change({ confirmDeadline: IN_TIME }), state: 'pending' });
    expect(screen.getByRole('status')).toHaveTextContent(/^Чекаємо відповіді в Telegram — /);
  });
});

describe('DecisionCard: пара вже минула', () => {
  it('очікування до кінця пари: можна нагадати й підтвердити', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: change({}), state: 'pending' });
    expect(screen.getByRole('button', { name: 'Нагадати в Telegram' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Підтвердити за викладача' })).toBeInTheDocument();
  });

  it('очікування після кінця пари: без «Нагадати» (core: 422 CHANGE_LESSON_OVER), «Підтвердити» лишається головною дією', () => {
    vi.setSystemTime(AFTER);
    renderCard({ change: change({}), state: 'pending' });
    expect(screen.queryByRole('button', { name: 'Нагадати в Telegram' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Підтвердити за викладача' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Пара минула без відповіді. Підтвердіть, лише якщо її провели.');
    expect(screen.queryByText(/Нагадайте/)).not.toBeInTheDocument();
  });

  it('відмова до кінця пари: можна надіслати прохання ще раз', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: change({ status: 'DECLINED', confirmDeadline: null }), state: 'declined' });
    expect(screen.getByRole('button', { name: 'Надіслати прохання ще раз' })).toBeInTheDocument();
  });

  it('відмова на минулу пару (й давніший день): не просимо ще раз, а пропонуємо позначити, що було', () => {
    vi.setSystemTime(AFTER);
    const { unmount } = renderCard({ change: change({ status: 'DECLINED', confirmDeadline: null }), state: 'declined' });
    expect(screen.queryByRole('button', { name: 'Надіслати прохання ще раз' })).not.toBeInTheDocument();
    expect(screen.getByText('Відмова')).toBeInTheDocument();
    expect(screen.queryByText(/надішліть прохання ще раз/)).not.toBeInTheDocument();
    unmount();

    vi.setSystemTime(new Date('2026-11-10T06:00:00Z'));
    renderCard({ change: change({ status: 'DECLINED', confirmDeadline: null }), state: 'declined' });
    expect(screen.queryByRole('button', { name: 'Надіслати прохання ще раз' })).not.toBeInTheDocument();
  });
});

describe('DecisionCard: відмова', () => {
  afterEach(() => vi.useRealTimers());

  it('причина розпорядження підписана як така, а слова викладача — окремим рядком', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(DURING);
    renderCard({
      change: change({ status: 'DECLINED', reasonCode: 'MUTUAL', printedReason: 'Зв.зам.', responseComment: 'Не встигаю' }),
      state: 'declined',
    });
    expect(screen.getByText(/^Причина в розпорядженні:/)).toHaveTextContent('Причина в розпорядженні: взаємна заміна');
    expect(screen.queryByText(/^Причина:/)).not.toBeInTheDocument();
    expect(screen.getByText(/«Не встигаю»/)).toHaveTextContent(/^Михальчук.*: «Не встигаю»$/);
  });
});

describe('DecisionCard: дія виконується', () => {
  it('натиснута кнопка лишається у фокусі («Виконується»), а решта дій вимикається', () => {
    vi.setSystemTime(DURING);
    renderWithProviders(
      <DecisionCard
        change={change({ confirmDeadline: IN_TIME })}
        state="pending"
        lessonEndsAt="12:20"
        busy="confirm"
        onResend={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRevise={vi.fn()}
      />,
    );
    const confirm = screen.getByRole('button', { name: /Підтвердити за викладача/ });
    // не disabled: вимкнена кнопка втрачає фокус, і клавіатура опинялася на початку сторінки
    expect(confirm).toBeEnabled();
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    confirm.focus();
    expect(confirm).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Нагадати/ })).toBeDisabled();
  });
});

describe('DecisionCard: рішення вже в опублікованому розпорядженні', () => {
  const applied = (patch: Partial<ChangeDto> = {}) => change({ status: 'APPLIED', orderId: 'o-36', approvalMode: 'AUTO', confirmDeadline: null, ...patch });

  it('звідси ж обирають інше рішення; документ — поруч', async () => {
    vi.setSystemTime(DURING);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onRevise = vi.fn();
    renderCard({ change: applied(), state: 'applied', onRevise });
    expect(screen.getByText('У розпорядженні')).toBeInTheDocument();
    // саме опубліковане core вже не скасовує
    expect(screen.queryByRole('button', { name: 'Ще дії з рішенням' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити розпорядження' })).toHaveAttribute('href', '/admin/orders?date=2026-11-09&order=o-36');
    await user.click(screen.getByRole('button', { name: 'Змінити рішення' }));
    expect(onRevise).toHaveBeenCalledTimes(1);
  });

  it('пару скасовано розпорядженням — її повертають, а не «змінюють рішення»', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: applied({ kind: 'CANCEL', new: { discipline: null, teacher: null, room: null } }), state: 'applied' });
    expect(screen.getByRole('button', { name: 'Повернути пару' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Змінити рішення' })).not.toBeInTheDocument();
  });

  it('«Не можу» після публікації: що сталося, що робити далі, й куди піде нове рішення', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: applied({ approvalMode: 'NOTIFY', teacherAnswer: 'DECLINE' }), state: 'objected' });
    expect(screen.getByText('Потрібне виправлення')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Михальчук О. не може провести пару, а розпорядження вже опубліковане. Оберіть інше рішення — воно піде у виправлення.',
    );
    expect(screen.getByRole('button', { name: 'Змінити рішення' })).toBeEnabled();
  });

  it('нове рішення замість опублікованого: видно, що поки стоїть у розпорядженні; скасувати його можна', async () => {
    vi.setSystemTime(DURING);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const next = change({ id: 'c-2', status: 'CONFIRMED', approvalMode: 'AUTO', confirmDeadline: null, new: { discipline, teacher: { id: 't-3', shortName: 'Щегоцька Н.М.', displayName: 'Щегоцька' }, room: null } });
    renderCard({ change: next, state: 'confirmed', replaced: [applied()] });
    expect(screen.getByText(/^Піде у виправлення\. У розпорядженні поки що: Михальчук О\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Змінити рішення' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    expect(await screen.findByRole('menuitem', { name: 'Скасувати рішення' })).toBeInTheDocument();
  });

  it('виправлення вже вийшло: картка памʼятає, що було до нього', () => {
    vi.setSystemTime(DURING);
    renderCard({ change: applied({ id: 'c-2' }), state: 'applied', replaced: [applied({ kind: 'CANCEL', new: { discipline: null, teacher: null, room: null } })] });
    expect(screen.getByText('До виправлення було: Пари не буде')).toBeInTheDocument();
  });

  it('ланцюжок виправлень: «було» — пара з розкладу, аудиторія — від неї, попереднє рішення — окремим рядком', () => {
    vi.setSystemTime(DURING);
    const room = (name: string) => ({ id: `r-${name}`, name, type: 'CLASSROOM' as const });
    const teacher = (id: string, shortName: string) => ({ id, shortName, displayName: shortName });
    const first = applied({
      id: 'c-1',
      original: { discipline, teacher: teacher('t-ord', 'Ординський О.О.'), room: room('208') },
      new: { discipline, teacher: teacher('t-kol', 'Колесник А.І.'), room: room('14') },
    });
    const moved = applied({ id: 'c-room', kind: 'ROOM_CHANGE', original: { ...first.new }, new: { discipline: null, teacher: null, room: room('9') } });
    // аудиторії в останньому рішенні немає: core лишає ту, де пара стоїть зараз
    const last = applied({
      id: 'c-2',
      original: { discipline, teacher: teacher('t-kol', 'Колесник А.І.'), room: room('9') },
      new: { discipline, teacher: teacher('t-kre', 'Кренцін М.Д.'), room: null },
    });
    renderCard({ change: last, state: 'applied', replaced: [first, moved] });
    expect(screen.getByText(/Ординський/).tagName).toBe('S');
    expect(screen.getByText(/Кренцін М\.\sД\.$/)).toBeInTheDocument();
    expect(screen.getByText('Інша аудиторія: 208 → 9')).toBeInTheDocument();
    expect(screen.getByText(/^До виправлення було: Колесник А\.\sІ\.$/)).toBeInTheDocument();
  });

  it('дисципліну вичитано: картка каже, що пари не буде, а не «→ —»', () => {
    renderCard({ change: applied({ kind: 'DISCIPLINE_FINISHED', new: { discipline: null, teacher: null, room: null } }), state: 'applied' });
    expect(screen.getByText('— вичитано, пари не буде')).toBeInTheDocument();
    expect(screen.queryByText('→')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повернути пару' })).toBeInTheDocument();
  });

  it('інша аудиторія й одна з кількох пар рішення не заміняють — їх названо окремо', () => {
    vi.setSystemTime(DURING);
    const room = change({
      id: 'c-room',
      kind: 'ROOM_CHANGE',
      status: 'CONFIRMED',
      pairFrom: 4,
      pairTo: 4,
      original: { discipline, teacher: SUBSTITUTE, room: { id: 'r-14', name: '14', type: 'CLASSROOM' } },
      new: { discipline: null, teacher: null, room: { id: 'r-9', name: '9', type: 'CLASSROOM' } },
    });
    renderCard({ change: applied({ kind: 'BLOCK', pairTo: 5 }), state: 'applied', later: [room] });
    expect(screen.getByText('Змінено після публікації:')).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent(/^4\sпара · Інша аудиторія: 14 → 9 · піде у виправлення$/);
  });
});

describe('DecisionCard: аудиторія', () => {
  const at = (name: string) => ({ id: `r-${name}`, name, type: 'CLASSROOM' as const });

  it('рішення переводить пару в іншу аудиторію — картка каже, звідки й куди; у ту саму — мовчить', () => {
    vi.setSystemTime(DURING);
    const moved = change({ status: 'CONFIRMED', original: { ...change({}).original, room: at('413') }, new: { ...change({}).new, room: at('208') } });
    const { unmount } = renderCard({ change: moved, state: 'confirmed' });
    expect(screen.getByText('Інша аудиторія: 413 → 208')).toBeInTheDocument();
    unmount();
    renderCard({ change: { ...moved, new: { ...moved.new, room: at('413') } }, state: 'confirmed' });
    expect(screen.queryByText(/аудиторія/i)).not.toBeInTheDocument();
  });
});

describe('форма причини й нове рішення тієї ж пари', () => {
  it('форма зникає разом зі своїм рішенням, а картка лишається на місці', async () => {
    const user = userEvent.setup();
    const noop = () => undefined;
    const card = (id: string) => (
      <DecisionCard
        change={change({ id, status: 'CONFIRMED' })}
        state="confirmed"
        lessonEndsAt="12:20"
        busy={null}
        onResend={noop}
        onConfirm={noop}
        onCancel={noop}
        onRevise={noop}
      />
    );
    const { rerender } = renderWithProviders(card('c-1'));
    const reason = screen.getByText(/^Причина в розпорядженні:/);
    await user.click(screen.getByRole('button', { name: 'Ще дії з рішенням' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити причину' }));
    expect(await screen.findByRole('button', { name: 'Зберегти' })).toBeInTheDocument();

    rerender(card('c-2'));
    expect(screen.queryByRole('button', { name: 'Зберегти' })).not.toBeInTheDocument();
    expect(screen.getByText(/^Причина в розпорядженні:/)).toBe(reason);
  });
});
