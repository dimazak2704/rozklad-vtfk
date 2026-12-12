import { describe, expect, it } from 'vitest';
import type { GradebookEntryDto } from '@/api/types';
import {
  coalesce,
  intendedMarkCode,
  isDue,
  isExpired,
  OP_TTL_MS,
  rejectAll,
  RETRY_MAX_MS,
  retryLater,
  settle,
  type Ctx,
  type QueuedOp,
  type RollCallChange,
} from './coalesce';

let ids = 0;
const ctx = (now = 1_000): Ctx => ({ now, newId: () => `op-${(ids += 1)}` });

const change = (markCode: string | null, base: RollCallChange['base'] = { version: null, markCode: null }, extra: Partial<RollCallChange> = {}): RollCallChange => ({
  owner: 'teacher-a',
  gradebookId: 'gb-1',
  columnId: 'col-1',
  studentId: 'st-1',
  base,
  markCode,
  offline: false,
  ...extra,
});

const entry = (version: number, markId: string | null): GradebookEntryDto => ({
  id: 'e-1',
  columnId: 'col-1',
  studentId: 'st-1',
  grade: null,
  markId,
  comment: null,
  labelId: null,
  overrideReason: null,
  version,
  updatedAt: '2026-11-30T08:05:00Z',
  updatedBy: 'Кренцін М. Д.',
});

const CODES: Record<string, string> = { 'm-n': 'н', 'm-v': 'в' };
const markCodeOf = (e: GradebookEntryDto | null) => (e?.markId ? (CODES[e.markId] ?? null) : null);

function queued(markCode: string | null, extra: Partial<QueuedOp> = {}): QueuedOp {
  return { ...(coalesce(undefined, change(markCode), ctx()) as QueuedOp), ...extra };
}

describe('coalesce: дотик на чергову дію', () => {
  it('перший дотик — нова дія з версією, яку бачив викладач', () => {
    const op = coalesce(undefined, change('н', { version: 3, markCode: null }), ctx(500));
    expect(op).toMatchObject({ key: 'col-1:st-1', baseVersion: 3, baseMarkCode: null, markCode: 'н', sent: false, state: 'queued', createdAt: 500 });
    expect(op?.opId).toMatch(/^op-/);
  });

  it('дотик без зміни значення нічого не ставить у чергу', () => {
    expect(coalesce(undefined, change('н', { version: 2, markCode: 'н' }), ctx())).toBeNull();
  });

  it('ще не надіслана дія: перший baseVersion і той самий opId, останнє значення', () => {
    const first = coalesce(undefined, change('н', { version: 3, markCode: null }), ctx()) as QueuedOp;
    // екран уже показує «н» з тією самою версією сервера: наступний дотик несе ту саму базу
    const second = coalesce(first, change('в', { version: 3, markCode: null }), ctx(2_000)) as QueuedOp;
    expect(second).toMatchObject({ opId: first.opId, baseVersion: 3, markCode: 'в', updatedAt: 2_000, createdAt: first.createdAt });
  });

  it('повернення до значення сервера прибирає ненадіслану дію (присутній → «н» → «в» → присутній)', () => {
    const first = coalesce(undefined, change('н'), ctx()) as QueuedOp;
    const second = coalesce(first, change('в'), ctx()) as QueuedOp;
    expect(coalesce(second, change(null), ctx())).toBeNull();
  });

  it('надіслана без відповіді дія не міняє opId: нове значення чекає в followUp', () => {
    const sent = queued('н', { sent: true });
    const next = coalesce(sent, change('в'), ctx()) as QueuedOp;
    expect(next).toMatchObject({ opId: sent.opId, markCode: 'н', followUp: { markCode: 'в' } });
    expect(intendedMarkCode(next)).toBe('в');
    // повернули те, що вже надіслано, — followUp не потрібен
    expect(coalesce(next, change('н'), ctx())?.followUp).toBeNull();
  });

  it('дотик по конфлікту чи відхиленій дії — нова дія від того, що зараз на сервері', () => {
    const conflict = queued('н', { state: 'conflict', current: entry(7, 'm-v') });
    const resolved = coalesce(conflict, change('н', { version: 7, markCode: 'в' }), ctx()) as QueuedOp;
    expect(resolved).toMatchObject({ state: 'queued', baseVersion: 7, baseMarkCode: 'в', markCode: 'н' });
    expect(resolved.opId).not.toBe(conflict.opId);
    expect(coalesce(queued('н', { state: 'rejected' }), change(null), ctx())).toBeNull();
  });

  it('дія іншого облікового запису ніколи не продовжується', () => {
    const foreign = queued('н', { owner: 'teacher-b' });
    const own = coalesce(foreign, change('в'), ctx()) as QueuedOp;
    expect(own).toMatchObject({ owner: 'teacher-a', markCode: 'в' });
    expect(own.opId).not.toBe(foreign.opId);
  });

  it('офлайн-дотик позначає дію офлайновою (пакет піде як OFFLINE_SYNC)', () => {
    const op = coalesce(queued('н'), change('в', undefined, { offline: true }), ctx()) as QueuedOp;
    expect(op.offline).toBe(true);
  });
});

