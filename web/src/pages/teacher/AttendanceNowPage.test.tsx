import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalNowDto } from '@/api/attendance';
import { api } from '@/api/client';
import type { GradebookAuditDto, GradebookEntryBatchRequest, GradebookEntryBatchResponse } from '@/api/types';
import { freshOfflineDb } from '@/lib/offline/test-support';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import type * as ToastModule from '@/components/ui/toast';
import AttendanceNowPage from './AttendanceNowPage';

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({ status: 'authenticated', user: { id: 'teacher-account', name: 'Викладач', roles: ['TEACHER'] }, roles: ['TEACHER'] }),
}));

const undo = vi.hoisted(() => ({ last: null as null | { message: string; onUndo: () => void } }));
vi.mock('@/components/ui/toast', async (importOriginal) => {
  const original = await importOriginal<typeof ToastModule>();
  return {
    ...original,
    notify: {
      ...original.notify,
      undo: (message: string, options: { onUndo: () => void }) => {
        undo.last = { message, onUndo: options.onUndo };
        return 'undo';
      },
    },
  };
});

vi.setConfig({ testTimeout: 30_000 });

/** Понеділок 30.11.2026, 10:02 за Києвом: іде 2 пара Кренціна — СТП у 4КІ1 (09:40–10:40). */
const DURING_PAIR = '2026-11-30T08:02:00Z';
const TIMEOUT = { timeout: 10_000 };

let online = true;
function setOnline(value: boolean) {
  online = value;
  act(() => {
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  });
}

beforeEach(() => {
  freshOfflineDb();
  online = true;
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  undo.last = null;
  setMockStandTime(DURING_PAIR);
});

afterEach(() => {
  online = true;
});

async function openPage(route = '/me/journal/now') {
  const view = renderWithProviders(<AttendanceNowPage />, { route });
  const list = await screen.findByRole('list', { name: 'Студенти 4КІ1' }, TIMEOUT);
  return { ...view, list };
}

// hidden: поки відкрита шторка, Radix ховає решту сторінки від читачів екрана
const rowsOf = (list: HTMLElement) => within(list).getAllByRole('button', { name: /^\d+ /, hidden: true });
/** Озвучувана область нижньої панелі зі значком синхронізації. */
const status = () => document.querySelector('[data-sync-state]')?.closest<HTMLElement>('[aria-live]') ?? document.body;

async function history(gradebookId: string, columnId: string, studentId: string): Promise<GradebookAuditDto[]> {
  const page = await api.get<{ items: GradebookAuditDto[] }>(
    `/me/journal/gradebooks/${gradebookId}/history?columnId=${columnId}&studentId=${studentId}`,
  );
  return page.items;
}

