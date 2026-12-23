import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { TimetableVersionDto } from '@/api/types';
import { notify } from '@/components/ui';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { PublishDialog } from './PublishDialog';

const semester = { id: 's1', name: 'Осінь 2026', startsOn: '2026-09-01', endsOn: '2026-12-31' };

function version(hardConflicts: number): TimetableVersionDto {
  return {
    id: 'v1',
    semesterId: 's1',
    name: 'Чернетка',
    status: 'DRAFT',
    source: 'MANUAL',
    effectiveFrom: null,
    publishedAt: null,
    publishedBy: null,
    generationJobId: null,
    notes: null,
    createdAt: '2026-11-01T08:00:00Z',
    lessonCount: 10,
    hardConflicts,
    softWarnings: 0,
    metrics: null,
  };
}

function renderDialog(hardConflicts: number, others: TimetableVersionDto[] = []) {
  renderWithProviders(
    <PublishDialog
      version={version(hardConflicts)}
      versions={[version(hardConflicts), ...others]}
      onOpenChange={() => {}}
      onPublished={() => {}}
      semester={semester}
      today="2026-11-10"
      hardConflicts={[]}
      onShowConflicts={() => {}}
    />,
  );
}

describe('PublishDialog: фокус при відкритті', () => {
  it('без конфліктів — у полі дати', async () => {
    renderDialog(0);
    await waitFor(() => expect(screen.getByRole('textbox', { name: /Діє з/ })).toHaveFocus());
  });

  it('з жорсткими конфліктами — на кнопці «Показати конфлікти в сітці»', async () => {
    renderDialog(2);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Показати конфлікти в сітці' })).toHaveFocus());
  });
});

describe('PublishDialog: що стане з чинною версією', () => {
  const current: TimetableVersionDto = {
    ...version(0),
    id: 'v0',
    name: 'Осінній',
    status: 'PUBLISHED',
    effectiveFrom: '2026-09-01',
    publishedAt: '2026-08-31T07:00:00Z',
  };
  const effects = () => screen.getAllByRole('listitem').map((item) => item.textContent?.replace(/\s/g, ' '));

  it('нова діє з понеділка — названо останній день поточної; з сьогоднішньою датою — лише архів', async () => {
    renderDialog(0, [current]);
    expect(effects()[0]).toBe('Поточна версія діятиме до 15 листопада 2026, потім піде в архів — її можна буде переглядати й копіювати.');
    const user = userEvent.setup();
    const date = screen.getByRole('textbox', { name: /Діє з/ });
    await user.clear(date);
    await user.type(date, '10.11.2026');
    await user.tab();
    await waitFor(() => expect(effects()[0]).toBe('Поточна опублікована версія піде в архів — її можна буде переглядати й копіювати.'));
  });

  it('перша публікація семестру про попередню версію не каже', () => {
    renderDialog(0);
    expect(effects()[0]).toMatch(/^Заняття з 16 листопада 2026/);
  });
});

describe('PublishDialog: що лишилося після публікації', () => {
  const conflicts = (count: number, text: string) => Array.from({ length: count }, (_, i) => ({ type: 'TEACHER', severity: 'HARD', message: `${text} ${i + 1}` }));

  /** Заголовок і опис сповіщення після публікації (нерозривні пробіли — як звичайні). */
  async function publishWith(changes: number, pending: number): Promise<{ title: string; description: string }> {
    server.use(
      http.post(apiPath('/admin/timetable/versions/:id/publish'), () =>
        HttpResponse.json({ materializedLessons: 10, keptLessons: 0, conflicts: conflicts(changes, 'заміна'), pendingDecisions: conflicts(pending, 'пара') }),
      ),
    );
    const warning = vi.spyOn(notify, 'warning').mockReturnValue('toast');
    renderDialog(0);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Опублікувати' }));
    await waitFor(() => expect(warning).toHaveBeenCalledOnce());
    const [title, options] = warning.mock.calls[0] as [string, { description: string }];
    warning.mockRestore();
    return { title: title.replace(/\s/g, ' '), description: options.description.replace(/\s/g, ' ') };
  }

  it.each([
    [1, '1 заміна конфліктує'],
    [2, '2 заміни конфліктують'],
    [5, '5 замін конфліктують'],
  ])('%i: заміни узгоджено з числом', async (count, words) => {
    expect((await publishWith(count, 0)).title).toBe(`Версію «Чернетка» опубліковано, але ${words} з новим розкладом`);
  });

  it.each([
    [1, '1 пара лишилась'],
    [2, '2 пари лишились'],
    [5, '5 пар лишилось'],
  ])('%i: пари з відкритими рішеннями узгоджено з числом', async (count, words) => {
    expect((await publishWith(0, count)).title).toBe(`Версію «Чернетка» опубліковано; ${words} зі старого розкладу через відкриті рішення`);
  });

  it('є і конфлікти, і відкриті рішення — названо обидва', async () => {
    const { title, description } = await publishWith(1, 2);
    expect(title).toContain('1 заміна конфліктує з новим розкладом');
    expect(description).toMatch(/заміна 1\. Ще 2 пари лишились зі старого розкладу через відкриті рішення: пара 1; пара 2$/);
  });
});