describe('settle: результат пакета', () => {
  it('APPLIED і DUPLICATE знімають дію й віддають клітинку з сервера', () => {
    const op = queued('н');
    expect(settle(op, { opId: op.opId, status: 'APPLIED', entry: entry(1, 'm-n') }, ctx(), markCodeOf)).toEqual({ next: null, entry: entry(1, 'm-n') });
    expect(settle(op, { opId: op.opId, status: 'DUPLICATE', entry: null }, ctx(), markCodeOf)).toEqual({ next: null, entry: null });
  });

  it('після застосування followUp стає новою дією від версії з відповіді', () => {
    const op = queued('н', { sent: true, followUp: { markCode: 'в' } });
    const { next } = settle(op, { opId: op.opId, status: 'APPLIED', entry: entry(4, 'm-n') }, ctx(9_000), markCodeOf);
    expect(next).toMatchObject({ baseVersion: 4, baseMarkCode: 'н', markCode: 'в', followUp: null, sent: false, attempts: 0, nextAttemptAt: 9_000 });
    expect(next?.opId).not.toBe(op.opId);
  });

  it('CONFLICT чекає рішення з обома значеннями, а якщо на сервері вже те саме — знімається', () => {
    const op = queued('н', { sent: true, followUp: { markCode: 'в' } });
    const { next } = settle(op, { opId: op.opId, status: 'CONFLICT', current: entry(5, 'm-n') }, ctx(), markCodeOf);
    expect(next).toMatchObject({ state: 'conflict', markCode: 'в', followUp: null, current: entry(5, 'm-n') });
    expect(settle(queued('в'), { opId: 'x', status: 'CONFLICT', current: entry(5, 'm-v') }, ctx(), markCodeOf).next).toBeNull();
  });

  it('REJECTED зберігає причину сервера', () => {
    const op = queued('н');
    const problem = { code: 'PAIR_NOT_STARTED', detail: 'Пара ще не почалася.' };
    expect(settle(op, { opId: op.opId, status: 'REJECTED', problem }, ctx(), markCodeOf).next).toMatchObject({ state: 'rejected', problem });
    expect(settle(op, { opId: op.opId, status: 'REJECTED' }, ctx(), markCodeOf).next?.problem?.code).toBe('REJECTED');
  });

  it('rejectAll — та сама причина для кожної дії пакета', () => {
    expect(rejectAll(queued('н', { followUp: { markCode: 'в' } }), { code: 'JOURNAL_NOT_OWNER', detail: '…' }, ctx())).toMatchObject({
      state: 'rejected',
      markCode: 'в',
      followUp: null,
    });
  });
});

describe('повтори й строк дії', () => {
  it('пауза росте експонентою до 5 хв, і дія вважається, можливо, застосованою', () => {
    let op = queued('н');
    const delays: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      op = retryLater(op, ctx(0), true, () => 0.5);
      delays.push(op.nextAttemptAt);
    }
    expect(delays.slice(0, 4)).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(Math.max(...delays)).toBe(RETRY_MAX_MS);
    expect(op).toMatchObject({ sent: true, attempts: 12, offline: true });
    expect(retryLater(queued('н'), ctx(), false).sent).toBe(false);
  });

  it('isDue — лише дії в черзі, чия пауза минула', () => {
    expect(isDue(queued('н', { nextAttemptAt: 100 }), 100)).toBe(true);
    expect(isDue(queued('н', { nextAttemptAt: 101 }), 100)).toBe(false);
    expect(isDue(queued('н', { state: 'conflict' }), 10_000)).toBe(false);
  });

  it('дія старша за 7 днів застаріла', () => {
    const op = queued('н', { createdAt: 0 });
    expect(isExpired(op, OP_TTL_MS)).toBe(false);
    expect(isExpired(op, OP_TTL_MS + 1)).toBe(true);
  });
});
