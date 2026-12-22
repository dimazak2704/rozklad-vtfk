/**
 * «Змінити відсутність» і 409 `stale-data`: діалог перечитує відсутність із сервера, підставляє свіжі
 * дані в поля, яких диспетчер не чіпав, і друге «Зберегти зміни» проходить з новою версією.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { AffectedLesson } from '@/api/admin-daily';
import { api } from '@/api/client';
import { STALE_DATA_MESSAGE } from '@/api/errors';
import type { AbsenceDto, AbsenceRequest, LessonView, TeacherDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { TEACHERS } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { AbsenceDialog } from './AbsenceDialog';

const request = (absence: AbsenceDto, patch: Partial<AbsenceRequest> = {}): AbsenceRequest => ({
  teacherId: absence.teacher.id,
  dateFrom: absence.dateFrom,
  dateTo: absence.dateTo,
  pairs: absence.pairs,
  reasonCategory: absence.reasonCategory,
  comment: absence.comment,
  version: absence.version,
  ...patch,
});

async function someAbsence(): Promise<AbsenceDto> {
  const list = await api.get<AbsenceDto[]>('/admin/absences', { from: '2026-09-01', to: '2026-12-30' });
  const absence = list[0];
  if (!absence) throw new Error('у моку немає відсутностей');
  return absence;
}

function renderDialog(absence: AbsenceDto, onSaved = vi.fn()) {
  renderWithProviders(
    <AbsenceDialog open onOpenChange={() => undefined} date={absence.dateFrom} semester={null} absence={absence} onSaved={onSaved} />,
  );
  return onSaved;
}

describe('AbsenceDialog: відсутність щойно змінив хтось інший', () => {
  it('після 409 підставляє свіжі дані, а друге «Зберегти зміни» проходить', async () => {
    const user = userEvent.setup();
    const snapshot = await someAbsence();
    // колега змінив коментар, поки диспетчер тримав діалог відкритим
    const foreign = await api.put<AbsenceDto>(`/admin/absences/${snapshot.id}`, request(snapshot, { comment: 'Уточнив колега' }));
    const onSaved = renderDialog(snapshot);

    await user.click(screen.getByRole('button', { name: 'Зберегти зміни' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(STALE_DATA_MESSAGE);
    // поле, якого диспетчер не чіпав, тепер показує свіже значення з сервера
    await waitFor(() => expect(screen.getByLabelText('Коментар')).toHaveValue('Уточнив колега'));
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Зберегти зміни' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [saved, created, before] = onSaved.mock.calls[0] as [AbsenceDto, boolean, AbsenceDto | null];
    expect(created).toBe(false);
    expect(saved.version).toBe(foreign.version + 1);
    expect(saved.comment).toBe('Уточнив колега');
    // журнал скасовуватиме до свіжого стану, а не до знімка зі сторінки
    expect(before).toMatchObject({ id: snapshot.id, version: foreign.version, comment: 'Уточнив колега' });
  });

  it('свою правку диспетчера не губить: змінене ним поле лишається, решта — свіжі', async () => {
    const user = userEvent.setup();
    const snapshot = await someAbsence();
    // колега змінив причину, а диспетчер тим часом пише коментар
    const reason = snapshot.reasonCategory === 'SICK_LEAVE' ? 'BUSINESS_TRIP' : 'SICK_LEAVE';
    await api.put(`/admin/absences/${snapshot.id}`, request(snapshot, { reasonCategory: reason }));
    const onSaved = renderDialog(snapshot);

    const comment = screen.getByLabelText('Коментар');
    await user.clear(comment);
    await user.type(comment, 'Подзвонив о 7:40');
    await user.click(screen.getByRole('button', { name: 'Зберегти зміни' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(STALE_DATA_MESSAGE);
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Причина/ })).toHaveTextContent(reason === 'SICK_LEAVE' ? 'Лікарняний' : 'Відрядження'));
    expect(comment).toHaveValue('Подзвонив о 7:40');

    await user.click(screen.getByRole('button', { name: 'Зберегти зміни' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0]?.[0]).toMatchObject({ comment: 'Подзвонив о 7:40', reasonCategory: reason });
  });

  it('відсутність тим часом скасували — каже про це прямо, а не «повторіть дію»', async () => {
    const user = userEvent.setup();
    const snapshot = await someAbsence();
    await api.put(`/admin/absences/${snapshot.id}`, request(snapshot, { comment: 'Уточнив колега' }));
    await api.delete(`/admin/absences/${snapshot.id}`);
    renderDialog(snapshot);

    await user.click(screen.getByRole('button', { name: 'Зберегти зміни' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Цю відсутність уже скасували');
  });
});

describe('AbsenceDialog: дати', () => {
  function renderNew() {
    renderWithProviders(<AbsenceDialog open onOpenChange={() => undefined} date="2026-12-03" semester={null} onSaved={vi.fn()} />);
  }

  it('показує дати як у розпорядженнях — «03.12.2026», за будь-якої мови браузера', () => {
    renderNew();
    expect(screen.getByRole('textbox', { name: /^Від/ })).toHaveValue('03.12.2026');
    expect(screen.getByRole('textbox', { name: /^По/ })).toHaveValue('03.12.2026');
  });

  it('«По» тягнеться за «Від», якщо та стала пізніше', async () => {
    const user = userEvent.setup();
    renderNew();
    const from = screen.getByRole('textbox', { name: /^Від/ });
    await user.clear(from);
    await user.type(from, '05.12.2026');
    await user.tab();
    expect(from).toHaveValue('05.12.2026');
    expect(screen.getByRole('textbox', { name: /^По/ })).toHaveValue('05.12.2026');
  });

  it('недописана дата — помилка українською, а не запит з поламаною датою', async () => {
    const user = userEvent.setup();
    renderNew();
    const to = screen.getByRole('textbox', { name: /^По/ });
    await user.clear(to);
    await user.type(to, '31.02');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Додати відсутність' }));
    expect(await screen.findByText('Вкажіть дату завершення')).toBeInTheDocument();
  });
});

const DAY = '2026-11-20';
const TEACHER = TEACHERS.find((t) => t.active) as TeacherDto;

/** Пара викладача в розкладі: код групи — щоб упізнати рядок. */
const taught = (pair: number, code: string, patch: Partial<LessonView> = {}): LessonView =>
  ({
    id: `l-${pair}-${code}`,
    pair,
    kind: 'REGULAR',
    group: { id: `g-${code}`, code, course: 1 },
    subgroup: 0,
    discipline: { id: 'd-1', shortName: 'Матем.', name: 'Математика', color: null },
    teacher: TEACHER,
    ...patch,
  }) as unknown as LessonView;

