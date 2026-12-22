import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbsenceDto, MeDto } from '@/api/types';
import { teacherNamed } from '@/mocks/fixtures';
import { renderInDataRouter } from '@/components/teacher/render-in-data-router';
import { notify } from '@/components/ui';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import MyAbsencesPage from './MyAbsencesPage';

const WAIT = { timeout: 10_000 };

// Date несправжня, таймери справжні: понеділок 9 листопада, година — у кожному тесті своя
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Дні, з якими форма пішла б на сервер, якщо нічого не чіпати, крім причини. */
async function untouchedDays() {
  const bodies: Array<{ dateFrom: string; dateTo: string }> = [];
  server.use(
    http.post(apiPath('/me/absences'), async ({ request }) => {
      bodies.push((await request.json()) as { dateFrom: string; dateTo: string });
      return problem({ status: 422, detail: 'Тест' });
    }),
  );
  const user = userEvent.setup();
  renderInDataRouter(<MyAbsencesPage />);
  await user.click(await screen.findByRole('radio', { name: 'Відрядження' }, WAIT));
  await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
  await waitFor(() => expect(bodies).toHaveLength(1));
  return bodies[0];
}

describe('«Мої відсутності»: з якого дня починає форма', () => {
  it('зранку, доки пари попереду, — із сьогодні', async () => {
    vi.setSystemTime(new Date('2026-11-09T06:00:00Z'));
    expect(await untouchedDays()).toMatchObject({ dateFrom: '2026-11-09', dateTo: '2026-11-09' });
  });

  it('увечері, коли пари вже минули, — із завтра', async () => {
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    expect(await untouchedDays()).toMatchObject({ dateFrom: '2026-11-10', dateTo: '2026-11-10' });
  });

  it('мій розклад на сьогодні не відповів — форма однаково є, із сьогоднішнім днем', async () => {
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    server.use(http.get(apiPath('/me/schedule'), () => problem({ status: 503, slug: 'unavailable', detail: 'Сервіс недоступний.' })));
    expect(await untouchedDays()).toMatchObject({ dateFrom: '2026-11-09' });
  });
});

describe('«Мої відсутності»: дні, про які вже повідомлено', () => {
  const reported = (dateFrom: string, dateTo: string, pairs: number[] | null = null): AbsenceDto => ({
    id: `a-${dateFrom}`,
    teacher: teacherNamed('Кренцін'),
    dateFrom,
    dateTo,
    pairs,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'ADMIN',
    status: 'ACTIVE',
    createdBy: null,
    createdAt: '2026-11-09T08:00:00Z',
    version: 0,
  });

  it('форма починає з першого дня з моїми парами, на який відсутності ще немає', async () => {
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    server.use(http.get(apiPath('/me/absences'), () => HttpResponse.json([reported('2026-11-10', '2026-11-10')])));
    expect(await untouchedDays()).toMatchObject({ dateFrom: '2026-11-11', dateTo: '2026-11-11' });
  });

  it('щойно надісланий день не лишається обраним: форма переходить на наступний вільний', async () => {
    vi.setSystemTime(new Date('2026-11-09T18:00:00Z'));
    const user = userEvent.setup();
    renderInDataRouter(<MyAbsencesPage />);
    await user.click(await screen.findByRole('radio', { name: 'Відрядження' }, WAIT));
    const summary = () => document.querySelector('[data-summary]')?.textContent ?? '';
    expect(summary()).toMatch(/^Вівторок, 10\s/);
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(summary()).toMatch(/^Середа, 11\s/));
    // фокус — на новому записі в «Попереду», а не на кнопці: повторний Enter не повідомить про наступний день
    const row = screen.getByRole('button', { name: /^Видалити відсутність 10\s/ }).closest('li');
    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.getByRole('radio', { name: 'Відрядження' })).not.toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: /^Видалити відсутність 11\s/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/відсутність уже внесено/)).not.toBeInTheDocument();
  });
});

