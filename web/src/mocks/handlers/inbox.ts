/**
 * Центр сповіщень (CONTRACTS §6, notification `/api/notify/inbox/**`): сторінки «новіші спершу» з курсором,
 * лічильник непрочитаних, «прочитано» і «прочитати все». Після кожної зміни мок шле `inbox.changed {unread}`,
 * як core пересилає подію notification.
 *
 * Мок не бачить облікового запису (як handlers/email.ts): одна скринька на фіктивного користувача.
 * ДЕМО-дані: синтетичні сповіщення без імен людей.
 */
import { http, HttpResponse } from 'msw';
import type { InboxItemDto, InboxPageDto, InboxUnreadDto } from '@/api/inbox';
import { emitServerEvent } from '../events';
import { mockId } from '../ids';
import { apiPath, badRequest, notFound } from '../kit';
import { createMockCollection } from '../store';

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const NOT_FOUND = 'Сповіщення не знайдено. Можливо, його вже видалено.';
const BAD_CURSOR = 'Некоректна позиція списку. Оновіть сповіщення й гортайте знову.';

// ДЕМО-записи, не факт із документів
const seed = (): InboxItemDto[] => [
  {
    id: mockId('inbox', 'grades-digest'),
    kind: 'STUDENT_GRADES_DIGEST',
    title: 'Нові оцінки за сьогодні',
    body: 'Дві нові оцінки: СТП і КМ. Відкрийте «Мої оцінки», щоб побачити, як вийшла оцінка.',
    link: '/s',
    createdAt: '2026-11-20T09:40:00Z',
    read: false,
  },
  {
    id: mockId('inbox', 'substitution'),
    kind: 'STUDENT_SUBSTITUTION',
    title: 'Заміна на 3-й парі',
    body: 'Завтра 3-ю пару проведе інший викладач, аудиторія та сама.',
    link: '/s',
    createdAt: '2026-11-20T08:15:00Z',
    read: false,
  },
  {
    id: mockId('inbox', 'document-ready'),
    kind: 'DOCUMENT_READY',
    title: 'Документ готовий',
    body: 'Список групи сформовано. Його можна завантажити.',
    link: null,
    createdAt: '2026-11-19T14:05:00Z',
    read: true,
  },
];

const items = createMockCollection<InboxItemDto>('Сповіщення', seed);

/** Новіші спершу; за однакового часу — більший id (як `ORDER BY created_at DESC, id DESC`). */
function newestFirst(): InboxItemDto[] {
  return items.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

const unread = (): InboxUnreadDto => ({ unread: items.all().filter((item) => !item.read).length });

function announce(): InboxUnreadDto {
  const count = unread();
  emitServerEvent('inbox.changed', count);
  return count;
}

/** Курсор мока — id останнього показаного сповіщення в base64url (для клієнта він непрозорий, як і в сервера). */
const encodeCursor = (id: string): string => btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeCursor(cursor: string): string | null {
  try {
    return atob(cursor.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
}

/** Додати сповіщення в скриньку мока (для інших мок-областей і тестів); шле `inbox.changed`. */
export function addMockInboxItem(item: Pick<InboxItemDto, 'kind' | 'title'> & Partial<InboxItemDto>): InboxItemDto {
  const created = items.insert({
    id: item.id ?? mockId('inbox', crypto.randomUUID()),
    createdAt: item.createdAt ?? new Date().toISOString(),
    read: item.read ?? false,
    kind: item.kind,
    title: item.title,
    body: item.body ?? null,
    link: item.link ?? null,
  });
  announce();
  return created;
}

export const handlers = [
  http.get(apiPath('/notify/inbox'), ({ request }) => {
    const url = new URL(request.url);
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return badRequest('Перевірте виділені поля.', [{ field: 'limit', message: `Від 1 до ${MAX_LIMIT}.` }]);
    }
    const all = newestFirst();
    let start = 0;
    const cursor = url.searchParams.get('cursor');
    if (cursor) {
      const afterId = decodeCursor(cursor);
      const index = afterId === null ? -1 : all.findIndex((item) => item.id === afterId);
      if (index < 0) return badRequest('Перевірте виділені поля.', [{ field: 'cursor', message: BAD_CURSOR }]);
      start = index + 1;
    }
    const page = all.slice(start, start + limit);
    const last = page.at(-1);
    const body: InboxPageDto = {
      items: page,
      nextCursor: last && start + limit < all.length ? encodeCursor(last.id) : null,
    };
    return HttpResponse.json(body);
  }),

  http.get(apiPath('/notify/inbox/unread-count'), () => HttpResponse.json(unread())),

  http.post(apiPath('/notify/inbox/read-all'), () => {
    const changed = items.all().filter((item) => !item.read);
    for (const item of changed) items.update(item.id, (current) => ({ ...current, read: true }));
    return HttpResponse.json(changed.length > 0 ? announce() : unread());
  }),

  http.post(apiPath('/notify/inbox/:id/read'), ({ params }) => {
    const item = items.find(String(params.id));
    if (!item) return notFound(NOT_FOUND);
    if (item.read) return HttpResponse.json(unread());
    items.update(item.id, (current) => ({ ...current, read: true }));
    return HttpResponse.json(announce());
  }),
];