describe('Перекличка: поточна пара', () => {
  it('показує пару, відлік до дзвінка і список; дотик — присутній → «н» → «в» → присутній, і все зберігається', async () => {
    const { list } = await openPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Перекличка' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Сучасні технології проєктування' })).toBeInTheDocument();
    expect(screen.getByText(/^до дзвінка \d+ хв$/)).toBeInTheDocument();

    const first = rowsOf(list)[0]!;
    expect(first).toHaveAccessibleName(/: присутній$/);
    fireEvent.click(first);
    await waitFor(() => expect(rowsOf(list)[0]).toHaveAccessibleName(/«н»/));
    fireEvent.click(rowsOf(list)[0]!);
    await waitFor(() => expect(rowsOf(list)[0]).toHaveAccessibleName(/«в»/));
    await waitFor(() => expect(status()).toHaveTextContent('Усе збережено'), TIMEOUT);
    fireEvent.click(rowsOf(list)[0]!);
    await waitFor(() => expect(rowsOf(list)[0]).toHaveAccessibleName(/: присутній/));
  });

  it('без звʼязку: «3 не синхронізовано», нічого не йде на сервер; звʼязок є — «Усе збережено», по рядку аудиту на студента', async () => {
    const posts: GradebookEntryBatchRequest[] = [];
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && request.url.includes('/entries/batch')) void request.clone().json().then((body) => posts.push(body as GradebookEntryBatchRequest));
    });
    const { list } = await openPage();
    const now = await api.get<JournalNowDto>('/me/journal/now');
    const pair = now.pair!;

    setOnline(false);
    for (const index of [1, 3, 5]) fireEvent.click(rowsOf(list)[index]!);
    await waitFor(() => expect(status()).toHaveTextContent('3 не синхронізовано'));
    expect(status()).toHaveTextContent('Немає звʼязку — надішлемо, щойно зʼявиться');
    expect(within(list).getAllByText('н')).toHaveLength(3);
    // пауза перед надсиланням минула, а без звʼязку пакет не пішов
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(posts).toHaveLength(0);

    setOnline(true);
    await waitFor(() => expect(status()).toHaveTextContent('Усе збережено'), TIMEOUT);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ atomic: false, source: 'OFFLINE_SYNC' });
    expect(posts[0]!.ops).toHaveLength(3);

    for (const index of [1, 3, 5]) {
      const student = pair.students[index]!;
      const rows = await history(student.gradebookId, student.columnId, student.student.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ op: 'CREATE', source: 'OFFLINE_SYNC' });
    }
    server.events.removeAllListeners();
  });

  it('довгий дотик і «⋯» відкривають усі позначки; вибір ставить позначку', async () => {
    const { list } = await openPage();
    const row = rowsOf(list)[2]!;
    fireEvent.pointerDown(row, { button: 0, pointerType: 'touch' });
    const sheet = await screen.findByRole('dialog', {}, { timeout: 2_000 });
    // відпускання після довгого дотику не змінює позначку
    fireEvent.pointerUp(row);
    fireEvent.click(row);
    expect(within(sheet).getByRole('button', { name: 'Присутній' })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(within(sheet).getByRole('button', { name: /Запізнився/ }));
    await waitFor(() => expect(rowsOf(list)[2]).toHaveAccessibleName(/«в», запізнився/));

    fireEvent.click(within(list).getAllByRole('button', { name: /^Інша позначка/, hidden: true })[2]!);
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('button', { name: /Запізнився/ })).toHaveAttribute('aria-current', 'true');
  });

  it('«Усі присутні» прибирає пропуски, а «Скасувати» повертає їх', async () => {
    const { list } = await openPage();
    const allPresent = screen.getByRole('button', { name: 'Усі присутні' });
    expect(allPresent).toBeDisabled();
    fireEvent.click(rowsOf(list)[0]!);
    fireEvent.click(rowsOf(list)[4]!);
    await waitFor(() => expect(within(list).getAllByText('н')).toHaveLength(2));
    await waitFor(() => expect(allPresent).toBeEnabled());

    fireEvent.click(allPresent);
    await waitFor(() => expect(within(list).queryAllByText('н')).toHaveLength(0));
    expect(undo.last?.message).toBe('Прибрано пропусків: 2');
    act(() => undo.last?.onUndo());
    await waitFor(() => expect(within(list).getAllByText('н')).toHaveLength(2));
  });

  it('клітинку тим часом змінив інший: обидва значення й рішення «Залишити моє»', async () => {
    const { list } = await openPage();
    const now = await api.get<JournalNowDto>('/me/journal/now');
    const student = now.pair!.students[0]!;
    const late = now.pair!.marks.find((mark) => mark.code === 'в')!;
    // інший викладач поставив «в», а на екрані ще порожня клітинка
    await api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${student.gradebookId}/entries/batch`, {
      atomic: false,
      source: 'GRID',
      ops: [{ opId: crypto.randomUUID(), columnId: student.columnId, studentId: student.student.id, baseVersion: null, markCode: late.code }],
    } satisfies GradebookEntryBatchRequest);

    fireEvent.click(rowsOf(list)[0]!);
    const decisions = await screen.findByRole('region', { name: 'Потрібне ваше рішення' }, TIMEOUT);
    expect(decisions).toHaveTextContent(/ви поставили «н», а в журналі вже «в»/);
    expect(status()).toHaveTextContent('1 відмітка потребує рішення');

    fireEvent.click(within(decisions).getByRole('button', { name: 'Залишити моє' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Потрібне ваше рішення' })).not.toBeInTheDocument(), TIMEOUT);
    await waitFor(() => expect(status()).toHaveTextContent('Усе збережено'), TIMEOUT);
    const rows = await history(student.gradebookId, student.columnId, student.student.id);
    expect(rows.map((row) => row.op)).toEqual(['UPDATE', 'CREATE']);
  });

  it('«Як у журналі» прибирає мою відмітку і показує серверне значення', async () => {
    const { list } = await openPage();
    const now = await api.get<JournalNowDto>('/me/journal/now');
    const student = now.pair!.students[0]!;
    await api.post(`/me/journal/gradebooks/${student.gradebookId}/entries/batch`, {
      atomic: false,
      source: 'GRID',
      ops: [{ opId: crypto.randomUUID(), columnId: student.columnId, studentId: student.student.id, baseVersion: null, markCode: 'в' }],
    } satisfies GradebookEntryBatchRequest);
    fireEvent.click(rowsOf(list)[0]!);
    const decisions = await screen.findByRole('region', { name: 'Потрібне ваше рішення' }, TIMEOUT);
    fireEvent.click(within(decisions).getByRole('button', { name: 'Як у журналі' }));
    await waitFor(() => expect(rowsOf(list)[0]).toHaveAccessibleName(/«в»/));
    expect(screen.queryByRole('region', { name: 'Потрібне ваше рішення' })).not.toBeInTheDocument();
  });
});

describe('Перекличка: інші стани', () => {
  it('без мережі відкриває збережений список пари з часом знімка', async () => {
    const first = await openPage();
    first.unmount();
    server.use(http.get(apiPath('/me/journal/now'), () => HttpResponse.error()));
    await openPage();
    expect(screen.getByText(/^Немає звʼязку — показуємо список, збережений о \d\d:\d\d$/)).toBeInTheDocument();
  });

  it('без мережі й без знімка — пояснення і «Спробувати ще раз»', async () => {
    server.use(http.get(apiPath('/me/journal/now'), () => HttpResponse.error()));
    setOnline(false);
    renderWithProviders(<AttendanceNowPage />, { route: '/me/journal/now' });
    expect(await screen.findByText(/^Немає звʼязку, а збереженого списку цієї пари на телефоні немає/, {}, TIMEOUT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати ще раз/ })).toBeInTheDocument();
  });

  it('до початку пари список лише для читання і пояснює, коли можна', async () => {
    setMockStandTime('2026-11-30T07:00:00Z');
    const { list } = await openPage();
    expect(screen.getByText('Відмітити можна з початку пари, о 09:40.')).toBeInTheDocument();
    expect(rowsOf(list)[0]).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Усі присутні' })).not.toBeInTheDocument();
  });

  it('пар попереду немає — спокійне речення', async () => {
    setMockStandTime('2026-12-30T10:00:00Z');
    renderWithProviders(<AttendanceNowPage />, { route: '/me/journal/now' });
    expect(await screen.findByText('Найближчими двома тижнями ваших пар немає.', {}, TIMEOUT)).toBeInTheDocument();
  });

  it('чужий стовпець — «Цієї пари немає серед ваших пар» і шлях до поточної', async () => {
    renderWithProviders(<AttendanceNowPage />, { route: '/me/journal/now?columnId=00000000-0000-4000-8000-000000000000' });
    expect(await screen.findByText('Цієї пари немає серед ваших пар.', {}, TIMEOUT)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити поточну пару' })).toHaveAttribute('href', '/me/journal/now');
  });
});
