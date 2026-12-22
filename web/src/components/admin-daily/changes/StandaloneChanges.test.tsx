import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Meta from '@/api/meta';
import type { ChangeDto, MailObstacle } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { StandaloneChanges } from './StandaloneChanges';

// курсова (без бота): чи дійде лист, каже сервер; `null` — дійде, undefined — ще не знаємо
const setup = vi.hoisted((): { obstacle: MailObstacle | null | undefined; asked: string[][] } => ({ obstacle: undefined, asked: [] }));
vi.mock('@/api/meta', async (importOriginal) => ({ ...(await importOriginal<typeof Meta>()), useTelegramStatus: () => false }));
vi.mock('@/api/email', () => ({
  useTeacherMailReach: (teacherId: string, _mode: string, { enabled }: { enabled: boolean }) => ({
    data: enabled && setup.obstacle !== undefined ? { teacherId, reached: setup.obstacle === null, obstacle: setup.obstacle } : undefined,
  }),
  useTeachersMailReach: (teacherIds: string[], _mode: string, { enabled }: { enabled: boolean }) => {
    if (enabled) setup.asked.push([...teacherIds]);
    const { obstacle } = setup;
    return { data: enabled && obstacle !== undefined ? teacherIds.map((teacherId) => ({ teacherId, reached: obstacle === null, obstacle })) : undefined };
  },
}));

const discipline = { id: 'd-1', shortName: 'БЖ', name: 'Безпека життєдіяльності', color: null };
const change = (id: string, patch: Partial<ChangeDto>): ChangeDto =>
  ({
    id,
    kind: 'ADDITIONAL',
    status: 'CONFIRMED',
    date: '2026-11-09',
    pairFrom: 3,
    pairTo: 4,
    group: { id: 'g', code: '1ОП2', course: 1 },
    subgroup: 0,
    original: { discipline: null, teacher: null, room: null },
    new: { discipline, teacher: { id: 't-1', shortName: 'Погосян С.', displayName: 'Погосян' }, room: null },
    secondSubgroup: null,
    absenceId: null,
    originalLessonId: null,
    history: [],
    ...patch,
  }) as unknown as ChangeDto;

const show = (changes: ChangeDto[], onReplace = vi.fn()) => {
  renderWithProviders(
    <StandaloneChanges
      changes={changes}
      allChanges={changes}
      showDates={false}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      onResend={vi.fn()}
      busyFor={() => null}
      onReplace={onReplace}
    />,
  );
  return onReplace;
};

