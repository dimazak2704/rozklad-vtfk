import { screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeDto } from '@/api/types';
import { notify } from '@/components/ui';
import { teacherNamed } from '@/mocks/fixtures';
import { changesForTeacher } from '@/mocks/handlers/public';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { linkedChange } from './linked-change';
import { MyUpcomingChanges } from './MyUpcomingChanges';
import { SubstitutionRequests } from './SubstitutionRequests';

const krentsin = teacherNamed('Кренцін');
/** Понеділок, 9 листопада, 10:05 за Києвом. */
const NOW = new Date('2026-11-09T08:05:00Z');
const TODAY = '2026-11-09';

function request(): ChangeDto {
  const found = changesForTeacher(krentsin.id, NOW).find((change) => change.status === 'PENDING_CONFIRMATION');
  if (!found) throw new Error('у демо-даних немає запиту на заміну');
  return found;
}

describe('linkedChange: посилання з листа на запит, що вже не чекає відповіді', () => {
  it('запит ще чекає — його показують самі «Запити на заміну», окремого речення немає', () => {
    const change = request();
    expect(linkedChange([change], change.id, TODAY)).toEqual({ kind: 'waiting' });
  });

  it('уже підтверджено — рядок у «Моїх замінах» і стан словом', () => {
    const change = { ...request(), status: 'CONFIRMED' } as ChangeDto;
    const state = linkedChange([change], change.id, TODAY);
    expect(state.kind).toBe('listed');
    expect(state).toMatchObject({ message: 'Цей запит уже не чекає відповіді', description: expect.stringMatching(/: підтверджено$/) });
  });

  it('відмовився, скасовано, минула, не знайдено — одним реченням, що сталося', () => {
    const base = request();
    expect(linkedChange([{ ...base, status: 'DECLINED' }], base.id, TODAY)).toMatchObject({ kind: 'gone', message: 'Ви вже відмовилися від цієї заміни' });
    expect(linkedChange([{ ...base, status: 'CANCELLED' }], base.id, TODAY)).toMatchObject({ kind: 'gone', message: 'Цю заміну скасовано' });
    expect(linkedChange([{ ...base, status: 'CONFIRMED', date: '2026-11-02' }], base.id, TODAY)).toMatchObject({ kind: 'gone', message: 'Ця заміна вже минула' });
    expect(linkedChange([base], '00000000-0000-0000-0000-000000000000', TODAY)).toMatchObject({ kind: 'gone', message: 'Цього запиту вже немає' });
  });

  it('блок пар і додаткова пара — своїми іменами', () => {
    const block = { ...request(), kind: 'BLOCK' } as ChangeDto;
    expect(linkedChange([{ ...block, status: 'DECLINED' }], block.id, TODAY)).toMatchObject({ message: 'Ви вже відмовилися від цього блоку пар' });
    expect(linkedChange([{ ...block, status: 'CANCELLED' }], block.id, TODAY)).toMatchObject({ message: 'Цей блок пар скасовано' });
    const extra = { ...block, kind: 'ADDITIONAL', status: 'CONFIRMED', date: '2026-11-02' } as ChangeDto;
    expect(linkedChange([extra], extra.id, TODAY)).toMatchObject({ message: 'Ця додаткова пара вже минула' });
  });
});

describe('«Мої заміни» за посиланням з листа', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('підтверджений запит: рядок прокручено в поле зору, а сповіщення каже, що відповідати вже не треба', async () => {
    const confirmed = { ...request(), status: 'CONFIRMED' } as ChangeDto;
    server.use(http.get(apiPath('/me/changes'), () => Response.json([confirmed])));
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const info = vi.spyOn(notify, 'info');
    renderWithProviders(<MyUpcomingChanges />, { route: `/me?change=${confirmed.id}` });
    expect(await screen.findByText('Підтверджено')).toBeInTheDocument();
    const row = document.getElementById(`change-${confirmed.id}`);
    expect(row).not.toBeNull();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(row);
    expect(info).toHaveBeenCalledWith('Цей запит уже не чекає відповіді', { description: expect.stringMatching(/: підтверджено$/) });
  });

  it('невідомий чи скасований запит: одне речення замість тиші', async () => {
    const info = vi.spyOn(notify, 'info');
    renderWithProviders(<MyUpcomingChanges />, { route: '/me?change=00000000-0000-0000-0000-000000000000' });
    await waitFor(() => expect(info).toHaveBeenCalledWith('Цього запиту вже немає', expect.objectContaining({ description: expect.any(String) })));
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('запит, що чекає відповіді, показують «Запити на заміну» — «Мої заміни» мовчать', async () => {
    const waiting = request();
    const info = vi.spyOn(notify, 'info');
    renderWithProviders(
      <>
        <SubstitutionRequests teacherId={krentsin.id} />
        <MyUpcomingChanges />
      </>,
      { route: `/me?change=${waiting.id}` },
    );
    expect(await screen.findAllByRole('article', { name: /^Запит на заміну/ })).not.toHaveLength(0);
    await waitFor(() => expect(document.getElementById(`change-${waiting.id}`)).not.toBeNull());
    expect(info).not.toHaveBeenCalled();
  });
});
