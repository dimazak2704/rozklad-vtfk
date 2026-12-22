import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeDto, LessonView, ScheduleDto } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_PARTNER, FIXTURE_TEACHERS } from '@/mocks/fixtures/lesson-options';
import { openChange } from '@/mocks/fixtures/open-change';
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

function serve({
  group = [at(2, { discipline: ukr }), at(3)],
  ofTeacher = [at(5, { group: { id: 'g-2', code: '4КІ2', course: 4 } })],
  changes = [] as ChangeDto[],
} = {}) {
  server.use(
    http.get(apiPath('/public/schedule/group/:id'), () => HttpResponse.json(schedule(group))),
    http.get(apiPath('/public/schedule/teacher/:id'), () => HttpResponse.json(schedule(ofTeacher))),
    http.get(apiPath('/admin/changes'), () => HttpResponse.json(changes)),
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
      http.get(apiPath('/admin/changes'), () => HttpResponse.json([])),
    );
    const user = userEvent.setup();
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    expect(screen.getByRole('status', { name: 'Завантажуємо розклад дня…' })).toBeInTheDocument();
    expect(await screen.findByText('Не вдалося завантажити розклад дня.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Спробувати ще' }));
    expect(await screen.findByRole('list', { name: '1М' })).toBeInTheDocument();
  });

  it('фонове оновлення не вдалося — смужка лишається, а рядок під нею каже про збій', async () => {
    serve();
    const { queryClient } = renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    expect(await screen.findByRole('list', { name: '1М' })).toBeInTheDocument();
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), () => problem({ status: 503, detail: 'Збій' })),
      http.get(apiPath('/admin/changes'), () => problem({ status: 503, detail: 'Збій' })),
    );
    await act(() => queryClient.refetchQueries());
    expect(screen.getByRole('list', { name: '1М' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Балунь' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Не вдалося оновити розклад дня, показано попередні дані.');
  });

  it('рішення дня, ще не опубліковані, видно: заміна кандидата на іншій парі й пара групи, яку вже віддали', async () => {
    // Балунь уже заміняє 4КІ2 на 2 парі (прохання надіслано), а 2 пару 1М віддано Ганзі
    const ki2 = { id: 'g-2', code: '4КІ2', course: 4 };
    serve({
      ofTeacher: [],
      changes: [
        openChange({ group: ki2, originalLessonId: 'l-ki2-2', pairFrom: 2, pairTo: 2, newTeacher: teacher }),
        openChange({ originalLessonId: 'l-2', pairFrom: 2, pairTo: 2, newTeacher: FIXTURE_TEACHERS.hanza }),
      ],
    });
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    const candidate = await screen.findByRole('list', { name: 'Балунь' });
    expect(within(candidate).getByText('2 пара: 4КІ2 · Ін.мова · ауд. 110 · рішення дня, ще не в розпорядженні')).toBeInTheDocument();
    expect(screen.queryByText('цього дня пар немає')).not.toBeInTheDocument();
    const group = screen.getByRole('list', { name: '1М' });
    expect(within(group).getByText('2 пара: Ін.мова · ауд. 110 · рішення дня, ще не в розпорядженні')).toBeInTheDocument();
  });

  it('пару кандидата на цій парі вже звільнило рішення — не збіг; обʼєднання з його ж парою — теж не збіг', async () => {
    const own = at(3, { id: 'l-own-3', group: { id: 'g-2', code: '4КІ2', course: 4 } });
    serve({ ofTeacher: [own], changes: [openChange({ kind: 'CANCEL', originalLessonId: 'l-own-3', pairFrom: 3, pairTo: 3 })] });
    const { unmount } = renderWithProviders(<DayScheduleStrip date={DAY} lesson={lesson} teacher={teacher} />);
    const freed = (await screen.findByRole('list', { name: 'Балунь' })).querySelectorAll('li')[2];
    expect(freed).not.toHaveClass('border-change');
    expect(freed).toHaveTextContent('3 пара: вільний(а) — пара, яку заміняють');
    unmount();

    // «Обʼєднати підгрупи»: кандидат веде 2 п/г саме на цій парі — це та пара, до якої приєднують
    const subgroupLesson = { ...lesson, subgroup: 1 };
    serve({ ofTeacher: [FIXTURE_PARTNER] });
    const merge = renderWithProviders(
      <DayScheduleStrip date={DAY} lesson={subgroupLesson} teacher={FIXTURE_TEACHERS.mozharovska} ignoreLessonId={FIXTURE_PARTNER.id} />,
    );
    const partnerCell = (await screen.findByRole('list', { name: 'Можаровська' })).querySelectorAll('li')[2];
    expect(partnerCell).toHaveClass('border-accent');
    expect(partnerCell).not.toHaveClass('border-change');
    merge.unmount();

    // а справжній збіг — бурштином
    serve({ ofTeacher: [FIXTURE_PARTNER] });
    renderWithProviders(<DayScheduleStrip date={DAY} lesson={subgroupLesson} teacher={FIXTURE_TEACHERS.mozharovska} />);
    expect((await screen.findByRole('list', { name: 'Можаровська' })).querySelectorAll('li')[2]).toHaveClass('border-change');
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
