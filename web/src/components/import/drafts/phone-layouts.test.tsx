import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CurriculumDraft, ImportJob, OrderDraft, TimetableDraft } from '@/api/import';
import { academicCalendarDraft } from '@/mocks/handlers/calendar-import';
import { renderWithProviders } from '@/test/render';
import { AcademicCalendarPreview } from './AcademicCalendarPreview';
import { CurriculumPreview } from './CurriculumPreview';
import { OrderDraftEditor } from './OrderDraftEditor';
import { OrderPreview } from './OrderPreview';
import { curriculumDetails, firstBusyDay, phoneRowText } from './phone-text';
import { TimetablePreview } from './TimetablePreview';

/** Вузький екран: збігаються лише запити «max-width: 639.98px» (як у MyLessons.test); `false` — компʼютер. */
function phone(narrow = true) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: narrow && query.includes('max-width: 639.98px'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

afterEach(() => vi.restoreAllMocks());

const timetable: TimetableDraft = {
  sheet: 'Розклад друк',
  title: 'РОЗКЛАД ЗАНЯТЬ',
  semesterLabel: 'І семестр',
  groups: [{ code: '4КІ1', course: 4, specialtyLetters: 'КІ', shift: 1, subgroups: [] }],
  teachers: [],
  disciplines: [
    { shortName: 'КМ', name: 'Компʼютерні мережі', needsReview: false, variants: [], lessonCount: 1 },
    { shortName: 'СТП', name: 'Сучасні технології проєктування', needsReview: false, variants: [], lessonCount: 1 },
  ],
  rooms: [],
  // у понеділок пар немає: телефон відкриває вівторок — перший день із заняттями
  lessons: [
    { weekday: 2, pair: 1, parity: 'BOTH', groupCode: '4КІ1', subgroup: 0, discipline: 'КМ', teacher: 'Мельник А.', room: '14' },
    { weekday: 4, pair: 2, parity: 'BOTH', groupCode: '4КІ1', subgroup: 0, discipline: 'СТП', teacher: 'Ковальчук', room: '301' },
  ],
  bellProfiles: [],
};

const order: OrderDraft = {
  number: 35,
  kind: 'ORDER',
  date: '2026-10-19',
  weekdayLabel: 'ПОНЕДІЛОК',
  parityLabel: 'ЗНАМЕННИК',
  rows: [
    { section: 'CHANGES', groupCode: '2ОД', pairLabel: '6', rowType: 'REPLACEMENT', fromDiscipline: 'ІМД', fromTeacher: 'Бондар', reasonText: 'Зв.зам.', toDiscipline: 'ОД', toTeacher: 'Ткачук', roomText: '308' },
    { section: 'CHANGES', groupCode: '1ТК1', pairLabel: '1', rowType: 'CANCELLATION', fromDiscipline: 'Ін.мова', fromTeacher: 'Шевчук', reasonText: 'Відп.' },
    { section: 'CHANGES', groupCode: '1ОП2', pairLabel: '4', rowType: 'ADDITIONAL', toDiscipline: 'БЖ', toTeacher: 'Олійник' },
  ],
  notes: [],
  source: 'AI',
  reviewed: false,
};

describe('чернетки імпорту на телефоні', () => {
  it('розклад: один день з перемикачем, починаючи з першого дня із заняттями', async () => {
    phone();
    const user = userEvent.setup();
    renderWithProviders(<TimetablePreview draft={timetable} />);

    const table = screen.getByRole('table', { name: /Тижневий шаблон групи 4КІ1/ });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Пара', 'Вівторок']);
    expect(within(table).getByRole('button', { name: /КМ/ })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Четвер' }));
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Пара', 'Четвер']);
    expect(within(table).getByRole('button', { name: /СТП/ })).toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /КМ/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Торкніться пари/)).toBeInTheDocument();
  });

  it('розклад на компʼютері: усі пʼять днів без перемикача', () => {
    phone(false);
    renderWithProviders(<TimetablePreview draft={timetable} />);
    expect(screen.queryByRole('group', { name: 'День тижня' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
  });

  it('перший день із заняттями; без занять — понеділок', () => {
    expect(firstBusyDay(timetable.lessons)).toBe(2);
    expect(firstBusyDay([])).toBe(1);
  });

  it('розпорядження: три колонки, зміна реченням, рядок групи лишається заголовком рядка', () => {
    phone();
    renderWithProviders(<OrderPreview draft={order} />);
    const sheet = screen.getByRole('article', { name: 'Розпізнане РОЗПОРЯДЖЕННЯ №35' });
    expect(within(sheet).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Група', 'Пара', 'Зміна']);
    const row = within(sheet).getByRole('rowheader', { name: '2ОД' }).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('ІМД (Бондар) → ОД (Ткачук)');
    expect(row).toHaveTextContent('Зв.зам. · ауд. 308');
    expect(within(sheet).getByRole('rowheader', { name: '1ТК1' }).closest('tr')).toHaveTextContent('Пари не буде');
  });

  it('речення рядка для кожного типу', () => {
    const [replacement, cancellation, additional] = order.rows;
    expect(phoneRowText(replacement!)).toEqual({ from: 'ІМД (Бондар)', to: 'ОД (Ткачук)' });
    expect(phoneRowText(cancellation!)).toEqual({ from: 'Ін.мова (Шевчук)', to: 'Пари не буде' });
    expect(phoneRowText(additional!)).toEqual({ from: 'ДОДАТКОВО', to: 'БЖ (Олійник)' });
    expect(phoneRowText({ section: 'CHANGES', groupCode: '3Ф', pairLabel: '2', rowType: 'AS_SCHEDULED', toDiscipline: 'Фіз.' })).toEqual({
      from: 'За розкладом',
      to: 'Фіз.',
    });
    // лише викладач без дисципліни — теж читається
    expect(phoneRowText({ section: 'CHANGES', groupCode: '3Ф', pairLabel: '2', rowType: 'REPLACEMENT', fromTeacher: 'Бондар' }).from).toBe('Бондар');
  });

  it('розпорядження на компʼютері: аркуш у вісім колонок, як документ коледжу', () => {
    phone(false);
    renderWithProviders(<OrderPreview draft={order} />);
    expect(screen.getByRole('columnheader', { name: 'Причина заміни' })).toBeInTheDocument();
  });

  it('звірка рядків: картка на рядок з тими самими назвами полів і видаленням', async () => {
    phone();
    const user = userEvent.setup();
    renderWithProviders(<OrderDraftEditor jobId="job-1" version={3} draft={order} onDone={vi.fn()} />);

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Рядки розпорядження для звірки' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('textbox', { name: 'По заміні: викладач, рядок 1' })).toHaveValue('Ткачук');

    await user.clear(screen.getByRole('textbox', { name: 'Група, рядок 2' }));
    await user.type(screen.getByRole('textbox', { name: 'Група, рядок 2' }), '1ТК2');
    expect(screen.getByRole('textbox', { name: 'Група, рядок 2' })).toHaveValue('1ТК2');

    await user.click(screen.getByRole('button', { name: 'Видалити рядок 1' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: 'Група, рядок 1' })).toHaveValue('1ТК2');
  });

  it('навчальний план: лекції, лабораторні й контроль рядком під назвою', () => {
    phone();
    const draft: CurriculumDraft = {
      semester: 7,
      rows: [{ discipline: 'Компʼютерні мережі', hoursPerWeek: 4, hoursPerSemester: 72, lectures: 36, labs: 36, controlForm: 'EXAM' }],
      warnings: [],
    };
    renderWithProviders(<CurriculumPreview draft={draft} />);
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Дисципліна', 'Год/тиж', 'За семестр']);
    expect(screen.getByRole('rowheader', { name: /Компʼютерні мережі/ })).toHaveTextContent('лекції 36 · лаб. 36');
  });

  it('деталі рядка плану без лекцій і з нерозпізнаним контролем', () => {
    expect(curriculumDetails({ discipline: 'Фіз.', controlForm: 'UNKNOWN' })).toBe('контроль не розпізнано');
    expect(curriculumDetails({ discipline: 'Фіз.', lectures: 0, controlForm: 'UNKNOWN' })).toBe('лекції 0 · контроль не розпізнано');
  });

  it('графік освітнього процесу: періоди списком із тим, що з ними буде', () => {
    phone();
    const { report, draft } = academicCalendarDraft(null);
    const job: ImportJob = {
      id: 'job-cal',
      kind: 'ACADEMIC_CALENDAR_XLSX',
      fileName: 'Графік.xlsx',
      fileType: 'XLSX',
      fileSize: 1000,
      status: 'NEEDS_REVIEW',
      createdAt: '2026-11-15T08:00:00Z',
      updatedAt: '2026-11-15T08:00:00Z',
      summary: { recognized: 5, unknown: 0, conflicts: 1, warnings: 2 },
      report,
      draft,
      canApply: false,
      version: 2,
    };
    renderWithProviders(<AcademicCalendarPreview job={job} draft={draft} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const periods = screen.getByRole('list', { name: 'Періоди з графіка освітнього процесу' });
    const item = within(periods).getByText(/4КІ1/).closest('li') as HTMLElement;
    expect(item).toHaveTextContent('Основи національного спротиву, ауд. 401');
    expect(item).toHaveTextContent('Що буде: без змін');
  });
});
