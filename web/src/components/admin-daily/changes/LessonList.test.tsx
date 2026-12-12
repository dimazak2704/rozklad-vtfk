import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AbsenceDto, ChangeDto, ChangeKind, LessonView } from '@/api/types';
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

  // розклад віддає звільнену пару скасованою (kind CANCELLED) і тоді, коли її замінили іншою дисципліною
  const vacated: LessonView = { ...FIXTURE_LESSON, kind: 'CANCELLED', reasonText: 'взаємна заміна' };
  const decided = (kind: ChangeKind, change: ChangeDto | null = null): TeacherGroup => ({
    absence,
    days: [
      {
        date: '2026-11-09',
        entries: [
          {
            absence,
            item: { date: '2026-11-09', lesson: vacated, decision: { changeId: 'c', status: 'APPLIED', kind }, asSubstitute: false },
            state: 'applied',
            change,
          },
        ],
      },
    ],
  });
  async function hoverCard(target: TeacherGroup): Promise<HTMLElement> {
    renderWithProviders(
      <LessonList group={target} showDates={false} selectedKey={null} pulsing={new Set()} onSelect={vi.fn()} onEditAbsence={vi.fn()} onCancelAbsence={vi.fn()} />,
    );
    fireEvent.pointerEnter(screen.getByRole('button', { name: /1М/ }), { pointerType: 'mouse' });
    await vi.advanceTimersByTimeAsync(600);
    return (await screen.findByRole('link', { name: /розклад викладача/ })).closest('dl')?.parentElement as HTMLElement;
  }

  it('пару замінили іншою дисципліною — картка не каже «Пари не буде» всупереч рядку «У розпорядженні»', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const card = await hoverCard(decided('REPLACE_DISCIPLINE'));
      expect(card).not.toHaveTextContent('Пари не буде');
      expect(card).not.toHaveTextContent('взаємна заміна');
      expect(card.querySelector('.line-through')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('пару скасували — картка так і каже: «Пари не буде»', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const card = await hoverCard(decided('CANCEL'));
      expect(card).toHaveTextContent('Пари не буде');
      expect(card.querySelector('.line-through')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // «вичитано»: без нової дисципліни пару знімають, з новою — на її місці інша пара
  const finished = (discipline: ChangeDto['new']['discipline']): ChangeDto =>
    ({ id: 'c', kind: 'DISCIPLINE_FINISHED', new: { discipline, teacher: null } }) as unknown as ChangeDto;

  it('«вичитано» без нової дисципліни — пари не буде, картка так і каже', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const card = await hoverCard(decided('DISCIPLINE_FINISHED', finished(null)));
      expect(card).toHaveTextContent('Пари не буде');
      expect(card.querySelector('.line-through')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('«вичитано» з новою дисципліною — пара буде, «Пари не буде» немає', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const card = await hoverCard(decided('DISCIPLINE_FINISHED', finished(FIXTURE_LESSON.discipline)));
      expect(card).not.toHaveTextContent('Пари не буде');
      expect(card.querySelector('.line-through')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
