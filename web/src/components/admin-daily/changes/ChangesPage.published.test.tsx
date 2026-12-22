/**
 * Рішення, яке вже в опублікованому розпорядженні: з його картки диспетчер ухвалює нове — воно йде у виправлення, —
 * а скасувавши нове, повертається до того, що в розпорядженні.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { AbsenceDto, ChangeDto, LessonView, OrderDto, TeacherDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { TEACHERS } from '@/mocks/fixtures';
import { templateLessons } from '@/mocks/handlers/admin-daily/lessons';
import { isTeacherFree } from '@/mocks/handlers/admin-daily/rules';
import { world } from '@/mocks/handlers/admin-daily/state';
import { resetMockStores } from '@/mocks/store';
import ChangesPage from '@/pages/admin/ChangesPage';
import { useWorkingDateStore } from '@/stores/date';
import { renderWithProviders } from '@/test/render';
import { gridTeacherName } from '../teacher-label';

/** Понеділок 09.11.2026, 07:40 за Києвом. Четвер — день без демо-відсутностей і демо-змін. */
const NOW = new Date('2026-11-09T05:40:00Z');
const DAY = '2026-11-12';
const WAIT = { timeout: 10_000 };
vi.setConfig({ testTimeout: 40_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
  useWorkingDateStore.getState().setDate(null);
});
afterEach(() => vi.useRealTimers());

type Taught = LessonView & { teacher: NonNullable<LessonView['teacher']> };

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`Немає: ${what}`);
  return value;
}

/** Пара всієї групи, у викладача якої цього дня вона одна. */
const lesson = must(
  templateLessons(DAY).find(
    (l): l is Taught => l.subgroup === 0 && l.teacher !== null && templateLessons(DAY).filter((other) => other.teacher?.id === l.teacher?.id).length === 1,
  ),
  'пара викладача з однією парою',
);
const freeTeacher = (except: readonly string[]): TeacherDto =>
  must(
    TEACHERS.find((t) => t.active && !except.includes(t.id) && isTeacherFree(world(), t.id, DAY, lesson.pair)),
    'вільний викладач',
  );

async function publish(): Promise<OrderDto> {
  const draft = await api.get<OrderDto>('/admin/orders/draft', { date: DAY });
  return api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
}

