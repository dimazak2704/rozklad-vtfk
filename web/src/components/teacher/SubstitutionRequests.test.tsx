import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { notify } from '@/components/ui';
import { useLiveConnection } from '@/api/live';
import { emitServerEvent, openEventStreams } from '@/mocks/events';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { atClock, nearestTodayHidden, REPLY_UNDO_MS } from './change-text';
import { SubstitutionRequests } from './SubstitutionRequests';

const krentsin = teacherNamed('Кренцін');
/** Понеділок, 9 листопада, 10:05 за Києвом: перша пара скінчилася, третя (11:00) ще попереду. */
const NOW = new Date('2026-11-09T08:05:00Z');

/** Телефон: SubstitutionRequests показує один рядок, решту ховає за «Ще …». */
function phone() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width: 47.999rem'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

function demoChanges(): ChangeDto[] {
  return changesForTeacher(krentsin.id, new Date());
}

const moreButton = () => screen.getByRole('button', { name: /^Ще \d/ });

describe('change-text: підказка на кнопці «Ще …»', () => {
  it('«об 11:00», але «о 09:40» і «о 12:10»', () => {
    expect(atClock('11:00')).toBe('об 11:00');
    expect(atClock('09:40')).toBe('о 09:40');
    expect(atClock('12:10')).toBe('о 12:10');
  });

  it('найближча сьогоднішня пара серед схованих; минулі й інші дні не беремо', () => {
    const at = (id: string, date: string, pairFrom: number) => ({ id, date, pairFrom, pairTo: pairFrom }) as ChangeDto;
    const hidden = [at('wed', '2026-11-11', 1), at('late', '2026-11-09', 4), at('over', '2026-11-09', 1), at('soon', '2026-11-09', 3)];
    const passed = (change: ChangeDto) => change.id === 'over';
    expect(nearestTodayHidden(hidden, '2026-11-09', passed)?.id).toBe('soon');
    expect(nearestTodayHidden(hidden.slice(0, 1), '2026-11-09', passed)).toBeNull();
    expect(nearestTodayHidden([at('over', '2026-11-09', 1)], '2026-11-09', passed)).toBeNull();
    expect(nearestTodayHidden([], '2026-11-09')).toBeNull();
  });
});

