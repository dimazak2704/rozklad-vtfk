import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createRef } from 'react';
import { renderWithProviders } from '@/test/render';
import { ChangesNote } from './ChangesNote';
import { isThisWeek } from './schedule-params';
import type { ChangedLesson } from './schedule-utils';

// рядку потрібні лише кількість і день першої зміни
const change = { day: { date: '2026-11-10' } } as ChangedLesson;

describe('ChangesNote', () => {
  it('поточний тиждень — «цього тижня»', () => {
    renderWithProviders(<ChangesNote items={[change, change]} view="week" today="2026-11-09" weekRegion={createRef()} onOpenDay={() => {}} currentWeek />);
    expect(screen.getByRole('button')).toHaveTextContent('2 заміни цього тижня');
  });

  it('інший тиждень — нейтральне «на тижні», без «цього тижня»', () => {
    renderWithProviders(<ChangesNote items={[change]} view="week" today="2026-11-09" weekRegion={createRef()} onOpenDay={() => {}} currentWeek={false} />);
    expect(screen.getByRole('button')).toHaveTextContent('1 заміна на тижні');
    expect(screen.queryByText(/цього тижня/)).not.toBeInTheDocument();
  });

  it('isThisWeek: за календарем, а не за днем, з якого відкрилася сторінка', () => {
    const week = { from: '2026-11-16', to: '2026-11-20' };
    expect(isThisWeek('2026-11-19', week)).toBe(true);
    expect(isThisWeek('2026-11-22', week)).toBe(true);
    expect(isThisWeek('2026-11-13', week)).toBe(false);
    // увечері в пʼятницю сторінка відкриває вже наступний тиждень: «цього тижня» про нього було б неправдою
    expect(isThisWeek('2026-11-20', { from: '2026-11-23', to: '2026-11-27' })).toBe(false);
  });
});
