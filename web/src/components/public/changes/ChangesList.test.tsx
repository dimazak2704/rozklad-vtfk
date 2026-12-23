import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChangeView, LessonView, ScheduleDto } from '@/api/types';
import { resetHoverCards } from '@/components/ui/hover-intent';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { ChangesList } from './ChangesList';
import type { ChangeGroup } from './changes-filter';

const item = (patch: Partial<ChangeView>): ChangeView => ({
  pairLabel: '1',
  rowType: 'REPLACEMENT',
  from: { discipline: 'ФК', teacher: 'Феліксов' },
  to: { discipline: 'ФіА', teacher: 'Грабенко' },
  reasonText: null,
  room: '408',
  subgroupNote: null,
  orderNumber: 63,
  ...patch,
});

// 1ВЕ, четвер 19.11 на стенді: розділ змін аудиторій іде після замін, тож API віддає пари 1, 2, 5, 4
const g1ve = {
  group: { id: 'g', code: '1ВЕ', course: 1 },
  items: [
    item({}),
    item({
      pairLabel: '2',
      rowType: 'CANCELLATION',
      from: { discipline: 'ФіА', teacher: 'Грабенко' },
      to: { discipline: 'Пари не буде', teacher: null },
      room: null,
    }),
    item({ pairLabel: '5', rowType: 'ADDITIONAL', from: { discipline: 'ДОДАТКОВО', teacher: null }, to: { discipline: 'БіЕ', teacher: 'Кучер' }, room: '412' }),
    item({ pairLabel: '4', rowType: 'ROOM_CHANGE', from: { discipline: null, teacher: null }, to: { discipline: null, teacher: null }, room: '404' }),
  ],
} as unknown as ChangeGroup;