describe('SubstitutionRequests на телефоні', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    phone();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('першим лишається найближчий строк відповіді, а сьогоднішня пара називає свій час на кнопці', async () => {
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const [first] = await screen.findAllByRole('article');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    // строк відповіді на завтра 07:30 — найближчий, тож завтрашній запит і далі перший
    expect(first).toHaveAccessibleName(/^Запит на заміну: 4КІ2, завтра/);
    await waitFor(() => expect(moreButton()).toHaveTextContent('Ще 2 заміни · сьогодні об 11:00'));
    expect(moreButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('розгортання показує саме ту картку, про яку казала кнопка, без повторів', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await waitFor(() => expect(moreButton()).toHaveTextContent(/сьогодні об 11:00/));
    await user.click(moreButton());

    const rows = screen.getAllByRole('article');
    expect(rows).toHaveLength(3);
    // кожна заміна — рівно один раз: сьогоднішня не дублюється вгорі
    expect(new Set(rows.map((row) => row.getAttribute('aria-label'))).size).toBe(3);
    const today = screen.getByRole('article', { name: /сьогодні,.+ 3 пара$/ });
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(today.closest('li'));
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(screen.getByRole('button', { name: 'Згорнути' })).toHaveAttribute('aria-expanded', 'true');

    // згорнули й знову розгорнули — прокрутка лише тоді, коли розгортають, а не на кожен рендер
    await user.click(screen.getByRole('button', { name: 'Згорнути' }));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('пара, на яку вже відповіли, з кнопки зникає разом із рахунком', async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await waitFor(() => expect(moreButton()).toHaveTextContent(/сьогодні об 11:00/));
    await user.click(moreButton());
    const today = screen.getByRole('article', { name: /сьогодні,.+ 3 пара$/ });
    await user.click(within(today).getByRole('button', { name: 'Підтверджую' }));
    expect(undo).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Згорнути' }));
    expect(moreButton()).toHaveTextContent(/^Ще 1 заміна$/);
  });

  it('сьогоднішня пара, що вже минула, часу на кнопку не дає', async () => {
    const [request, notice] = [demoChanges().find((c) => c.status === 'PENDING_CONFIRMATION'), demoChanges().find((c) => c.approvalMode === 'NOTIFY')];
    if (!request || !notice) throw new Error('у демо-даних немає запиту чи повідомлення');
    server.use(
      http.get(apiPath('/me/changes'), () =>
        Response.json([
          request,
          { ...notice, id: 'over', date: '2026-11-09', pairFrom: 1, pairTo: 1, status: 'APPLIED', teacherAnswer: null, supersededBy: null },
        ]),
      ),
    );
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await screen.findAllByRole('article');
    // дзвінки сьогодні завантажено — і пара 1 (08:30–09:30) уже минула
    await waitFor(() => expect(moreButton()).toHaveTextContent(/^Ще 1 заміна$/));
  });

  it('видима сьогоднішня пара на кнопці не повторюється', async () => {
    const notice = demoChanges().find((c) => c.approvalMode === 'NOTIFY');
    if (!notice) throw new Error('у демо-даних немає повідомлення');
    server.use(
      http.get(apiPath('/me/changes'), () =>
        Response.json([
          { ...notice, id: 'soon', date: '2026-11-09', pairFrom: 3, pairTo: 3, status: 'APPLIED', teacherAnswer: null, supersededBy: null },
          { ...notice, id: 'later', date: '2026-11-10', pairFrom: 2, pairTo: 2, status: 'APPLIED', teacherAnswer: null, supersededBy: null },
        ]),
      ),
    );
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    expect(await screen.findByRole('article')).toHaveAccessibleName(/сьогодні,.+ 3 пара$/);
    expect(moreButton()).toHaveTextContent(/^Ще 1 заміна$/);
  });
});

describe('SubstitutionRequests: коментар відмови не губиться', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function decline(user: ReturnType<typeof userEvent.setup>, text: string) {
    const [request] = await screen.findAllByRole('article', { name: /^Запит на заміну/ });
    await user.click(within(request as HTMLElement).getByRole('button', { name: 'Не можу' }));
    await user.type(await screen.findByLabelText(/Коментар для диспетчера/), text);
    await user.click(screen.getByRole('button', { name: 'Відмовитися' }));
    return (request as HTMLElement).getAttribute('aria-label') ?? '';
  }

  it('сервер відмовив — рядок повертається, а «Не можу» відкривається з тим самим коментарем', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    const sent: string[] = [];
    server.use(
      http.post(apiPath('/me/changes/:id/:decision'), ({ params }) => {
        sent.push(String(params.decision));
        return problem({ status: 503, detail: 'Сервер тимчасово недоступний.' });
      }),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const label = await decline(user, 'Маю пару в іншому корпусі');
    expect(screen.queryByRole('article', { name: label })).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REPLY_UNDO_MS);
    });
    await waitFor(() => expect(sent).toEqual(['decline']));
    const back = await screen.findByRole('article', { name: label });
    await user.click(within(back).getByRole('button', { name: 'Не можу' }));
    expect(await screen.findByLabelText(/Коментар для диспетчера/)).toHaveValue('Маю пару в іншому корпусі');
  });

  it('«Скасувати» в сповіщенні теж повертає рядок із коментарем', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const label = await decline(user, 'Хворію');
    act(() => undo.mock.calls[0]?.[1].onUndo());
    const back = await screen.findByRole('article', { name: label });
    await user.click(within(back).getByRole('button', { name: 'Не можу' }));
    expect(await screen.findByLabelText(/Коментар для диспетчера/)).toHaveValue('Хворію');
  });
});