describe('«Мої відсутності»: видалили й одразу вносять правильну', () => {
  const mistaken: AbsenceDto = {
    id: 'a-mistaken',
    teacher: teacherNamed('Кренцін'),
    dateFrom: '2026-11-19',
    dateTo: '2026-11-20',
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'WEB',
    status: 'ACTIVE',
    createdBy: null,
    createdAt: '2026-11-09T08:00:00Z',
    version: 0,
  };
  const calls: string[] = [];

  /** Як core: доки стара відсутність чинна, нову на ті самі дні не приймає. */
  function serve(remove: () => Response) {
    let active = true;
    const created: AbsenceDto[] = [];
    calls.length = 0;
    server.use(
      http.get(apiPath('/me/absences'), () => HttpResponse.json(active ? [mistaken] : created)),
      http.delete(apiPath('/me/absences/:id'), () => {
        const response = remove();
        calls.push('DELETE');
        if (response.ok) active = false;
        return response;
      }),
      http.post(apiPath('/me/absences'), async ({ request }) => {
        calls.push('POST');
        if (active) return problem({ status: 409, detail: 'Відсутність на ці дні вже є.' });
        created.push({ ...mistaken, ...((await request.json()) as object), id: 'a-new' });
        return HttpResponse.json(created[0], { status: 201 });
      }),
    );
  }

  async function deleteAndPickSameDay() {
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    const user = userEvent.setup();
    renderInDataRouter(<MyAbsencesPage />);
    await user.click(await screen.findByRole('button', { name: /^Видалити відсутність 19/ }, WAIT));
    await user.click(await screen.findByRole('button', { name: /\b19-/ }, WAIT));
    return user;
  }

  it('видалений день уже вільний, а перед новою відсутністю сервер спершу отримує видалення', async () => {
    serve(() => new Response(null, { status: 204 }));
    const user = await deleteAndPickSameDay();
    expect(calls).toEqual([]);
    expect(screen.queryByText(/відсутність уже внесено/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Відрядження' }));
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    await waitFor(() => expect(calls).toEqual(['DELETE', 'POST']));
    expect(await screen.findByRole('button', { name: /^Видалити відсутність 19\sлистопада/ })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('видалити не вдалося — нову не надсилаємо й кажемо чому, форма ціла', async () => {
    serve(() => problem({ status: 503, detail: 'Збій' }));
    const user = await deleteAndPickSameDay();
    await user.click(screen.getByRole('radio', { name: 'Відрядження' }));
    await user.click(screen.getByRole('button', { name: 'Повідомити диспетчера' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Не збережено: Видалення відсутності 19–20 листопада\. Нову відсутність не надіслано, спробуйте ще раз\.$/,
    );
    expect(calls).toEqual(['DELETE']);
    expect(screen.getByRole('radio', { name: 'Відрядження' })).toBeChecked();
    expect(screen.getByRole('button', { name: /^Видалити відсутність 19/ })).toBeInTheDocument();
  });
});

describe('«Мої відсутності»: фонове оновлення не вдалося', () => {
  it('напівзаповнена форма й список лишаються на місці', async () => {
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    const user = userEvent.setup();
    const { queryClient } = renderInDataRouter(<MyAbsencesPage />);
    await user.type(await screen.findByRole('textbox', {}, WAIT), 'мій текст');
    const row = screen.getByRole('button', { name: /^Видалити відсутність/ });
    server.use(http.get(apiPath('/*'), () => problem({ status: 503, detail: 'Збій' })));
    await act(() => queryClient.refetchQueries());
    expect(screen.getByRole('textbox')).toHaveValue('мій текст');
    expect(row).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Не вдалося оновити відсутності, показано попередні дані.', { exact: false })).toBeInTheDocument();
  });
});

describe('«Мої відсутності» без привʼязаного викладача', () => {
  it('лише пояснення: ні «Немає доступу», ні запитів, на які сервер однаково відмовить', async () => {
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    const asked: string[] = [];
    const refuse = ({ request }: { request: Request }) => {
      asked.push(new URL(request.url).pathname);
      return problem({ status: 403, slug: 'forbidden', detail: 'Обліковий запис не повʼязано з викладачем.' });
    };
    const me: MeDto = { userId: 'u-1', username: 'office', roles: ['DISPATCHER'], teacher: null };
    server.use(
      http.get(apiPath('/me'), () => HttpResponse.json(me)),
      http.get(apiPath('/me/absences'), refuse),
      http.get(apiPath('/me/changes'), refuse),
      http.get(apiPath('/me/schedule'), refuse),
    );
    renderInDataRouter(<MyAbsencesPage />);
    expect(await screen.findByText('Обліковий запис ще не повʼязаний з викладачем.', {}, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(/Немає доступу/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(document.body).queryByRole('button', { name: 'Повідомити диспетчера' })).not.toBeInTheDocument();
    expect(asked).toEqual([]);
  });
});

describe('«Мої відсутності»: видалення, коли заміни вже в розпорядженні', () => {
  const absence = (patch: Partial<AbsenceDto>): AbsenceDto => ({
    id: 'a-1',
    teacher: teacherNamed('Кренцін'),
    dateFrom: '2026-11-19',
    dateTo: '2026-11-19',
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'WEB',
    status: 'ACTIVE',
    createdBy: null,
    createdAt: '2026-11-09T08:00:00Z',
    version: 0,
    ...patch,
  });
  afterEach(() => vi.restoreAllMocks());

  it('сповіщення каже, що пари самі не повернуться; без ознаки (старіший сервер) — як і було', async () => {
    vi.setSystemTime(new Date('2026-11-09T08:00:00Z'));
    server.use(
      http.get(apiPath('/me/absences'), () => HttpResponse.json([absence({ hasPublishedChanges: true }), absence({ id: 'a-2', dateFrom: '2026-11-25', dateTo: '2026-11-25' })])),
    );
    const undo = vi.spyOn(notify, 'undo');
    const user = userEvent.setup();
    renderInDataRouter(<MyAbsencesPage />);
    await user.click(await screen.findByRole('button', { name: /^Видалити відсутність 19/ }, WAIT));
    expect(undo).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Відсутність 19\s+листопада видалено$/),
      expect.objectContaining({ description: 'Заміни вже в розпорядженні. Пари повернуться, коли диспетчер його виправить.' }),
    );
    await user.click(screen.getByRole('button', { name: /^Видалити відсутність 25/ }));
    expect(undo).toHaveBeenLastCalledWith(expect.stringMatching(/^Відсутність 25/), expect.objectContaining({ description: undefined }));
  });
});
