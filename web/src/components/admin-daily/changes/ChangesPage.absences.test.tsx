/**
 * Відсутність на екрані «Заміни»: щойно додану чи змінену видно одразу, а скасована, перенесена чи прочитана з
 * запізненням не лишає в адресі того, чого на екрані немає, і не переводить диспетчера на інший день.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import { useLiveConnection } from '@/api/live';
import type { AbsenceDto, ChangeDto, OrderDto, TeacherDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { notify, resetToasts } from '@/components/ui/toast';
import { ToasterHost } from '@/components/ui/ToasterHost';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import { undoLatest } from '@/lib/undo/actions';
import { useJournal } from '@/lib/undo/journal';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useConfirmStore } from '@/stores/confirm';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';

// понеділок, 9 листопада: відсутні Крисак (9–11), Кренцін і Масловата (лише 9)
const DAY = '2026-11-09';
const NEXT = '2026-11-10';
const WAIT = { timeout: 10_000 };
const GONE = /вже немає/;

vi.setConfig({ testTimeout: 40_000 });

let watcher: MutationObserver | null = null;
/** Чи хоч на мить зʼявлявся текст «вже немає» (перевірка наприкінці тесту миттєвої появи не побачила б). */
function watchGone(): () => boolean {
  let seen = false;
  watcher = new MutationObserver(() => {
    seen ||= GONE.test(document.body.textContent);
  });
  watcher.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => seen;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-09T08:05:00Z'));
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(async () => {
  watcher?.disconnect();
  vi.useRealTimers();
  // бібліотека сповіщень памʼятає показані й віддала б їх наступному тесту — з кнопкою «Скасувати» чужої дії
  act(() => void notify.dismiss());
  await waitFor(() => expect(document.querySelector('[data-sonner-toast]')).toBeNull());
  resetToasts();
  useJournal.getState().clear();
  useConfirmStore.getState().settle(false);
});

const visited: string[] = [];
function Address() {
  const { pathname, search } = useLocation();
  if (visited.at(-1) !== search) visited.push(search);
  return <output aria-label="Адреса">{pathname + search}</output>;
}

/** Живі події, як в оболонці кабінету: приходять і раніше за відповідь на власну дію. */
function Live() {
  useLiveConnection(true);
  return null;
}

function NextDay() {
  const { setDate } = useWorkingDate();
  return (
    <button type="button" onClick={() => setDate(NEXT)}>
      Наступний день
    </button>
  );
}

function open(search = `?date=${DAY}`) {
  visited.length = 0;
  return renderWithProviders(
    <>
      <Live />
      <NextDay />
      <Address />
      <Link to="/admin">Сьогодні</Link>
      <Link to="/admin/changes?date=2026-11-10">Заміни</Link>
      <Routes>
        <Route path="/admin" element={<p>Панель</p>} />
        <Route path="/admin/changes" element={<ChangesPage />} />
      </Routes>
      <ConfirmDialogHost />
      <ToasterHost />
    </>,
    { route: `/admin/changes${search}` },
  );
}

const address = () => screen.getByRole('status', { name: 'Адреса' }).textContent;
const query = () => new URLSearchParams(address().split('?')[1]);
const absent = (surname: string) => screen.findAllByRole('button', { name: new RegExp(`^${surname}`) }, WAIT).then(([row]) => row as HTMLElement);
const card = (surname: string) => screen.findByRole('region', { name: new RegExp(`^${surname}`) }, WAIT);

async function fillDate(user: UserEvent, dialog: HTMLElement, label: RegExp, value: string) {
  const field = within(dialog).getByRole('textbox', { name: label });
  await user.clear(field);
  await user.type(field, value);
  await user.tab();
}

/** Алексєєнко цими днями на місці: додаємо відсутність через форму. */
async function add(user: UserEvent, from?: string) {
  await absent('Крисак');
  await user.click(screen.getByRole('button', { name: /Додати відсутність/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Нова відсутність' });
  await user.click(within(dialog).getByRole('combobox', { name: /Викладач/ }));
  await user.click(await screen.findByRole('option', { name: /Алексєєнко/ }, WAIT));
  if (from) await fillDate(user, dialog, /^Від/, from);
  await user.click(within(dialog).getByRole('button', { name: 'Додати відсутність' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), WAIT);
}

async function openMenu(user: UserEvent, surname: string, item: RegExp) {
  await user.click(await absent(surname));
  await user.click(within(await card(surname)).getByRole('button', { name: /Дії з відсутністю/ }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

async function changeDates(user: UserEvent, surname: string, from: string, to: string) {
  await openMenu(user, surname, /Змінити дати/);
  const dialog = await screen.findByRole('dialog', { name: 'Змінити відсутність' });
  await fillDate(user, dialog, /^По/, to);
  await fillDate(user, dialog, /^Від/, from);
  await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміни' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), WAIT);
}

/** Запити, що чекають, доки тест їх не відпустить. */
function hold(method: 'delete' | 'post', path: string) {
  const gate = { requests: 0, release: () => {} };
  const opened = new Promise<void>((resolve) => {
    gate.release = resolve;
  });
  server.use(
    http[method](apiPath(path), async () => {
      gate.requests += 1;
      await opened;
    }),
  );
  return gate;
}

/** Адреса змінюється не миттєво: хибний перехід був би видний лише згодом. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

/** «Скасувати» в тості (без user-event: жест змахування тосту просить setPointerCapture, якого в jsdom немає). */
async function undoFromToast() {
  const toast = await screen.findByText(/^(Додано|Змінено) відсутність — /, undefined, WAIT);
  const button = within(toast.closest('li') as HTMLElement).getByRole('button', { name: 'Скасувати' });
  act(() => button.click());
}

describe('додана відсутність', () => {
  it('на інший день: екран переходить на її перший день одним оновленням адреси', async () => {
    const user = userEvent.setup();
    open();
    const gone = watchGone();
    await add(user, '10.11.2026');

    expect(await card('Алексєєнко')).toBeInTheDocument();
    expect(query().get('date')).toBe(NEXT);
    expect(visited).toHaveLength(2);
    // пари нового дня завантажилися, а відсутність досі обрана
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    expect(await absent('Алексєєнко')).toHaveAttribute('aria-pressed', 'true');
    expect(gone()).toBe(false);
    // меню веде в інші розділи без дати в адресі: там теж має бути цей день, а не попередній
    expect(useWorkingDateStore.getState().date).toBe(NEXT);
  });

  it('у суботу: перший навчальний день, а не «вихідний»', async () => {
    const user = userEvent.setup();
    open();
    await absent('Крисак');
    await user.click(screen.getByRole('button', { name: /Додати відсутність/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Нова відсутність' });
    await user.click(within(dialog).getByRole('combobox', { name: /Викладач/ }));
    await user.click(await screen.findByRole('option', { name: /Алексєєнко/ }, WAIT));
    await fillDate(user, dialog, /^По/, '16.11.2026');
    await fillDate(user, dialog, /^Від/, '14.11.2026');
    await user.click(within(dialog).getByRole('button', { name: 'Додати відсутність' }));
    await waitFor(() => expect(query().get('date')).toBe('2026-11-16'), WAIT);
    expect(await card('Алексєєнко')).toBeInTheDocument();
  });

  it('на цей самий день: видно одразу, ще до перечитування списку, і жодної миті «вже немає»', async () => {
    const user = userEvent.setup();
    open();
    await absent('Крисак');
    const gone = watchGone();
    let reread = () => {};
    const gate = new Promise<void>((resolve) => {
      reread = resolve;
    });
    server.use(http.get(apiPath('/admin/absences'), () => gate.then(() => undefined)));
    await add(user);
    expect(await card('Алексєєнко')).toBeInTheDocument();
    expect(query().get('date')).toBe(DAY);
    reread();
    await waitFor(async () => expect(await card('Алексєєнко')).not.toHaveTextContent('Завантажуємо'), WAIT);
    expect(gone()).toBe(false);
  });

  it('«Скасувати» в тості прибирає її з адреси, як і звичайне скасування', async () => {
    const user = userEvent.setup();
    open();
    await add(user);
    await waitFor(() => expect(query().get('absence')).not.toBeNull(), WAIT);
    const gone = watchGone();
    await undoFromToast();
    expect(await screen.findByText(/^Скасовано: додано відсутність/, undefined, WAIT)).toBeInTheDocument();
    await waitFor(() => expect(query().get('absence')).toBeNull(), WAIT);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Алексєєнко/ })).not.toBeInTheDocument(), WAIT);
    expect(gone()).toBe(false);
  });

  it('Ctrl+Z після повернення на сторінку теж прибирає її з адреси', async () => {
    const user = userEvent.setup();
    open();
    await add(user, '10.11.2026');
    await card('Алексєєнко');
    await user.click(screen.getByRole('link', { name: 'Сьогодні' }));
    await user.click(screen.getByRole('link', { name: 'Заміни' }));
    await user.click(await absent('Алексєєнко'));
    const gone = watchGone();
    await act(() => undoLatest().then(() => undefined));
    await waitFor(() => expect(query().get('absence')).toBeNull(), WAIT);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Алексєєнко/ })).not.toBeInTheDocument(), WAIT);
    expect(gone()).toBe(false);
  });
});

describe('змінені дати', () => {
  it('день на екрані випав: екран іде за відсутністю, а скасування правки повертає назад', async () => {
    const user = userEvent.setup();
    open();
    const gone = watchGone();
    await changeDates(user, 'Кренцін', '11.11.2026', '12.11.2026');
    await waitFor(() => expect(query().get('date')).toBe('2026-11-11'), WAIT);
    expect(await card('Кренцін')).toBeInTheDocument();
    const id = query().get('absence');
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    expect(await absent('Кренцін')).toHaveAttribute('aria-pressed', 'true');

    await undoFromToast();
    await waitFor(() => expect(query().get('date')).toBe(DAY), WAIT);
    // повернулися на сьогодні: памʼять вкладки знову без дати
    await waitFor(() => expect(useWorkingDateStore.getState().date).toBeNull(), WAIT);
    expect(query().get('absence')).toBe(id);
    expect(await card('Кренцін')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    expect(gone()).toBe(false);
  });
});

describe('період «День» замість «Тижня»', () => {
  const wednesday = async () => {
    const teacher = (await api.get<TeacherDto[]>('/public/teachers')).find((t) => t.shortName.startsWith('Алексєєнко'));
    return api.post<AbsenceDto>('/admin/absences', { teacherId: teacher?.id, dateFrom: '2026-11-11', dateTo: '2026-11-11', pairs: null, reasonCategory: 'SICK_LEAVE' });
  };

  it('відсутнього іншого дня з адреси прибрано, того, хто відсутній і цього дня, — лишено', async () => {
    const user = userEvent.setup();
    await wednesday();
    open(`?date=${DAY}&period=week`);
    await user.click(await absent('Алексєєнко'));
    expect(query().get('absence')).not.toBeNull();
    const gone = watchGone();
    await user.click(screen.getByRole('radio', { name: 'День' }));
    await waitFor(() => expect(query().get('period')).toBeNull(), WAIT);
    expect(query().get('absence')).toBeNull();
    await absent('Крисак');
    expect(gone()).toBe(false);

    await user.click(screen.getByRole('radio', { name: 'Тиждень' }));
    await user.click(await absent('Крисак'));
    const krysak = query().get('absence');
    await user.click(screen.getByRole('radio', { name: 'День' }));
    await waitFor(() => expect(query().get('period')).toBeNull(), WAIT);
    expect(query().get('absence')).toBe(krysak);
  });

  it('інший день того самого тижня: відсутній, якого видно в тижні, лишається обраним', async () => {
    const user = userEvent.setup();
    const { id } = await wednesday();
    open(`?date=${DAY}&period=week&absence=${id}`);
    await card('Алексєєнко');
    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    await waitFor(() => expect(query().get('date')).toBe(NEXT), WAIT);
    expect(await card('Алексєєнко')).toBeInTheDocument();
    expect(query().get('absence')).toBe(id);
  });
});

describe('скасування, відповідь на яке прийшла пізно', () => {
  async function cancelKrentsin(user: UserEvent) {
    const held = hold('delete', '/admin/absences/:id');
    await openMenu(user, 'Кренцін', /Викладач на місці/);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Скасувати відсутність' }));
    await waitFor(() => expect(held.requests).toBe(1), WAIT);
    return held;
  }
  const cancelled = async () => {
    await screen.findByText(/^Відсутність скасовано: Кренцін/, undefined, WAIT);
    await settle();
  };

  it('не повертає з іншого дня', async () => {
    const user = userEvent.setup();
    open();
    const held = await cancelKrentsin(user);
    await user.click(screen.getByRole('button', { name: 'Наступний день' }));
    await waitFor(() => expect(query().get('date')).toBe(NEXT), WAIT);
    held.release();
    await cancelled();
    expect(query().get('date')).toBe(NEXT);
  });

  it('не скидає іншого відсутнього, обраного за цей час', async () => {
    const user = userEvent.setup();
    open();
    const held = await cancelKrentsin(user);
    await user.click(await absent('Масловата'));
    const chosen = query().get('absence');
    held.release();
    await cancelled();
    expect(query().get('absence')).toBe(chosen);
    expect(await card('Масловата')).toBeInTheDocument();
  });

  it('пару відкрито посиланням без відсутнього, а жива подія випередила відповідь: адреса про них забуває', async () => {
    const lesson = (await api.get<ChangeDto[]>('/admin/changes', { date: DAY })).find((c) => c.group.code === '4КІ2')?.originalLessonId;
    const user = userEvent.setup();
    open(`?date=${DAY}&lesson=${lesson ?? ''}`);
    let release = () => {};
    const answer = new Promise<void>((resolve) => {
      release = resolve;
    });
    // сервер скасував і розіслав подію, а відповідь на сам запит ще в дорозі
    server.use(
      http.delete(
        apiPath('/admin/absences/:id'),
        async ({ request }) => {
          const { status } = await fetch(request.clone());
          await answer;
          return new Response(null, { status });
        },
        { once: true },
      ),
    );
    await user.click(within(await card('Кренцін')).getByRole('button', { name: /Дії з відсутністю/ }));
    await user.click(await screen.findByRole('menuitem', { name: /Викладач на місці/ }));
    const gone = watchGone();
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Скасувати відсутність' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Кренцін/ })).not.toBeInTheDocument(), WAIT);
    // доки відповідь іде, колонка пар не порожня: у ній уже інший відсутній цього дня
    expect(await card('(Крисак|Масловата)')).toBeInTheDocument();
    release();
    await cancelled();
    expect(query().get('lesson')).toBeNull();
    expect(query().get('absence')).toBeNull();
    expect(gone()).toBe(false);
  });

  it('не повертає на «Заміни» з іншого розділу', async () => {
    const user = userEvent.setup();
    open();
    const held = await cancelKrentsin(user);
    await user.click(screen.getByRole('link', { name: 'Сьогодні' }));
    expect(screen.getByText('Панель')).toBeInTheDocument();
    held.release();
    await cancelled();
    expect(address()).toBe('/admin');
  });
});

it('додавання завершилося, коли диспетчер уже на іншому дні: його не повертаємо', async () => {
  const user = userEvent.setup();
  open();
  const held = hold('post', '/admin/absences');
  await absent('Крисак');
  await user.click(screen.getByRole('button', { name: /Додати відсутність/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Нова відсутність' });
  await user.click(within(dialog).getByRole('combobox', { name: /Викладач/ }));
  await user.click(await screen.findByRole('option', { name: /Алексєєнко/ }, WAIT));
  await user.click(within(dialog).getByRole('button', { name: 'Додати відсутність' }));
  await waitFor(() => expect(held.requests).toBe(1), WAIT);
  // вікно не закрити, поки зберігається, але «Назад» браузера змінює адресу під ним
  act(() => screen.getByRole('button', { name: 'Наступний день', hidden: true }).click());
  held.release();
  expect(await screen.findByText(/^Додано відсутність — Алексєєнко/, undefined, WAIT)).toBeInTheDocument();
  await settle();
  expect(query().get('date')).toBe(NEXT);
  expect(query().get('absence')).toBeNull();
});

describe('що сказано про решту днів і відсутніх', () => {
  it('опубліковане рішення іншого дня відсутності: вікно скасування каже, що воно лишиться', async () => {
    for (const change of await api.get<ChangeDto[]>('/admin/changes', { date: DAY })) {
      if (change.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${change.id}/confirm`);
    }
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
    await api.post(`/admin/orders/${draft.id}/publish`);
    const user = userEvent.setup();
    open(`?date=${NEXT}`);
    await card('Крисак');
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    await openMenu(user, 'Крисак', /Викладач на місці/);
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Опубліковані лишаться');
  });

  it('опубліковане рішення вже почали змінювати: серед пар його не видно, але сервер знає — вікно скасування теж каже', async () => {
    const listed = await api.get<AbsenceDto[]>('/admin/absences', { from: NEXT, to: NEXT });
    server.use(http.get(apiPath('/admin/absences'), () => HttpResponse.json(listed.map((absence) => ({ ...absence, hasPublishedChanges: true })))));
    const user = userEvent.setup();
    open(`?date=${NEXT}`);
    await card('Крисак');
    await waitFor(() => expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument(), WAIT);
    await openMenu(user, 'Крисак', /Викладач на місці/);
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Опубліковані лишаться');
  });

  it('пари одного з відсутніх не завантажилися: загального «Усі пари вирішено» немає', async () => {
    const absences = await api.get<AbsenceDto[]>('/admin/absences', { from: DAY, to: DAY });
    const failing = absences.find((a) => a.teacher.shortName.startsWith('Крисак')) as AbsenceDto;
    for (const absence of absences.filter((a) => a !== failing)) {
      for (const { date, lesson, decision } of await api.get<AffectedLesson[]>(`/admin/absences/${absence.id}/affected`)) {
        if (decision?.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${decision.changeId}/confirm`);
        else if (!decision || decision.status === 'DECLINED')
          await api.post('/admin/changes', {
            kind: 'CANCEL',
            date,
            pairFrom: lesson.pair,
            groupId: lesson.group.id,
            subgroup: lesson.subgroup,
            originalLessonId: lesson.id,
            absenceId: absence.id,
            reasonCode: 'ABSENT',
          });
      }
    }
    server.use(
      http.get(apiPath('/admin/absences/:id/affected'), ({ params }) =>
        params.id === failing.id ? problem({ status: 500, detail: 'Внутрішня помилка' }) : undefined,
      ),
    );
    open();
    expect(await screen.findByText(/Не вдалося завантажити пари відсутніх/, undefined, WAIT)).toBeInTheDocument();
    // двоє інших справді вирішені, а про день загалом цього ще не скажеш
    await waitFor(() => expect(screen.getAllByRole('button', { name: /усе вирішено$/ })).toHaveLength(2), WAIT);
    expect(screen.queryByText('Усі пари вирішено')).not.toBeInTheDocument();
  });
});