describe('«Інші зміни»: зміна чекає відповіді викладача', () => {
  const NAME = 'Погосян С.';
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T05:40:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    setup.obstacle = undefined;
  });

  type Props = ComponentProps<typeof StandaloneChanges>;
  function row(patch: Partial<ChangeDto>, props: Partial<Props> = {}) {
    const pending = change('c-1', { status: 'PENDING_CONFIRMATION', approvalMode: 'CONFIRM', confirmDeadline: '2026-11-09T06:40:00Z', ...patch });
    const actions = { onCancel: vi.fn(), onConfirm: vi.fn(), onResend: vi.fn(), onReplace: vi.fn() };
    const list = (current: ChangeDto) => (
      <StandaloneChanges changes={[current]} allChanges={[current]} showDates={false} busyFor={() => null} {...actions} {...props} />
    );
    const { rerender } = renderWithProviders(list(pending));
    return { ...actions, pending, item: screen.getByRole('listitem'), update: (next: Partial<ChangeDto>) => rerender(list({ ...pending, ...next })) };
  }

  it('викладач без облікового запису: те саме речення, що й у картці, і «Підтвердити за викладача» без «Нагадати»', async () => {
    setup.obstacle = 'NO_ACCOUNT';
    const { item, onConfirm, pending } = row({});
    expect(item).toHaveTextContent(`${NAME} не має облікового запису, тож прохання не надіслано. Домовтеся телефоном і підтвердьте за викладача.`);
    expect(item).toHaveTextContent('потрібен дзвінок');
    expect(item).not.toHaveTextContent('чекає відповіді');
    expect(within(item).queryByRole('button', { name: /Нагадати/ })).not.toBeInTheDocument();
    await userEvent.click(within(item).getByRole('button', { name: 'Підтвердити за викладача' }));
    expect(onConfirm).toHaveBeenCalledWith(pending);
  });

  it('прохання дійшло: скільки ще чекати, «Підтвердити за викладача» і «Нагадати»', async () => {
    setup.obstacle = null;
    const { item, onResend, pending } = row({});
    expect(item).toHaveTextContent('чекає відповіді · ще 1 год');
    expect(within(item).getByRole('button', { name: 'Підтвердити за викладача' })).toBeEnabled();
    await userEvent.click(within(item).getByRole('button', { name: 'Нагадати' }));
    expect(onResend).toHaveBeenCalledWith(pending);
  });

  it('підтвердили: кнопка зникла, а фокус лишився на цій зміні', () => {
    const { item, update } = row({});
    within(item).getByRole('button', { name: 'Підтвердити за викладача' }).focus();
    update({ status: 'CONFIRMED' });
    expect(screen.queryByRole('button', { name: 'Підтвердити за викладача' })).not.toBeInTheDocument();
    expect(screen.getByRole('listitem')).toContainElement(document.activeElement as HTMLElement);
  });

  it('відмова: інший викладач або те саме прохання ще раз; підтвердити за викладача вже не можна', () => {
    const { item } = row({ status: 'DECLINED' });
    expect(within(item).getByRole('button', { name: 'Інший викладач…' })).toBeInTheDocument();
    expect(within(item).getByRole('button', { name: 'Надіслати прохання ще раз' })).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: 'Підтвердити за викладача' })).not.toBeInTheDocument();
  });

  it('призначений викладач сам відсутній: ні підтвердити, ні нагадати', () => {
    const { item } = row({ assignedTeacherAbsent: true });
    expect(within(item).queryByRole('button', { name: /Підтвердити|Нагадати/ })).not.toBeInTheDocument();
  });

  it('звістка про заміну не дійде: повідомити самому просимо лише до кінця пари', async () => {
    setup.obstacle = 'NO_ACCOUNT';
    // 3–4 пари 9 листопада закінчуються о 14:00 за Києвом
    vi.setSystemTime(new Date('2026-11-09T09:30:00Z'));
    const notice = /листа не отримає — повідомте про заміну самі/;
    const assigned = { status: 'CONFIRMED', approvalMode: 'NOTIFY', confirmDeadline: null } as const;
    expect(row(assigned).item).toHaveTextContent(notice);
    cleanup();
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    row(assigned);
    await waitFor(() => expect(screen.getByRole('listitem')).not.toHaveTextContent(notice));
  });

  it('минула пара: питати пізно, лише підтвердити', () => {
    const { item } = row({ date: '2026-11-06' });
    expect(item).toHaveTextContent('Пара минула без відповіді. Підтвердіть, лише якщо її провели.');
    expect(within(item).getByRole('button', { name: 'Підтвердити за викладача' })).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: /Нагадати/ })).not.toBeInTheDocument();
  });
});

