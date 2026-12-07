import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import type { LoadItem } from '@/api/load';
import { DISCIPLINES, GROUPS, TEACHERS } from '@/mocks/fixtures';
import { ACTIVE_SEMESTER } from '@/mocks/fixtures/calendar';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { formatTeacherName } from '@/lib/teacher-name';
import { renderWithProviders } from '@/test/render';
import { LoadFormDialog } from './LoadForm';

const NB = ' ';

vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => resetMockStores());

/** Запити форми до API навантаження (метод і тіло) — щоб бачити, що «Зберегти» справді надсилає. */
const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
const onRequest = ({ request }: { request: Request }) => {
  if (!new URL(request.url).pathname.includes('/admin/load') || request.method === 'GET') return;
  void request
    .clone()
    .json()
    .then((body: Record<string, unknown>) => sent.push({ method: request.method, body }));
};
beforeEach(() => {
  sent.length = 0;
  server.events.on('request:start', onRequest);
});
afterEach(() => server.events.removeListener('request:start', onRequest));

const semester = ACTIVE_SEMESTER as CalendarSemester;
const unsplit = GROUPS.find((g) => (g.subgroups ?? []).length === 0) as (typeof GROUPS)[number];
const [first, second] = TEACHERS as [(typeof TEACHERS)[number], (typeof TEACHERS)[number]];
const english = DISCIPLINES[0] as (typeof DISCIPLINES)[number];

/** Запис за підгрупами з імпорту розкладу, хоча в довіднику група не поділена (так на стенді в 42 груп). */
const splitItem: LoadItem = {
  id: 'load-split',
  semesterId: semester.id,
  group: { id: unsplit.id, code: unsplit.code, course: unsplit.course },
  discipline: { id: english.id, shortName: english.shortName, name: english.name, color: null },
  lessonKind: 'MIXED',
  hoursPerWeek: 2,
  plannedHours: 32,
  planSource: 'AUTO',
  splitSubgroups: true,
  teachers: [
    { subgroup: 1, teacher: { id: first.id, shortName: first.shortName, displayName: first.displayName } },
    { subgroup: 2, teacher: { id: second.id, shortName: second.shortName, displayName: second.displayName } },
  ],
  requiredRoomType: null,
  preferredRoom: null,
  controlForm: 'NONE',
  source: 'TIMETABLE_DERIVED',
  pattern: { whole: 1, half: 0 },
  streamId: null,
  note: null,
  version: 0,
};

describe('форма навантаження', () => {
  it('у виборі викладача — «Прізвище І. Б.», як у таблиці навантаження', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <LoadFormDialog semester={ACTIVE_SEMESTER as CalendarSemester} item={null} defaultGroupId={null} open onOpenChange={() => undefined} />,
      { route: '/admin/load' },
    );
    await user.click(await screen.findByRole('combobox', { name: 'Викладач' }));
    expect(await screen.findByRole('option', { name: `Стахова О.${NB}А.` })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Стахова О.А.' })).not.toBeInTheDocument();
  });

  it('до вибору групи форма не рахує години: «Оберіть групу», без «У розкладі» й «рахує система»', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoadFormDialog semester={semester} item={null} defaultGroupId={null} open onOpenChange={() => undefined} />, {
      route: '/admin/load',
    });
    const group = await screen.findByRole('combobox', { name: /Група/ });
    expect(group).toHaveTextContent('Оберіть групу');
    expect(screen.getByText('Оберіть групу, щоб порахувати години за семестр.')).toBeInTheDocument();
    expect(screen.queryByText(/^У розкладі:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/рахує система/)).not.toBeInTheDocument();

    await user.click(group);
    await user.click((await screen.findAllByRole('option'))[0] as HTMLElement);
    expect(await screen.findByText(/^У розкладі:/)).toBeInTheDocument();
    expect(screen.getByText(/^Порожньо — рахує система/)).toBeInTheDocument();
  });

  it('новий запис без викладача зберігається: «Додати навантаження» не мовчить', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoadFormDialog semester={semester} item={null} defaultGroupId={unsplit.id} open onOpenChange={() => undefined} />, {
      route: '/admin/load',
    });
    await user.click(await screen.findByRole('combobox', { name: /Дисципліна/ }));
    await user.click((await screen.findAllByRole('option'))[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Додати навантаження' }));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'POST', body: { groupId: unsplit.id, teachers: [], splitSubgroups: false } });
  });

  it('запис за підгрупами показує обох викладачів і чесно каже, чому не збережеться, з виходом', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoadFormDialog semester={semester} item={splitItem} defaultGroupId={null} open onOpenChange={() => undefined} />, {
      route: '/admin/load',
    });
    const sub1 = await screen.findByRole('combobox', { name: 'Викладач 1 підгрупи' });
    await vi.waitFor(() => expect(sub1).toHaveTextContent(formatTeacherName(first, 'grid')));
    expect(screen.getByRole('combobox', { name: 'Викладач 2 підгрупи' })).toHaveTextContent(formatTeacherName(second, 'grid'));
    const split = screen.getByRole('checkbox', { name: 'Ділити групу на підгрупи' });
    expect(split).toBeEnabled();
    await screen.findByRole('link', { name: /довіднику груп/ });
    const note = `У довіднику група ${unsplit.code} не поділена на підгрупи`;
    expect(split).toHaveAccessibleDescription(new RegExp(note.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const link = screen.getByRole('link', { name: /Додайте підгрупи 1 і 2 в довіднику груп/ });
    expect(link).toHaveAttribute('href', `/admin/catalog/groups?q=${encodeURIComponent(unsplit.code)}`);

    // «Зберегти» не мовчить: помилка під прапорцем, фокус на ньому, запит не йде
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await vi.waitFor(() => expect(split).toHaveFocus());
    expect(split).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toHaveLength(0);

    // поділ можна зняти — тоді лишається один викладач на всю групу
    await user.click(split);
    expect(screen.queryByRole('link', { name: /довіднику груп/ })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Викладач' })).toBeInTheDocument();
  });

  it('збереження запису не губить його потік', async () => {
    const user = userEvent.setup();
    const item = { ...splitItem, splitSubgroups: false, teachers: [{ ...splitItem.teachers[0]!, subgroup: 0 }], streamId: 'stream-1' } as LoadItem;
    renderWithProviders(<LoadFormDialog semester={semester} item={item} defaultGroupId={null} open onOpenChange={() => undefined} />, {
      route: '/admin/load',
    });
    await user.type(await screen.findByRole('textbox', { name: 'Примітка' }), 'з програми');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ streamId: 'stream-1', note: 'з програми' });
  });

  it('очищені години — «Вкажіть години на тиждень», а не «Більше 0»', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoadFormDialog semester={semester} item={null} defaultGroupId={unsplit.id} open onOpenChange={() => undefined} />, {
      route: '/admin/load',
    });
    const hours = await screen.findByRole('spinbutton', { name: /Годин на тиждень/ });
    await user.clear(hours);
    await user.click(screen.getByRole('button', { name: 'Додати навантаження' }));
    const field = hours.closest('div')?.parentElement as HTMLElement;
    expect(await within(field).findByText('Вкажіть години на тиждень')).toBeInTheDocument();
    expect(screen.queryByText('Більше 0')).not.toBeInTheDocument();
  });
});
