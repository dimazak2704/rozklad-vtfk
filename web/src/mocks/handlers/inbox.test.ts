import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { InboxPageDto, InboxUnreadDto } from '@/api/inbox';
import { addMockInboxItem } from './inbox';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('запит мав завершитися помилкою');
}

const page = (params: Record<string, string | number> = {}) => api.get<InboxPageDto>('/notify/inbox', params);
const unread = () => api.get<InboxUnreadDto>('/notify/inbox/unread-count');

describe('GET /api/notify/inbox', () => {
  it('віддає сповіщення новіші спершу й гортає курсором без повторів', async () => {
    addMockInboxItem({ kind: 'CURATOR_DAILY', title: 'Найновіше', createdAt: '2026-11-20T12:00:00Z' });

    const first = await page({ limit: 2 });
    expect(first.items.map((item) => item.title)).toEqual(['Найновіше', 'Нові оцінки за сьогодні']);
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await page({ limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('некоректні курсор і ліміт — 400 з полем', async () => {
    expect((await failure(page({ cursor: 'зіпсований' }))).fieldErrors()).toHaveProperty('cursor');
    expect((await failure(page({ limit: 0 }))).status).toBe(400);
    expect((await failure(page({ limit: 51 }))).fieldErrors()).toHaveProperty('limit');
  });
});

describe('позначки «прочитано»', () => {
  it('прочитане одне, повтор нічого не змінює, невідоме — 404', async () => {
    expect(await unread()).toEqual({ unread: 2 });
    const [newest] = (await page()).items;

    expect(await api.post<InboxUnreadDto>(`/notify/inbox/${newest!.id}/read`)).toEqual({ unread: 1 });
    expect(await api.post<InboxUnreadDto>(`/notify/inbox/${newest!.id}/read`)).toEqual({ unread: 1 });
    expect((await failure(api.post('/notify/inbox/00000000-0000-4000-8000-000000000000/read'))).status).toBe(404);
  });

  it('«прочитати все» лишає нуль непрочитаних', async () => {
    expect(await api.post<InboxUnreadDto>('/notify/inbox/read-all')).toEqual({ unread: 0 });
    expect((await page()).items.every((item) => item.read)).toBe(true);
  });
});