/** Викладач відсутній, його пару віддали `substitute`, розпорядження вийшло. */
async function published(kind: 'REPLACE_TEACHER' | 'CANCEL' = 'REPLACE_TEACHER') {
  const absence = await api.post<AbsenceDto>('/admin/absences', {
    teacherId: lesson.teacher.id,
    dateFrom: DAY,
    dateTo: DAY,
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
  });
  const substitute = freeTeacher([lesson.teacher.id]);
  const change = await api.post<ChangeDto>('/admin/changes', {
    kind,
    date: DAY,
    groupId: lesson.group.id,
    pairFrom: lesson.pair,
    originalLessonId: lesson.id,
    newTeacherId: kind === 'CANCEL' ? null : substitute.id,
    reasonCode: 'ABSENT',
    absenceId: absence.id,
  });
  if (change.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${change.id}/confirm`);
  const order = await publish();
  return { substitute, change, order, absence };
}

function show(change: ChangeDto) {
  return renderWithProviders(
    <>
      <ChangesPage />
      <ConfirmDialogHost />
    </>,
    { route: `/admin/changes?date=${DAY}&change=${change.id}` },
  );
}
const card = () => screen.findByRole('region', { name: 'Рішення щодо пари' }, WAIT);
const changesOfDay = () => api.get<ChangeDto[]>('/admin/changes', { date: DAY });

describe('рішення з опублікованого розпорядження', () => {
  it('«Змінити рішення»: форма про цю саму пару, без вибору групи й дати', async () => {
    const { change, substitute } = await published();
    const user = userEvent.setup();
    show(change);
    await user.click(await within(await card()).findByRole('button', { name: 'Змінити рішення' }));

    const dialog = await screen.findByRole('dialog', { name: 'Змінити рішення' });
    const modes = within(dialog).getByRole('radiogroup', { name: 'Що змінити' });
    expect(within(modes).getAllByRole('radio')).toHaveLength(3);
    for (const mode of ['Інша аудиторія', 'Інший викладач', 'Пари не буде']) expect(within(modes).getByRole('radio', { name: mode })).toBeEnabled();
    expect(within(dialog).queryByRole('combobox', { name: /Група/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Дата/)).not.toBeInTheDocument();
    expect(dialog).toHaveAccessibleDescription(new RegExp(`^${lesson.group.code}, .+Розпорядження вже опубліковане, тож нове рішення піде у виправлення\\.$`));
    // пара одна — її вже обрано, і це пара замінника, а не відсутнього
    const own = await within(dialog).findByRole('radio', { name: new RegExp(lesson.discipline.shortName) }, WAIT);
    expect(own).toBeChecked();
    expect(own).toHaveTextContent(gridTeacherName(substitute));
  });

  it('«Пари не буде» замість заміни: картка каже, що піде у виправлення, а скасування повертає рішення з розпорядження', async () => {
    const { change, substitute } = await published();
    const user = userEvent.setup();
    show(change);
    await user.click(await within(await card()).findByRole('button', { name: 'Змінити рішення' }));
    const dialog = await screen.findByRole('dialog', { name: 'Змінити рішення' });
    await within(dialog).findByRole('radio', { name: new RegExp(lesson.discipline.shortName) }, WAIT);
    await user.click(within(dialog).getByRole('radio', { name: 'Пари не буде' }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти зміну' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Змінити рішення' })).not.toBeInTheDocument(), WAIT);

    const next = must((await changesOfDay()).find((c) => c.kind === 'CANCEL'), 'нове рішення');
    expect(next).toMatchObject({ status: 'CONFIRMED', original: { teacher: { id: substitute.id } } });
    await waitFor(async () => expect(await card()).toHaveTextContent(/Піде у виправлення\. У розпорядженні поки що: /), WAIT);
    expect(await card()).toHaveTextContent(gridTeacherName(substitute));

    await user.click(within(await card()).getByRole('button', { name: 'Ще дії з рішенням' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Скасувати рішення?' });
    expect(confirm).toHaveTextContent('Лишиться рішення з опублікованого розпорядження.');
    await user.click(within(confirm).getByRole('button', { name: 'Скасувати рішення' }));
    expect(await within(await card()).findByRole('button', { name: 'Змінити рішення' }, WAIT)).toBeInTheDocument();
    expect(await card()).not.toHaveTextContent('Піде у виправлення');
  });

  it('після виправлення посилання на перше рішення відкриває ту саму пару з чинним', async () => {
    const { change, substitute, order } = await published();
    const placed = must(world().changes.get(change.id), 'перша зміна');
    const next = freeTeacher([lesson.teacher.id, substitute.id]);
    const lessons = (await api.get<{ days: { lessons: LessonView[] }[] }>(`/public/schedule/group/${lesson.group.id}`, { from: DAY, to: DAY })).days.flatMap((d) => d.lessons);
    const second = await api.post<ChangeDto>('/admin/changes', {
      kind: 'REPLACE_TEACHER',
      date: DAY,
      groupId: lesson.group.id,
      pairFrom: lesson.pair,
      originalLessonId: must(lessons.find((l) => l.changeId === placed.id), 'пара з розпорядження').id,
      newTeacherId: next.id,
      reasonCode: 'ABSENT',
    });
    if (second.status === 'PENDING_CONFIRMATION') await api.post(`/admin/changes/${second.id}/confirm`);
    expect(await publish()).toMatchObject({ id: order.id, revision: 2 });

    show(change);
    await waitFor(async () => expect(await card()).toHaveTextContent(gridTeacherName(next)), WAIT);
    expect(await card()).toHaveTextContent(/До виправлення було: /);
    expect(within(await card()).getByRole('button', { name: 'Змінити рішення' })).toBeInTheDocument();
  });

  it('«Повернути пару», якої не буде: додаткова пара тієї ж дисципліни на тому ж місці', async () => {
    const { change } = await published('CANCEL');
    const user = userEvent.setup();
    show(change);
    await user.click(await within(await card()).findByRole('button', { name: 'Повернути пару' }));
    const dialog = await screen.findByRole('dialog', { name: 'Повернути пару' });
    expect(dialog).toHaveAccessibleDescription(/пара повернеться додатковою — окремим рядком у виправленні\.$/);
    expect(within(dialog).getByRole('button', { name: new RegExp(`^${lesson.pair} пара`) })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Дисципліна/ })).toHaveTextContent(lesson.discipline.shortName), WAIT);
    // відсутнього викладача не підставляємо: у списку він перший, але обрати можна лише вільних на цій парі
    const teacher = within(dialog).getByRole('combobox', { name: /Викладач/ });
    expect(teacher).not.toHaveTextContent(gridTeacherName(lesson.teacher));
    expect(within(dialog).getByText('Обрати можна лише вільних на цій парі')).toBeInTheDocument();
    expect(within(dialog).queryByRole('radiogroup', { name: 'Що змінити' })).not.toBeInTheDocument();
    await user.click(teacher);
    const options = await screen.findAllByRole('option', {}, WAIT);
    expect(options[0]).toHaveTextContent(`${gridTeacherName(lesson.teacher)}Веде за розкладом. Відсутній(я)`);
    expect(options[0]).toHaveAttribute('aria-disabled', 'true');
    for (const option of options) {
      if (option.getAttribute('aria-disabled') !== 'true') expect(option).toHaveTextContent('Вільний(а)');
    }
  });

  it('відсутній таки прийшов: опубліковане лишається в «Інших змінах», а «Повернути пару» одразу підставляє його', async () => {
    const { change } = await published('CANCEL');
    const user = userEvent.setup();
    show(change);
    await card();
    await user.click(screen.getByRole('button', { name: /^Дії з відсутністю/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Викладач на місці — скасувати' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Викладач на місці — скасувати відсутність?' });
    expect(confirm).toHaveTextContent('Опубліковані лишаться: змінити їх можна тут само, в «Інших змінах».');
    await user.click(within(confirm).getByRole('button', { name: 'Скасувати відсутність' }));
    // рядка відсутнього вже немає — рішення видно в «Інших змінах»
    await user.click(await screen.findByRole('button', { name: /^Дії зі зміною/ }, WAIT));
    await user.click(await screen.findByRole('menuitem', { name: 'Повернути пару' }));
    const dialog = await screen.findByRole('dialog', { name: 'Повернути пару' });
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: /Викладач/ })).toHaveTextContent(gridTeacherName(lesson.teacher)), WAIT);
    await user.click(within(dialog).getByRole('button', { name: 'Повернути пару' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Повернути пару' })).not.toBeInTheDocument(), WAIT);
    expect((await changesOfDay()).find((c) => c.kind === 'ADDITIONAL')).toMatchObject({
      pairFrom: lesson.pair,
      new: { teacher: { id: lesson.teacher.id }, discipline: { id: lesson.discipline.id } },
    });
  });
});