function teaches(...lessons: LessonView[]) {
  server.use(
    http.get(apiPath('/public/schedule/teacher/:id'), () => HttpResponse.json({ days: [{ date: DAY, lessons }] })),
  );
}

function renderForm(absence: AbsenceDto | null = null) {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <>
      <AbsenceDialog open onOpenChange={onOpenChange} date={DAY} semester={null} absence={absence} onSaved={vi.fn()} />
      <ConfirmDialogHost />
    </>,
  );
  return onOpenChange;
}

async function pickTeacher(user: UserEvent) {
  await user.click(screen.getByRole('combobox', { name: /Викладач/ }));
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${TEACHER.displayName.split(' ')[0] ?? ''}`) }));
}
const preview = () => screen.getByRole('complementary');

describe('AbsenceDialog: які пари зачепить', () => {
  it('рахує лише пари, які відбудуться: зняті й віддані розпорядженням — ні', async () => {
    teaches(taught(1, '1ОБ', { kind: 'CANCELLED' }), taught(1, '2ОБ', { kind: 'ADDITIONAL' }), taught(3, '3ОБ'), taught(4, '4ОБ', { kind: 'CANCELLED' }));
    const user = userEvent.setup();
    renderForm();
    await pickTeacher(user);
    await waitFor(() => expect(preview()).toHaveTextContent(/Потрібні рішення для 2\sпар/));
    expect(within(preview()).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['Пт, 20.1112ОБ · Матем.', 'Пт, 20.1133ОБ · Матем.']);
  });

  it('усі пари вже зняті чи віддані — нових рішень не потрібно, а не «пар немає»', async () => {
    teaches(taught(1, '1ОБ', { kind: 'CANCELLED' }));
    const user = userEvent.setup();
    renderForm();
    await pickTeacher(user);
    await waitFor(() => expect(preview()).toHaveTextContent('Нових рішень не потрібно.'));
    expect(preview()).not.toHaveTextContent('пар у викладача немає');
  });

  it('«Окремі пари»: доки жодної не обрано — просить обрати; на обраних занять немає — так і каже', async () => {
    teaches(taught(1, '1ОБ'));
    const user = userEvent.setup();
    renderForm();
    await pickTeacher(user);
    await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
    expect(preview()).toHaveTextContent('Оберіть пари, які викладач пропустить.');
    await user.click(screen.getByRole('button', { name: /^5 пара/ }));
    await waitFor(() => expect(preview()).toHaveTextContent('На цих парах занять немає.'));
    await user.click(screen.getByRole('button', { name: /^1 пара/ }));
    expect(preview()).toHaveTextContent(/Потрібні рішення для 1\sпари/);
  });

  it('хибні дати й задовгий проміжок — різні підказки', async () => {
    teaches();
    const user = userEvent.setup();
    renderForm();
    await pickTeacher(user);
    const to = screen.getByRole('textbox', { name: /^По/ });
    const setTo = async (text: string) => {
      await user.clear(to);
      await user.type(to, text);
      await user.tab();
    };
    await setTo('19.11.2026');
    expect(preview()).toHaveTextContent('Перевірте дати, щоб побачити пари.');
    expect(preview()).not.toHaveTextContent('31');
    // 20 листопада – 20 грудня — рівно 31 день
    await setTo('20.12.2026');
    await waitFor(() => expect(preview()).toHaveTextContent('пар у викладача немає'));
    await setTo('21.12.2026');
    expect(preview()).toHaveTextContent('Перегляд доступний для проміжку до 31 дня.');
  });

  describe('наявна відсутність', () => {
    const absence = { id: 'a-own', teacher: TEACHER, dateFrom: DAY, dateTo: DAY, pairs: null, reasonCategory: 'SICK_LEAVE', comment: null, status: 'ACTIVE', version: 1 } as unknown as AbsenceDto;
    const decided = (lesson: LessonView, status: 'APPLIED' | 'CONFIRMED' | 'DECLINED', kind: 'CANCEL' | 'ROOM_CHANGE' = 'CANCEL'): AffectedLesson =>
      ({ date: DAY, lesson, decision: { changeId: `c-${lesson.id}`, status, kind }, asSubstitute: false });
    const knows = (...items: AffectedLesson[]) => server.use(http.get(apiPath('/admin/absences/:id/affected'), () => HttpResponse.json(items)));
    const STAYS = /Опубліковані рішення для пар, які більше не входять у відсутність, лишаться/;

    it('пари з рішенням, ще не внесеним у розпорядження, нового не потребують; відмова й сама лише аудиторія — потребують', async () => {
      const lessons = [taught(1, '1ОБ'), taught(2, '2ОБ'), taught(3, '3ОБ')] as const;
      teaches(...lessons);
      knows(decided(lessons[0], 'CONFIRMED'), decided(lessons[1], 'DECLINED'), decided(lessons[2], 'CONFIRMED', 'ROOM_CHANGE'));
      renderForm(absence);
      await waitFor(() => expect(preview()).toHaveTextContent(/Потрібні рішення для 2\sпар/));
      expect(preview()).not.toHaveTextContent('1ОБ');
    });

    it('вкоротили так, що надруковане рішення випало, — каже, що воно лишиться чинним', async () => {
      const printed = taught(1, '1ОБ', { kind: 'CANCELLED' });
      teaches(printed, taught(3, '3ОБ'));
      knows(decided(printed, 'APPLIED'), decided(taught(3, '3ОБ'), 'CONFIRMED'));
      const user = userEvent.setup();
      renderForm(absence);
      await waitFor(() => expect(preview()).toHaveTextContent('Нових рішень не потрібно.'));
      expect(preview()).not.toHaveTextContent(STAYS);
      await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
      // пар ще не обрано — ще невідомо, що випаде
      expect(preview()).not.toHaveTextContent(STAYS);
      await user.click(screen.getByRole('button', { name: /^3 пара/ }));
      expect(preview()).toHaveTextContent(STAYS);
      await user.click(screen.getByRole('button', { name: /^1 пара/ }));
      expect(preview()).not.toHaveTextContent(STAYS);
    });

    it('випало лише рішення, якого ще немає в розпорядженні, — про надруковане не каже', async () => {
      teaches(taught(1, '1ОБ'), taught(3, '3ОБ'));
      knows(decided(taught(1, '1ОБ'), 'CONFIRMED'));
      const user = userEvent.setup();
      renderForm(absence);
      await user.click(screen.getByRole('radio', { name: 'Окремі пари' }));
      await user.click(screen.getByRole('button', { name: /^3 пара/ }));
      await waitFor(() => expect(preview()).toHaveTextContent(/Потрібні рішення для 1\sпари/));
      expect(preview()).not.toHaveTextContent(STAYS);
    });
  });
});

describe('AbsenceDialog: закрити без збереження', () => {
  const ask = () => screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });

  it.each([
    ['Escape', (user: UserEvent) => user.keyboard('{Escape}')],
    ['хрестик', (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Закрити' }))],
    ['«Скасувати»', (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Скасувати' }))],
  ])('%s: нічого не введено — закривається одразу, введене — питає', async (_, close) => {
    const user = userEvent.setup();
    const onOpenChange = renderForm();
    await close(user);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    onOpenChange.mockClear();

    await user.type(screen.getByLabelText('Коментар'), 'Подзвонив о 7:40');
    await close(user);
    const dialog = await ask();
    expect(dialog).toHaveTextContent('Введене у формі «Нова відсутність» буде втрачено.');
    await user.click(within(dialog).getByRole('button', { name: 'Повернутися до форми' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Коментар')).toHaveValue('Подзвонив о 7:40');

    await close(user);
    await user.click(within(await ask()).getByRole('button', { name: 'Закрити' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('правку повернули, як було, — питати нема про що', async () => {
    const user = userEvent.setup();
    const absence = await someAbsence();
    const onOpenChange = renderForm(absence);
    const comment = screen.getByLabelText('Коментар');
    await user.type(comment, '!');
    await user.keyboard('{Backspace}');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe('AbsenceDialog: фокус при відкритті', () => {
  const pointer = (fine: boolean) => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ ...original(query), matches: fine && query === '(pointer: fine)' });
  };

  it('нова відсутність — «Викладач»', async () => {
    pointer(true);
    renderForm();
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Викладач/ })).toHaveFocus());
  });

  it('наявна: викладача не змінити, тож «Від»; на дотиковому екрані поле з клавіатурою не чіпаємо', async () => {
    const absence = await someAbsence();
    pointer(true);
    const { unmount } = renderWithProviders(
      <AbsenceDialog open onOpenChange={vi.fn()} date={absence.dateFrom} semester={null} absence={absence} onSaved={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: /^Від/ })).toHaveFocus());
    unmount();
    pointer(false);
    renderForm(absence);
    await waitFor(() => expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement));
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect(document.activeElement).not.toHaveAccessibleName('Закрити');
  });
});