describe('SubstitutionRequests: фокус після відповіді', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    // компʼютер: видно всі рядки (phone() вище міняє спільний мок matchMedia)
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const confirmIn = (card: HTMLElement) => within(card).getByRole('button', { name: 'Підтверджую' });
  /**
   * Відкладені відповіді йдуть на сервер, коли список розмонтовують, — уже після скидання мок-сховища між
   * тестами. Наприкінці тесту передумуємо, щоб наступний бачив усі три запити.
   */
  function undoAll(undo: MockInstance<typeof notify.undo>) {
    act(() => {
      for (const [, options] of undo.mock.calls) options.onUndo();
    });
  }
  /** Усі три рядки демо-даних (на компʼютері видно всі). */
  async function allCards(): Promise<HTMLElement[]> {
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(3));
    return screen.getAllByRole('article');
  }

  it('Enter на «Підтверджую»: фокус переходить на картку, що стала на її місце, а не падає на body', async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const [first] = await allCards();
    confirmIn(first as HTMLElement).focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('article', { name: first?.getAttribute('aria-label') ?? '' })).not.toBeInTheDocument();
    // на першому місці тепер наступний за строком запит — фокус на ньому
    expect(document.activeElement).toBe(confirmIn(screen.getAllByRole('article')[0] as HTMLElement));
    undoAll(undo);
  });

  it('«Скасувати» в сповіщенні повертає картку — і фокус на неї', async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const [first] = await allCards();
    const label = first?.getAttribute('aria-label') ?? '';
    await user.click(confirmIn(first as HTMLElement));
    // кнопка «Скасувати» сповіщення забирає фокус і зникає разом зі сповіщенням
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => undo.mock.calls[0]?.[1].onUndo());
    const restored = screen.getByRole('article', { name: label });
    expect(document.activeElement).toBe(confirmIn(restored));
  });

  it('відмова у спливному вікні: фокус на сусідню картку, а не на кнопку, що зникла', async () => {
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const [first] = await allCards();
    await user.click(within(first as HTMLElement).getByRole('button', { name: 'Не можу' }));
    await user.type(await screen.findByLabelText(/Коментар для диспетчера/), 'Маю пару');
    await user.click(screen.getByRole('button', { name: /^(Відмовитися|Повідомити диспетчера)$/ }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    // Radix не повертає фокус на «Не можу», що зник разом із рядком: він лишається на картці, що стала на це місце
    await waitFor(() => expect(document.activeElement).toBe(confirmIn(screen.getAllByRole('article')[0] as HTMLElement)));
    undoAll(undo);
  });

  describe('диспетчер скасував запит, поки викладач на нього дивиться', () => {
    /** Кабінет із живими оновленнями: подію тримає макет, список лише слухає. */
    function Live() {
      useLiveConnection(true);
      return <SubstitutionRequests teacherId={krentsin.id} />;
    }
    async function openLive() {
      const info = vi.spyOn(notify, 'info');
      let served = demoChanges();
      server.use(http.get(apiPath('/me/changes'), () => Response.json(served)));
      renderWithProviders(<Live />);
      const [first] = await allCards();
      await waitFor(() => expect(openEventStreams()).toBeGreaterThan(0));
      const id = (first?.closest('li')?.id ?? '').replace('change-', '');
      const withdraw = (patch: Partial<ChangeDto> = { status: 'CANCELLED' }) => {
        const gone = { ...(served.find((change) => change.id === id) as ChangeDto), ...patch };
        served = served.map((change) => (change.id === id ? gone : change));
        act(() => emitServerEvent('change.updated', gone));
        return gone;
      };
      return { info, first: first as HTMLElement, withdraw };
    }

    it('писав причину відмови: сказано, що заміну скасовано, а фокус — на сусідній картці', async () => {
      const user = userEvent.setup();
      const { info, first, withdraw } = await openLive();
      await user.click(within(first).getByRole('button', { name: 'Не можу' }));
      await user.type(await screen.findByLabelText(/Коментар для диспетчера/), 'Маю пару');
      withdraw();
      await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
      expect(info).toHaveBeenCalledExactlyOnceWith('Цю заміну скасовано', expect.objectContaining({ description: expect.stringMatching(/^4КІ2, завтра, .* Відповідати не потрібно\.$/) }));
      await waitFor(() => expect(document.activeElement).toBe(confirmIn(screen.getAllByRole('article')[0] as HTMLElement)));
    });

    it('людина деінде на сторінці: сповіщення є, а фокус не забираємо', async () => {
      const { info, withdraw } = await openLive();
      withdraw();
      await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
      expect(info).toHaveBeenCalledOnce();
      expect(document.body).toHaveFocus();
    });

    it('запит, що й далі чекає відповіді (змінили аудиторію), скасованим не звемо', async () => {
      const { info, withdraw } = await openLive();
      const change = withdraw({ version: 99 });
      await waitFor(() => expect(info).toHaveBeenCalled());
      expect(info.mock.calls.map(([message]) => message).join()).not.toMatch(/скасовано|немає/);
      expect(change.status).toBe('PENDING_CONFIRMATION');
      expect(screen.getAllByRole('article')).toHaveLength(3);
    });
  });

  it('відповіли на останню — фокус на «Мої пари», що стоять далі', async () => {
    const only = demoChanges().find((change) => change.status === 'PENDING_CONFIRMATION');
    server.use(http.get(apiPath('/me/changes'), () => Response.json(only ? [only] : [])));
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <SubstitutionRequests teacherId={krentsin.id} />
        <h2 id="my-lessons-heading">Мої пари</h2>
      </>,
    );
    const [card] = await screen.findAllByRole('article');
    confirmIn(card as HTMLElement).focus();
    await user.keyboard('{Enter}');
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Мої пари' }));
    undoAll(undo);
  });
});

