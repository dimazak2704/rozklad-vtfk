import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AbsenceDto } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_TEACHERS } from '@/mocks/fixtures/lesson-options';
import { renderWithProviders } from '@/test/render';
import type { TeacherGroup } from '../model';
import { LessonList } from './LessonList';

const absence: AbsenceDto = {
  id: 'a-krysak',
  teacher: FIXTURE_TEACHERS.krysak,
  dateFrom: '2026-11-09',
  dateTo: '2026-11-09',
  pairs: null,
  reasonCategory: 'SICK_LEAVE',
  comment: null,
  source: 'ADMIN',
  status: 'ACTIVE',
  createdBy: 'admin',
  createdAt: '2026-11-09T04:00:00Z',
  version: 0,
};

const group: TeacherGroup = {
  absence,
  days: [
    {
      date: '2026-11-09',
      entries: [{ absence, item: { date: '2026-11-09', lesson: FIXTURE_LESSON, decision: null, asSubstitute: false }, state: 'uncovered', change: null }],
    },
  ],
};

describe('пари відсутнього', () => {
  it('картка при наведенні веде на розклади в новій вкладці: екран рішення лишається', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderWithProviders(
        <LessonList group={group} showDates={false} selectedKey={null} pulsing={new Set()} onSelect={vi.fn()} onEditAbsence={vi.fn()} onCancelAbsence={vi.fn()} />,
      );
      fireEvent.pointerEnter(screen.getByRole('button', { name: /1М/ }), { pointerType: 'mouse' });
      await vi.advanceTimersByTimeAsync(600);
      const teacher = await screen.findByRole('link', { name: /розклад викладача \(нова вкладка\)$/ });
      expect(teacher).toHaveAttribute('target', '_blank');
      expect(teacher).toHaveAttribute('rel', 'noopener');
      for (const link of screen.getAllByRole('link')) expect(link).toHaveAttribute('target', '_blank');
    } finally {
      vi.useRealTimers();
    }
  });
});
