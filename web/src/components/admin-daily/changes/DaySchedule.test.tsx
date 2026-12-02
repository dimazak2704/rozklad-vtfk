import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LessonView, ScheduleDto } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_TEACHERS } from '@/mocks/fixtures/lesson-options';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { DayScheduleStrip, DayScheduleToggle } from './DaySchedule';

const DAY = '2026-11-09';
const lesson = { ...FIXTURE_LESSON, subgroup: 0 }; // 1М, 3 пара, Ін.мова
const teacher = FIXTURE_TEACHERS.balun;

const at = (pair: number, patch: Partial<LessonView> = {}): LessonView => ({ ...FIXTURE_LESSON, id: `l-${pair}`, pair, subgroup: 0, ...patch });

function schedule(lessons: LessonView[]): ScheduleDto {
  return {
    owner: { type: 'GROUP', id: 'x', label: 'x' },
    from: DAY,
    to: DAY,
    days: [{ date: DAY, weekday: 1, weekdayLabel: 'ПОНЕДІЛОК', parity: 'NUMERATOR', studyDay: true, note: null, lessons }],
  };
}

const ukr = { id: 'd-u', shortName: 'Укр.мова', name: 'Українська мова', color: null };

function serve({ group = [at(2, { discipline: ukr }), at(3)], ofTeacher = [at(5, { group: { id: 'g-2', code: '4КІ2', course: 4 } })] } = {}) {
  server.use(
    http.get(apiPath('/public/schedule/group/:id'), () => HttpResponse.json(schedule(group))),
    http.get(apiPath('/public/schedule/teacher/:id'), () => HttpResponse.json(schedule(ofTeacher))),
  );
}

beforeEach(() => resetMockStores());

describe('«Розклад дня»', () => {
  it('пари кандидата й групи 1–8, пара, яку заміняють, підсвічена', async () => {
    serve();
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    const candidate = await screen.findByRole('list', { name: 'Балунь' });
    const group = screen.getByRole('list', { name: '1М' });
    expect(within(candidate).getAllByRole('listitem')).toHaveLength(8);
    expect(within(candidate).getByText('5 пара: 4КІ2 · Ін.мова · ауд. 110')).toBeInTheDocument();
    expect(within(candidate).getByText('3 пара: вільний(а) — пара, яку заміняють')).toBeInTheDocument();
    expect(within(group).getByText('2 пара: Укр.мова · ауд. 110')).toBeInTheDocument();
    expect(within(group).getByText('3 пара: Ін.мова · ауд. 110 — пара, яку заміняють')).toBeInTheDocument();
    expect(within(group).getByText('4 пара: немає пари')).toBeInTheDocument();
    const replaced = within(group).getAllByRole('listitem')[2];
    expect(replaced).toHaveClass('border-accent');
  });

  it('у кандидата цього дня пар немає — так і сказано; варіант без викладача — лише група', async () => {
    serve({ ofTeacher: [] });
    const { unmount } = renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    expect(await screen.findByText('цього дня пар немає')).toBeInTheDocument();
    unmount();
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={null} />);
    expect(await screen.findByRole('list', { name: '1М' })).toBeInTheDocument();
    expect(screen.getAllByRole('list')).toHaveLength(1);
  });

  it('поки вантажиться — силует; помилка — речення і повтор', async () => {
    let fail = true;
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), () => (fail ? problem({ status: 500, detail: 'Збій' }) : HttpResponse.json(schedule([at(3)])))),
      http.get(apiPath('/public/schedule/teacher/:id'), () => HttpResponse.json(schedule([]))),
    );
    const user = userEvent.setup();
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    expect(screen.getByRole('status', { name: 'Завантажуємо розклад дня…' })).toBeInTheDocument();
    expect(await screen.findByText('Не вдалося завантажити розклад дня.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Спробувати ще' }));
    expect(await screen.findByRole('list', { name: '1М' })).toBeInTheDocument();
  });

  it('перемикач згорнутий, доки його не натиснули; aria-expanded каже стан', async () => {
    serve();
    const group = vi.fn();
    server.use(
      http.get(apiPath('/public/schedule/group/:id'), () => {
        group();
        return HttpResponse.json(schedule([at(3)]));
      }),
    );
    function Harness() {
      const [open, setOpen] = useState(false);
      return <DayScheduleToggle open={open} onOpenChange={setOpen} date={DAY} lesson={lesson} teacher={teacher} />;
    }
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const toggle = screen.getByRole('button', { name: 'Розклад дня' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(group).not.toHaveBeenCalled();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('list', { name: '1М' })).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByRole('list', { name: '1М' })).not.toBeInTheDocument();
  });
});