describe('«Інші зміни»: пару знято чи перенесено, а її викладач листа не отримає', () => {
  const NOTICE = 'Гарболінська І. не має облікового запису й листа не отримає — повідомте про зміну самі.';
  const teacher = { id: 't-own', shortName: 'Гарболінська І.', displayName: 'Гарболінська' };
  const nothing = { discipline: null, teacher: null, room: null };
  const cancelled = { kind: 'CANCEL', approvalMode: 'AUTO', original: { ...nothing, discipline, teacher }, new: nothing } as const;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-09T09:30:00Z'));
    setup.obstacle = 'NO_ACCOUNT';
    setup.asked = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    setup.obstacle = undefined;
  });

  it.each([
    ['«Пари не буде»', cancelled],
    ['вичитано', { ...cancelled, kind: 'DISCIPLINE_FINISHED' }],
    ['інша аудиторія', { ...cancelled, kind: 'ROOM_CHANGE', new: { ...nothing, room: { id: 'r-2', name: '208', type: 'CLASSROOM' } } }],
    ['уже в розпорядженні', { ...cancelled, status: 'APPLIED' }],
  ] as [string, Partial<ChangeDto>][])('%s: просимо повідомити самому', (_what, patch) => {
    show([change('c-1', patch)]);
    expect(screen.getByRole('listitem')).toHaveTextContent(NOTICE);
  });

  it('обліковий запис є або рішення вже змінили — не турбуємо', () => {
    setup.obstacle = null;
    show([change('c-1', cancelled)]);
    expect(screen.getByRole('listitem')).not.toHaveTextContent('повідомте');
    cleanup();
    setup.obstacle = 'NO_ACCOUNT';
    // пару вже повернули додатковою: про зняту нікому не кажемо
    show([
      change('c-1', { ...cancelled, status: 'APPLIED', absenceId: 'a-1', orderId: 'o-1', createdAt: '2026-11-09T06:00:00Z' }),
      change('c-2', { status: 'APPLIED', approvalMode: 'AUTO', orderId: 'o-1', createdAt: '2026-11-09T07:00:00Z' }),
    ]);
    const [removed] = screen.getAllByRole('listitem');
    expect(removed).toHaveTextContent('змінено виправленням');
    expect(removed).not.toHaveTextContent('повідомте');
  });

  it('пара минула: ні застереження, ні запиту; на решту рядків запит один', async () => {
    const later = { ...cancelled, original: { ...cancelled.original, teacher: { ...teacher, id: 't-late' } }, date: '2026-11-10' };
    show([change('c-old', { ...cancelled, date: '2026-11-06' }), change('c-today', cancelled), change('c-late', later)]);
    expect(screen.getAllByRole('listitem')[0]).not.toHaveTextContent('повідомте');
    expect(setup.asked[0]).toEqual(['t-own', 't-late']);
    cleanup();
    // 3–4 пари сьогодні закінчились о 14:00 за Києвом: це знаємо з дзвінків
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    show([change('c-today', cancelled)]);
    await waitFor(() => expect(screen.getByRole('listitem')).not.toHaveTextContent('повідомте'));
  });
});

