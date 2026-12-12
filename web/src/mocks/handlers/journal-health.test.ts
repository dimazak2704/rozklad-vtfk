import { describe, expect, it } from 'vitest';
import type { JournalNowDto } from '@/api/attendance';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { JournalHealthDto } from '@/api/journal-health';
import { setMockGradebookViewer } from './gradebook';
import { setMockStandTime } from './meta';

/** Понеділок 30.11.2026, 10:00 за Києвом: 1 пара дня вже скінчилась. */
const MONDAY_10 = '2026-11-30T08:00:00Z';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('Запит мав завершитися помилкою');
}

describe('мок «Стану журналів»', () => {
  it('мої журнали: порожні минулі пари з мок-журналу, кожна моя відкривається в перекличці', async () => {
    setMockStandTime(MONDAY_10);
    const health = await api.get<JournalHealthDto>('/me/reports/reconciliation');

    expect(health.today).toBe('2026-11-30');
    expect(health.rows.length).toBeGreaterThan(0);
    expect(health.totals.rows).toBe(health.rows.length);
    expect(health.totals.emptyPairs).toBe(health.rows.reduce((sum, row) => sum + row.journal.emptyCount, 0));
    // спершу рядки з проблемами
    const firstClean = health.rows.findIndex((row) => row.issues.length === 0);
    if (firstClean >= 0) expect(health.rows.slice(firstClean).every((row) => row.issues.length === 0)).toBe(true);
    for (const row of health.rows) {
      expect(row.journal.emptyPairs.every((pair) => pair.date <= health.today)).toBe(true);
      if (row.ledger) expect(row.journal.heldHours).toBe(row.ledger.fact);
    }

    const mine = health.rows.flatMap((row) => row.journal.emptyPairs).find((pair) => pair.mine);
    expect(mine, 'у демо-журналах є невідмічена моя пара').toBeDefined();
    const now = await api.get<JournalNowDto>('/me/journal/now', { columnId: mine!.columnId });
    expect(now.pair).toMatchObject({ date: mine!.date, number: mine!.pair });
  });

  it('адмін бачить журнали коледжу без ролі; чужий семестр — 404', async () => {
    setMockStandTime(MONDAY_10);
    setMockGradebookViewer({ teacherId: null, admin: true });
    const health = await api.get<JournalHealthDto>('/admin/reports/reconciliation');

    expect(health.rows.length).toBeGreaterThan(0);
    expect(health.rows.every((row) => row.role === null)).toBe(true);
    expect(health.rows.every((row) => row.journal.emptyPairs.every((pair) => !pair.mine))).toBe(true);
    expect((await failure(api.get('/admin/reports/reconciliation', { semesterId: 'інший' }))).status).toBe(404);
  });
});