describe('ChangesList', () => {
  it('рядки групи — за парами; додаткова пара без «Замість», зміна аудиторії — «Пара за розкладом»', () => {
    const { container } = renderWithProviders(<ChangesList groups={[g1ve]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const rows = [...container.querySelectorAll('ol > li')] as HTMLElement[];
    expect(rows.map((row) => /(\d) пара/.exec(row.textContent ?? '')?.[1])).toEqual(['1', '2', '4', '5']);
    const [replacement, , room, additional] = rows as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    expect(room).toHaveTextContent('Інша аудиторія');
    expect(room).toHaveTextContent('Пара за розкладом');
    expect(room).not.toHaveTextContent('—');
    expect(additional).toHaveTextContent('БіЕ, Кучер');
    expect(additional).not.toHaveTextContent(/Замість|ДОДАТКОВО/);
    // звичайна заміна старе заняття показує
    expect(replacement).toHaveTextContent('Замість: ФК, Феліксов');
    expect(screen.getByRole('link', { name: /1ВЕ/ })).toBeInTheDocument();
  });

  it('рядок на кілька пар — «3–4 пари» і в тексті, і в назві кнопки, як у картці деталей', () => {
    const range = { ...g1ve, items: [item({ pairLabel: '3-4', rowType: 'ADDITIONAL' }), item({ pairLabel: '1' })] };
    const { container } = renderWithProviders(<ChangesList groups={[range]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    expect(container).not.toHaveTextContent('3-4');
    expect(screen.getByRole('button', { name: /3–4\sпари.*1ВЕ/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1\sпара.*1ВЕ/ })).toBeInTheDocument();
  });

  it('перенесена пара — та сама підказка в обох рядках; зміна аудиторії — заняття і «~~ауд. 406~~ 404», як на сторінці групи', () => {
    const withLesson = {
      ...g1ve,
      items: g1ve.items.map((row) =>
        row.rowType === 'ROOM_CHANGE' ? { ...row, from: { discipline: 'БіЕ', teacher: 'Кучер' }, previousRoom: '406' } : row,
      ),
    };
    const { container } = renderWithProviders(<ChangesList groups={[withLesson]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const [placed, vacated, room] = [...container.querySelectorAll('ol > li')] as [HTMLElement, HTMLElement, HTMLElement];
    expect(placed).toHaveTextContent('перенесено з 2\u2011ї пари');
    expect(vacated).toHaveTextContent('перенесено на 1\u2011шу пару');
    expect(room).toHaveTextContent('БіЕ, Кучер');
    expect(room).not.toHaveTextContent('Пара за розкладом');
    expect(room.querySelector('s')).toHaveTextContent(/^ауд.\s406$/);
    expect(room).toHaveTextContent(/Замість ауд.\s406\s?тепер 404/);
  });
});

describe('ChangesList: вичитана дисципліна й пара за розкладом', () => {
  const nothing = { discipline: null, teacher: null };
  const show = (items: ChangeView[], commonReason: string | null = null) => {
    const group = { group: g1ve.group, items };
    renderWithProviders(<ChangesList groups={[group]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} commonReason={commonReason} />);
    return screen.getAllByRole('button', { name: /пара/ });
  };

  it('«Вичитано» без нового заняття — «Пари не буде», закреслено, з причиною і без аудиторії; з новим — «Заміна»', () => {
    const [gone, replaced] = show(
      [
        item({ pairLabel: '4', rowType: 'FINISHED', from: { discipline: 'ЕіФБ', teacher: 'Охота' }, to: nothing, reasonText: 'Вичит.', room: null }),
        item({ pairLabel: '5', rowType: 'FINISHED', reasonText: 'Вичит.' }),
      ],
      // причина, спільна для більшості рядків, тут однаково лишається
      'Години дисципліни вичитано',
    ) as [HTMLElement, HTMLElement];
    expect(gone).toHaveTextContent('Пари не буде');
    expect(within(gone).getByText(/ЕіФБ, Охота/)).toHaveClass('line-through');
    expect(replaced).toHaveTextContent('Заміна');
    expect(replaced).toHaveTextContent('Замість: ФК, Феліксов');
    for (const row of [gone, replaced]) {
      expect(row).toHaveTextContent('Години дисципліни вичитано');
      expect(row).not.toHaveTextContent('Вичитано');
    }
  });

  it('«За розкладом» сказано один раз: далі — заняття, а коли рядок його не називає — «Пара за розкладом»', () => {
    const [bare, named] = show([
      item({ pairLabel: '1', rowType: 'AS_SCHEDULED', from: { discipline: 'За розкладом', teacher: null }, to: nothing, room: null }),
      item({ pairLabel: '2', rowType: 'AS_SCHEDULED', from: { discipline: 'ФіА', teacher: 'Грабенко' }, to: nothing, room: null }),
    ]) as [HTMLElement, HTMLElement];
    expect(bare.textContent?.match(/За розкладом/g)).toHaveLength(1);
    expect(bare).toHaveTextContent('Пара за розкладом');
    expect(named).toHaveTextContent('ФіА, Грабенко');
  });
});

describe('ChangesList: картка пари, як у розкладі', () => {
  afterEach(() => resetHoverCards());

  const GROUP = { id: 'g', code: '1ВЕ', course: 1 };
  const base = {
    startsAt: '08:30',
    endsAt: '09:50',
    group: GROUP,
    subgroup: 0,
    online: false,
    parity: null,
  } as const;
  // розклад 1ВЕ на четвер 19.11 так, як його бачить сторінка групи: заміна на 1-й парі, скасування на 2-й
  const substituted: LessonView = {
    ...base,
    id: 'l1',
    pair: 1,
    discipline: { id: 'd-fia', shortName: 'ФіА', name: 'Фізика і астрономія', color: null },
    teacher: { id: 't-hrab', shortName: 'Грабенко', displayName: 'Грабенко О.' },
    room: { id: 'r-408', name: '408', type: 'CLASSROOM' },
    kind: 'SUBSTITUTED',
    original: {
      discipline: { id: 'd-fk', shortName: 'ФК', name: 'Фізична культура', color: null },
      teacher: { id: 't-fel', shortName: 'Феліксов', displayName: 'Феліксов' },
      room: null,
      pair: null,
    },
    reasonText: 'Відп.',
    changeId: 'c1',
  };
  const cancelled: LessonView = {
    ...substituted,
    id: 'l2',
    pair: 2,
    startsAt: '10:00',
    endsAt: '11:20',
    kind: 'CANCELLED',
    original: null,
    reasonText: null,
    changeId: 'c2',
  };
  const schedule: ScheduleDto = {
    owner: { type: 'GROUP', id: GROUP.id, label: GROUP.code },
    from: '2026-11-16',
    to: '2026-11-20',
    days: [
      { date: '2026-11-19', weekday: 'THURSDAY', weekdayLabel: 'ЧЕТВЕР', parity: 'NUMERATOR', studyDay: true, note: null, lessons: [substituted, cancelled] },
    ],
  } as unknown as ScheduleDto;

  function serveSchedule(): { requests: URL[] } {
    const requests: URL[] = [];
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), ({ request }) => {
        requests.push(new URL(request.url));
        return HttpResponse.json(schedule);
      }),
    );
    return { requests };
  }

  const twoRows = { group: GROUP, items: g1ve.items.slice(0, 2) } as unknown as ChangeGroup;

  it('наведення на рядок відкриває ту саму картку: повна назва, «Веде / Де / Коли / Група», що було й причина', async () => {
    const { requests } = serveSchedule();
    const user = userEvent.setup();
    renderWithProviders(<ChangesList groups={[twoRows]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const row = screen.getByRole('button', { name: /1 пара.*Заміна.*ФіА, Грабенко/ });
    await user.hover(row);
    const card = await screen.findByRole('dialog', { name: 'Деталі: ФіА, Грабенко, 1 пара, 1ВЕ' });
    expect(await within(card).findByText('Фізика і астрономія')).toBeInTheDocument();
    expect(within(card).getByText('Заміна')).toBeInTheDocument();
    // поза сіткою «Коли» — з датою: день у картці не видно з контексту
    expect(within(card).getByText(/четвер, 19 листопада, 1\u2011ша пара · 08:30–09:50/i)).toBeInTheDocument();
    expect(within(card).getByText(/ФК · Феліксов/).tagName).toBe('S');
    expect(within(card).getByText('Причина')).toBeInTheDocument();
    // значення — посилання на розклади цього дня (подання «день», як у посилання групи в списку)
    expect(within(card).getByRole('link', { name: /Грабенко/ })).toHaveAttribute('href', '/t/t-hrab?view=day&date=2026-11-19');
    expect(within(card).getByRole('link', { name: /ауд\.\s408/ })).toHaveAttribute('href', '/r/r-408?view=day&date=2026-11-19');
    expect(within(card).getByRole('link', { name: /^1ВЕ/ })).toHaveAttribute('href', '/g/1%D0%92%D0%95?view=day&date=2026-11-19');
    // розклад групи — на тиждень дати, як на сторінці групи (той самий кеш)
    expect(requests.at(-1)?.searchParams.get('from')).toBe('2026-11-16');
    expect(requests.at(-1)?.searchParams.get('to')).toBe('2026-11-20');
  });

  it('з клавіатури: фокус і Enter відкривають картку скасованої пари, Escape закриває й повертає фокус на рядок', async () => {
    serveSchedule();
    const user = userEvent.setup();
    renderWithProviders(<ChangesList groups={[twoRows]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const row = screen.getByRole('button', { name: /2 пара.*Пари не буде/ });
    row.focus();
    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog', { name: 'Деталі: ФіА, Грабенко, 2 пара, 1ВЕ' });
    expect(await within(card).findByText('Пари не буде')).toBeInTheDocument();
    expect(within(card).getByText(/2\u2011га пара · 10:00–11:20/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(row).toHaveFocus();
  });

  it('пари в розкладі групи немає — пояснення й посилання на день групи замість порожньої картки', async () => {
    server.use(http.get(apiPath('/public/schedule/group/:id'), () => HttpResponse.json({ ...schedule, days: [] })));
    const user = userEvent.setup();
    renderWithProviders(<ChangesList groups={[twoRows]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    screen.getByRole('button', { name: /1 пара/ }).focus();
    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog');
    expect(await within(card).findByText('У розкладі групи цієї пари не знайдено.')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Розклад 1ВЕ на цей день' })).toHaveAttribute('href', '/g/1%D0%92%D0%95?view=day&date=2026-11-19');
  });

  it('зміна аудиторії без заняття — картка названа станом, парою й групою, а не «Пара за розкладом»', async () => {
    serveSchedule();
    const user = userEvent.setup();
    const rooms = { group: GROUP, items: [g1ve.items[3]] } as unknown as ChangeGroup;
    renderWithProviders(<ChangesList groups={[rooms]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const row = screen.getByRole('button', { name: /4 пара.*Інша аудиторія.*1ВЕ$/ });
    row.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Деталі: Інша аудиторія, 4 пара, 1ВЕ' })).toBeInTheDocument();
  });

  it('виправлення повернуло пару: картка — звичайна пара, без «Заміна», «Було» й причини', async () => {
    const returned = { ...substituted, kind: 'REGULAR', original: null, reasonText: null, changeId: 'c9' };
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), () => HttpResponse.json({ ...schedule, days: [{ ...schedule.days[0], lessons: [returned] }] })),
    );
    const user = userEvent.setup();
    const rooms = { group: GROUP, items: [{ ...g1ve.items[3], pairLabel: '1' }] } as unknown as ChangeGroup;
    renderWithProviders(<ChangesList groups={[rooms]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    screen.getByRole('button', { name: /1 пара/ }).focus();
    await user.keyboard('{Enter}');
    const card = await screen.findByRole('dialog');
    expect(await within(card).findByText('Фізика і астрономія')).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/Заміна|Було|Причина|Інша аудиторія|не знайдено/);
  });

  it('розклад групи вантажиться наперед, лише коли миша чи фокус затрималися на рядку: прохід повз запитів не шле', async () => {
    const { requests } = serveSchedule();
    renderWithProviders(<ChangesList groups={[twoRows]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);
    const [first, second] = screen.getAllByRole('button', { name: /пара/ }) as [HTMLElement, HTMLElement];
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    // курсор пройшов через рядок, Tab пройшов далі — менше 150 мс на кожному
    fireEvent.pointerEnter(first, { pointerType: 'mouse' });
    fireEvent.pointerLeave(first, { pointerType: 'mouse' });
    fireEvent.focus(second);
    fireEvent.blur(second);
    await pause(300);
    expect(requests).toHaveLength(0);

    // фокус затримався: один запит ще до картки (фокус картку не відкриває)
    fireEvent.focus(second);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.blur(second);
  });

  it('група не з каталогу (давнє паперове розпорядження) — рядок без картки, розклад не питаємо', () => {
    renderWithProviders(
      <ChangesList groups={[{ ...twoRows, group: { id: null, code: '9ЗЗ', course: 9 } }]} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />,
    );
    expect(screen.queryByRole('button', { name: /1 пара/ })).not.toBeInTheDocument();
    expect(screen.getAllByText(/1 пара/).length).toBeGreaterThan(0);
  });
});