describe('«Інші зміни»', () => {
  it('призначеного викладача не буде: так і сказано замість «підтверджено»; скасувати можна', () => {
    show([change('c-absent', { assignedTeacherAbsent: true }), change('c-fine', { assignedTeacherAbsent: false }), change('c-old-server', {})]);
    const [absent, fine, unknown] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement, HTMLElement];
    expect(absent).toHaveTextContent('замінник відсутній, скасуйте зміну');
    expect(absent).not.toHaveTextContent('підтверджено');
    expect(within(absent).getByRole('button', { name: /^Дії зі зміною/ })).toBeInTheDocument();
    // старий сервер прапорця не надсилає: показуємо, як раніше
    for (const row of [fine, unknown]) {
      expect(row).toHaveTextContent('підтверджено');
      expect(row).not.toHaveTextContent('відсутній');
    }
  });

  it('аудиторія додаткової пари — у її рядку', () => {
    show([change('c-1', { new: { discipline, teacher: { id: 't-1', shortName: 'Погосян С.', displayName: 'Погосян' }, room: { id: 'r-14', name: '14', type: 'CLASSROOM' } } })]);
    expect(screen.getByRole('listitem')).toHaveTextContent(/Додаткова пара: БЖ — Погосян С\.\s*Аудиторія\s14\s*підтверджено/);
  });

  it('кілька пар — проміжком', () => {
    show([change('c-1', {})]);
    expect(screen.getByRole('listitem')).toHaveTextContent(/3–4\sпари/);
  });

  describe('уже в розпорядженні', () => {
    const teacher = (id: string, displayName: string) => ({ id, shortName: `${displayName} С.`, displayName });
    const published = (patch: Partial<ChangeDto> = {}) =>
      change('c-1', { status: 'APPLIED', pairTo: 3, orderId: 'o-1', createdAt: '2026-11-09T06:00:00Z', ...patch });
    /** Нове рішення про пару, яку поставила опублікована зміна. */
    const next = (patch: Partial<ChangeDto> = {}) =>
      change('c-2', {
        kind: 'REPLACE_TEACHER',
        pairTo: 3,
        originalLessonId: 'l-created',
        original: { discipline, teacher: teacher('t-1', 'Погосян'), room: null },
        new: { discipline, teacher: teacher('t-2', 'Резнік'), room: null },
        createdAt: '2026-11-09T07:00:00Z',
        ...patch,
      });
    const menuOf = async (row: HTMLElement) => {
      await userEvent.click(within(row).getByRole('button', { name: /^Дії зі зміною/ }));
      return (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    };

    it('опубліковану не скасувати, зате можна змінити рішення — форма знає її групу, дату й пару', async () => {
      const onReplace = show([published()]);
      expect(await menuOf(screen.getByRole('listitem'))).toEqual(['Змінити рішення']);
      await userEvent.click(screen.getByRole('menuitem', { name: 'Змінити рішення' }));
      expect(onReplace).toHaveBeenCalledWith(expect.objectContaining({ mode: 'teacher', groupId: 'g', date: '2026-11-09' }));
      expect(onReplace.mock.calls[0]?.[0].published).toMatchObject({ changeId: 'c-1', pairs: [3] });
    });

    it('скасовану пару повертають', async () => {
      show([published({ kind: 'CANCEL', original: { discipline, teacher: teacher('t-1', 'Погосян'), room: null }, new: { discipline: null, teacher: null, room: null } })]);
      expect(await menuOf(screen.getByRole('listitem'))).toEqual(['Повернути пару']);
    });

    it('пару вже повернули додатковою: вдруге повертати не пропонуємо, далі змінюють саму додаткову', async () => {
      const nothing = { discipline: null, teacher: null, room: null };
      show([
        published({ kind: 'CANCEL', absenceId: 'a-1', original: { discipline, teacher: teacher('t-1', 'Погосян'), room: null }, new: nothing }),
        change('c-2', { status: 'APPLIED', pairTo: 3, orderId: 'o-1', createdAt: '2026-11-09T07:00:00Z' }),
      ]);
      const [removed, returned] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
      expect(removed).toHaveTextContent('змінено виправленням');
      expect(within(removed).queryByRole('button')).not.toBeInTheDocument();
      expect(await menuOf(returned)).toEqual(['Змінити рішення']);
    });

    it('рішення, чию відсутність уже скасовано: рядок пояснює, чому воно тут, і дає повернути пару', async () => {
      show([published({ kind: 'CANCEL', absenceId: 'a-1', original: { discipline, teacher: teacher('t-1', 'Погосян'), room: null }, new: { discipline: null, teacher: null, room: null } })]);
      const row = screen.getByRole('listitem');
      expect(row).toHaveTextContent('у розпорядженні, а відсутність уже скасовано');
      expect(await menuOf(row)).toEqual(['Повернути пару']);
    });

    it('нове рішення вже є: опублікована каже про це й другого не пропонує, а скасовують нове', async () => {
      show([published(), next()]);
      const [before, after] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
      expect(before).toHaveTextContent('у розпорядженні, зміну вже підготовлено');
      expect(within(before).queryByRole('button')).not.toBeInTheDocument();
      expect(await menuOf(after)).toEqual(['Змінити аудиторію', 'Змінити причину', 'Скасувати зміну']);
    });

    it('виправлення вийшло: стара — «змінено виправленням», далі змінюють нову', async () => {
      show([published({ supersededBy: { changeId: 'c-2', kind: 'REPLACE_TEACHER', orderId: 'o-1' } }), next({ status: 'APPLIED', orderId: 'o-1' })]);
      const [before, after] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement];
      expect(before).toHaveTextContent('змінено виправленням');
      expect(within(before).queryByRole('button')).not.toBeInTheDocument();
      expect(await menuOf(after)).toEqual(['Змінити рішення']);
    });

    it('«Не можу» після публікації: рядок просить іншого рішення, доки його немає', async () => {
      const onReplace = show([published({ approvalMode: 'NOTIFY', teacherAnswer: 'DECLINE' })]);
      const row = screen.getByRole('listitem');
      expect(row).toHaveTextContent('у розпорядженні, викладач не може');
      await userEvent.click(within(row).getByRole('button', { name: 'Змінити рішення' }));
      expect(onReplace).toHaveBeenCalledTimes(1);
    });
  });
});
