import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChangeView, ScheduleDto } from '@/api/types';
import type { ChangeGroup } from '@/components/public/changes/changes-filter';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { DEMO_WEEK } from '@/pages/dev/demo-data';
import { renderWithProviders } from '@/test/render';

vi.mock('./usePhoneLayout', () => ({ usePhoneLayout: () => true }));

const lesson = DEMO_WEEK.days[0]!.lessons[0]!;

beforeAll(() => {
  // vaul ловить вказівник на шторці; jsdom цього не вміє
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

describe('LessonCell на телефоні: шторка деталей окремою частиною коду', () => {
  it('до дотику шторки немає; дотик довантажує її і відкриває, закриття повертає фокус на пару', async () => {
    const { LessonCell } = await import('./LessonCell');
    const user = userEvent.setup();
    renderWithProviders(<LessonCell lesson={lesson} />);
    const cell = screen.getByRole('button', { name: new RegExp(lesson.discipline.shortName) });
    expect(cell).toHaveAttribute('aria-haspopup', 'dialog');
    expect(cell).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(cell);
    expect(await screen.findByRole('dialog', { name: /^Деталі:/ })).toBeInTheDocument();
    expect(cell).toHaveAttribute('aria-expanded', 'true');

    await user.click(screen.getByRole('button', { name: 'Закрити' }));
    await vi.waitFor(() => expect(cell).toHaveAttribute('aria-expanded', 'false'));
  });

  it('шторка не завантажилась — дотик пояснює це, а не мовчить', async () => {
    vi.resetModules();
    vi.doMock('./LessonSheet', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const notify = { error: vi.fn() };
    vi.doMock('../ui/toast', () => ({ notify }));
    const { LessonCell } = await import('./LessonCell');
    const user = userEvent.setup();
    renderWithProviders(<LessonCell lesson={lesson} />);
    const cell = screen.getByRole('button', { name: new RegExp(lesson.discipline.shortName) });

    await user.click(cell);
    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledWith('Не вдалося відкрити деталі пари', undefined, expect.anything()));
    expect(cell).toHaveAttribute('aria-expanded', 'false');
    await user.click(cell);
    expect(notify.error).toHaveBeenCalledTimes(2);
    vi.doUnmock('./LessonSheet');
    vi.doUnmock('../ui/toast');
  });
});

describe('LessonSheet: вміст-функція (рядок замін)', () => {
  it('функція отримує закриття шторки: перехід з картки закриває шторку', async () => {
    const { LessonSheet } = await import('./LessonSheet');
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <LessonSheet
        open
        onOpenChange={onOpenChange}
        label="Деталі: тест"
        content={(onNavigate) => (
          <button type="button" onClick={onNavigate}>
            Перейти
          </button>
        )}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Перейти' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('рядок замін на телефоні: дотик відкриває шторку з карткою пари, посилання «Група» закриває її', async () => {
    const substituted = { ...lesson, pair: 1, kind: 'SUBSTITUTED', changeId: 'c1', subgroup: 0 } as const;
    const schedule = {
      owner: { type: 'GROUP', id: lesson.group.id, label: lesson.group.code },
      from: '2026-11-16',
      to: '2026-11-20',
      days: [{ date: '2026-11-19', weekday: 'THURSDAY', weekdayLabel: 'ЧЕТВЕР', parity: 'NUMERATOR', studyDay: true, note: null, lessons: [substituted] }],
    } as unknown as ScheduleDto;
    server.use(http.get(apiPath('/public/schedule/group/:id'), () => HttpResponse.json(schedule)));
    const row: ChangeView = {
      pairLabel: '1',
      rowType: 'REPLACEMENT',
      from: { discipline: 'ФК', teacher: 'Феліксов' },
      to: { discipline: lesson.discipline.shortName, teacher: null },
      reasonText: null,
      room: null,
      subgroupNote: null,
      orderNumber: 63,
    };
    const groups = [{ group: lesson.group, items: [row] }] as unknown as ChangeGroup[];
    const { ChangesList } = await import('@/components/public/changes/ChangesList');
    const user = userEvent.setup();
    renderWithProviders(<ChangesList groups={groups} date="2026-11-19" myGroupIds={new Set()} mainOrderNumber={63} />);

    const trigger = screen.getByRole('button', { name: /1 пара/ });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: new RegExp(`^Деталі: .*1 пара, ${lesson.group.code}$`) });
    const groupLink = await within(sheet).findByRole('link', { name: new RegExp(`^${lesson.group.code}`) });
    await user.click(groupLink);
    await vi.waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
  });
});
