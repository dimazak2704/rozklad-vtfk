import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ChangesNote } from './ChangesNote';
import type { ChangedLesson } from './schedule-utils';

const changeOn = (date: string, id: string) => ({ day: { date }, lesson: { id } }) as ChangedLesson;
const change = changeOn('2026-11-10', 'tue');

/** Клітинка розкладу; `LessonCell` позначає її тим самим `data-lesson`. */
const cell = (id: string, name: string) => (
  <button type="button" data-lesson={id}>
    {name}
  </button>
);

/** jsdom не рахує розкладку: клітинка «видима», якщо має прямокутник. */
const showAll = () =>
  document.querySelectorAll('button').forEach((b) => vi.spyOn(b, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList));

describe('ChangesNote: перехід до зміни', () => {
  const region = createRef<HTMLDivElement>();
  const onOpenDay = vi.fn();
  const view = (props: { items?: ChangedLesson[]; view?: 'week' | 'day'; date?: string; today?: string }, cells?: ReactNode) => (
    <>
      <div ref={region}>{cells}</div>
      <ChangesNote items={[change]} view="week" today="2026-11-09" weekRegion={region} onOpenDay={onOpenDay} currentWeek {...props} />
    </>
  );
  const press = () => userEvent.setup().click(screen.getByRole('button', { name: /цього тижня/ }));

  beforeEach(() => onOpenDay.mockClear());

  it('тиждень: фокус на клітинку зміни, хоч яка це зміна (і блок пар)', async () => {
    renderWithProviders(view({}, [cell('mon', 'Математика'), cell('tue', 'Блок пар')]));
    showAll();
    await press();
    expect(screen.getByRole('button', { name: 'Блок пар' })).toHaveFocus();
    expect(onOpenDay).not.toHaveBeenCalled();
  });

  it('прихована клітинка (інший варіант сітки) не береться: відкриває день зміни', async () => {
    renderWithProviders(view({}, cell('tue', 'Заміна')));
    await press();
    expect(onOpenDay).toHaveBeenCalledWith('2026-11-10');
  });

  it('день зміни вже на екрані: натискання веде фокус до її клітинки, а не мовчить', async () => {
    renderWithProviders(view({ view: 'day', date: '2026-11-10' }, cell('tue', 'Заміна')));
    showAll();
    await press();
    expect(screen.getByRole('button', { name: 'Заміна' })).toHaveFocus();
    expect(onOpenDay).not.toHaveBeenCalled();
  });

  it('інший день: спершу відкриває день зміни, а щойно він на екрані — фокус на її клітинку', async () => {
    const { rerender } = renderWithProviders(view({ view: 'day', date: '2026-11-12' }, cell('thu', 'Пари не буде')));
    showAll();
    await press();
    expect(onOpenDay).toHaveBeenCalledWith('2026-11-10');
    expect(screen.getByRole('button', { name: 'Пари не буде' })).not.toHaveFocus();

    // сторінка показала вівторок (адреса змінилась): клітинка заміни отримує фокус
    rerender(view({ view: 'day', date: '2026-11-10' }, cell('tue', 'Заміна')));
    showAll();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Заміна' })).toHaveFocus());
  });

  it('веде до найближчої зміни від сьогодні, а не до вчорашньої; коли попереду немає — до першої за тиждень', async () => {
    const items = [changeOn('2026-11-10', 'tue'), changeOn('2026-11-11', 'wed'), changeOn('2026-11-13', 'fri')];
    const { rerender } = renderWithProviders(view({ items, view: 'day', date: '2026-11-12', today: '2026-11-11' }));
    await press();
    expect(onOpenDay).toHaveBeenLastCalledWith('2026-11-11');
    rerender(view({ items: items.slice(0, 2), view: 'day', date: '2026-11-12', today: '2026-11-12' }));
    await press();
    expect(onOpenDay).toHaveBeenLastCalledWith('2026-11-10');
  });
});
