import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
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