describe('запит на кілька пар', () => {
  // понеділок, 9 листопада: 3 пара — 11:00–12:00, 4 пара — 12:10–13:10
  const range = (patch: Partial<ChangeDto> = {}): ChangeDto => {
    const request = changesForTeacher(krentsin.id, NOW).find((c) => c.status === 'PENDING_CONFIRMATION');
    if (!request) throw new Error('у демо-даних немає запиту');
    return { ...request, id: 'range', kind: 'ADDITIONAL', date: '2026-11-09', pairFrom: 3, pairTo: 4, supersededBy: null, ...patch };
  };
  const serve = (...changes: ChangeDto[]) => server.use(http.get(apiPath('/me/changes'), () => Response.json(changes)));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('картка називає всі пари — у тексті, у підписі й у часі, а сповіщення про відповідь — теж', async () => {
    serve(range());
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const card = await screen.findByRole('article', { name: /^Запит на додаткову пару: 4КІ2, сьогодні, 9\s+листопада, 3–4 пари$/ });
    expect(within(card).getByText('3–4\u00a0пари', { normalizer: (text) => text })).toBeInTheDocument();
    expect(await within(card).findByText('11:00–13:10')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Підтверджую' }));
    expect(undo).toHaveBeenCalledWith('Підтверджено: 4КІ2, сьогодні 3–4\u00a0пари', expect.anything());
  });

  it('відмова: питання й сповіщення — про обидві пари', async () => {
    serve(range({ approvalMode: 'NOTIFY', status: 'APPLIED', teacherAnswer: null, date: '2026-11-19' }));
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const card = await screen.findByRole('article', { name: /^Нова додаткова пара: .+ 3–4 пари$/ });
    await user.click(within(card).getByRole('button', { name: 'Не можу' }));
    expect(await screen.findByText('Не можете провести ці пари?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    expect(undo).toHaveBeenCalledWith('Диспетчера повідомлено: 4КІ2, 19\u00a0листопада, 3–4\u00a0пари', expect.anything());
  });

  it('у день без дзвінків — самі пари, без часу', async () => {
    server.use(http.get(apiPath('/public/bells'), () => problem({ status: 404, detail: 'Немає' })));
    serve(range());
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const card = await screen.findByRole('article', { name: /3–4 пари$/ });
    expect(card).not.toHaveTextContent(/\d\d:\d\d–\d\d:\d\d/);
  });

  it('минає лише після останньої пари: після 3-ї ще можна відмовитися, після 4-ї — «пари вже минули»', async () => {
    serve(range());
    vi.setSystemTime(new Date('2026-11-09T10:05:00Z'));
    const between = renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const card = await screen.findByRole('article');
    await within(card).findByText('11:00–13:10');
    expect(within(card).getByRole('button', { name: 'Не можу' })).toBeInTheDocument();
    between.unmount();

    vi.setSystemTime(new Date('2026-11-09T11:10:00Z'));
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    expect(await screen.findByText('Просять провести додаткову пару · пари вже минули')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Не можу' })).not.toBeInTheDocument();
  });

  it('схований рядок: кнопка каже початок першої пари, а без дзвінків — усі пари', async () => {
    phone();
    serve(range({ approvalMode: 'NOTIFY', status: 'APPLIED', teacherAnswer: null }), range({ id: 'urgent', date: '2026-11-10', confirmDeadline: '2026-11-10T05:00:00Z' }));
    const known = renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await waitFor(() => expect(moreButton()).toHaveTextContent('Ще 1 додаткова пара · сьогодні об 11:00'));
    known.unmount();
    server.use(http.get(apiPath('/public/bells'), () => problem({ status: 404, detail: 'Немає' })));
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await screen.findByRole('article');
    expect(moreButton()).toHaveTextContent(/^Ще 1 додаткова пара · сьогодні 3–4\s+пари$/);
  });
});

describe('кілька запитів поспіль', () => {
  const request = (patch: Partial<ChangeDto> = {}): ChangeDto => {
    const found = changesForTeacher(krentsin.id, NOW).find((c) => c.status === 'PENDING_CONFIRMATION');
    if (!found) throw new Error('у демо-даних немає запиту');
    return { ...found, confirmDeadline: null, supersededBy: null, ...patch };
  };
  const serve = (...changes: ChangeDto[]) => server.use(http.get(apiPath('/me/changes'), () => Response.json(changes)));
  const first = request({ id: 'first', date: '2026-11-18', pairFrom: 1, pairTo: 1 });
  const second = request({ id: 'second', date: '2026-11-18', pairFrom: 2, pairTo: 2 });
  const confirmButton = (pair: number) =>
    within(screen.getByRole('article', { name: new RegExp(`${pair} пара$`) })).getByRole('button', { name: 'Підтверджую' });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['миша', 2],
    ['дотик в iOS Safari: обидва дотики — перші', 1],
  ])('другий клік подвійного, що влучив у наступний рядок, нічого не підтверджує (%s)', async (_, secondDetail) => {
    serve(first, second);
    const undo = vi.spyOn(notify, 'undo');
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await screen.findAllByRole('article');
    fireEvent.click(confirmButton(1), { detail: 1, clientX: 300, clientY: 200 });
    fireEvent.click(confirmButton(2), { detail: secondDetail, clientX: 302, clientY: 201 });
    expect(undo).toHaveBeenCalledOnce();
    expect(undo).toHaveBeenCalledWith(expect.stringMatching(/^Підтверджено: .+1\s+пара$/), expect.anything());
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('відповідь на інший запит одразу після першої рахується: і мишею, і Enter', async () => {
    serve(first, second, request({ id: 'third', date: '2026-11-18', pairFrom: 3, pairTo: 3 }));
    const undo = vi.spyOn(notify, 'undo');
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    await screen.findAllByRole('article');
    fireEvent.click(confirmButton(1), { detail: 1, clientX: 300, clientY: 200 });
    fireEvent.click(confirmButton(2), { detail: 1, clientX: 300, clientY: 260 });
    // клік із клавіатури має detail 0
    fireEvent.click(confirmButton(3), { detail: 0 });
    expect(undo).toHaveBeenCalledTimes(3);
  });

  it('заголовок називає те, що чекає: заміни, додаткові пари, блок пар, а різне разом — зміни', async () => {
    const extra = request({ id: 'extra', kind: 'ADDITIONAL', date: '2026-11-19' });
    const block = request({ id: 'block', kind: 'BLOCK', date: '2026-11-20', pairFrom: 1, pairTo: 3 });
    const cases: Array<[ChangeDto[], RegExp]> = [
      [[first, second], /^2\s+заміни чекають вашої відповіді$/],
      [[extra], /^1\s+додаткова пара чекає вашої відповіді$/],
      [[block], /^1\s+блок пар чекає вашої відповіді$/],
      [[first, extra, block], /^3\s+зміни чекають вашої відповіді$/],
    ];
    for (const [changes, name] of cases) {
      serve(...changes);
      const view = renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('додаткова пара й блок пар у розпорядженні названі своїми іменами; після виправлення — чинна аудиторія', async () => {
    const notice = { status: 'APPLIED', approvalMode: 'NOTIFY', teacherAnswer: null } as const;
    const moved = { id: 'room-304', name: '304', type: 'CLASSROOM' } as const;
    serve(
      request({ ...notice, id: 'extra', kind: 'ADDITIONAL', date: '2026-11-19', currentRoom: moved }),
      request({ ...notice, id: 'block', kind: 'BLOCK', date: '2026-11-20', pairFrom: 1, pairTo: 3 }),
    );
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const extra = await screen.findByRole('article', { name: /^Нова додаткова пара: / });
    expect(within(extra).getByText('Додаткова пара вже в розпорядженні, аудиторію змінено')).toBeInTheDocument();
    expect(extra).toHaveTextContent(/ауд\.\s304/);
    expect(within(screen.getByRole('article', { name: /^Новий блок пар: / })).getByText('Блок пар уже в розпорядженні')).toBeInTheDocument();
  });

  it('вікно відмови називає пару, а кнопка каже, що нічого не зміниться', async () => {
    serve(first, second);
    const user = userEvent.setup();
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    const [card] = await screen.findAllByRole('article');
    await user.click(within(card!).getByRole('button', { name: 'Не можу' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Відмовитися від заміни?');
    expect(within(dialog).getByText(/^4КІ2, середа, 18\s+листопада, 1\s+пара$/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Скасувати' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Не відмовлятися' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('збій відповіді названо видом зміни', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
    serve(request({ id: 'extra', kind: 'ADDITIONAL', date: '2026-11-19' }));
    server.use(http.post(apiPath('/me/changes/:id/:decision'), () => problem({ status: 503, detail: 'Збій' })));
    const failed = vi.spyOn(notify, 'error');
    renderWithProviders(<SubstitutionRequests teacherId={krentsin.id} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Підтверджую' }), { detail: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REPLY_UNDO_MS);
    });
    await waitFor(() => expect(failed).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/^Не вдалося підтвердити додаткову пару: 4КІ2/)));
  });
});
