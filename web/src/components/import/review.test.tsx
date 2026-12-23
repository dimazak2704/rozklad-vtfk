import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, ImportReportRow } from '@/api/import';
import { notify } from '@/components/ui';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { SEMESTERS } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { ApplyPanel } from './ApplyPanel';
import { JobReview } from './JobReview';
import { blockingReason, creates } from './decisions';
import { LoadOptionsPanel } from './LoadOptionsPanel';
import { MappingPanel } from './MappingPanel';
import { ParsingProgress } from './ParsingProgress';

const row = (patch: Partial<ImportReportRow>): ImportReportRow => ({
  severity: 'INFO',
  type: 'ORDER',
  raw: '',
  suggestions: [],
  location: '',
  ...patch,
});

const job = (patch: Partial<ImportJob>): ImportJob => ({
  id: 'job-1',
  kind: 'ORDER_DOCUMENT',
  fileName: 'order.jpg',
  fileType: 'JPEG',
  fileSize: 1000,
  status: 'NEEDS_REVIEW',
  createdAt: '2026-11-08T10:00:00Z',
  updatedAt: '2026-11-08T10:00:00Z',
  summary: { recognized: 0, unknown: 0, conflicts: 1, warnings: 0 },
  report: [],
  canApply: false,
  version: 3,
  ...patch,
});

describe('панель застосування', () => {
  // r3-ai-imports-06: звірка розпорядження блокує на вкладці «Чернетка», а не «Рішення»
  it('веде туди, де виправляють блокувальний рядок', async () => {
    const onShowTab = vi.fn();
    const user = userEvent.setup();
    const review = job({ report: [row({ severity: 'ERROR', message: 'Рядки розпорядження прочитав ШІ з фото/скану: звірте кожен рядок.' })] });
    renderWithProviders(<ApplyPanel job={review} onShowTab={onShowTab} />);

    expect(screen.getByText(/виправте на вкладці «Чернетка»: Рядки розпорядження прочитав ШІ/)).toBeInTheDocument();
    expect(screen.queryByText(/вирішіть/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'До чернетки' }));
    expect(onShowTab).toHaveBeenCalledWith('draft');
  });

  // r5-ai-imports-68: відмова core видна, і застосувати можна ще раз
  it('показує відмову core і дозволяє застосувати ще раз', () => {
    const rejected = job({
      summary: { recognized: 0, unknown: 0, conflicts: 0, warnings: 0 },
      error: 'Сервер розкладу не прийняв розпорядження: Дата 04.06.2026 не входить у жоден семестр.',
      canApply: true,
    });
    renderWithProviders(<ApplyPanel job={rejected} onShowTab={vi.fn()} />);

    expect(screen.getByText(/Дата 04\.06\.2026 не входить у жоден семестр/)).toBeInTheDocument();
    expect(screen.queryByText(/вирішіть 0/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Спробувати ще раз' })).toBeEnabled();
    // підпис не обіцяє, що досить застосувати вдруге: на ту саму чернетку core відповість так само
    expect(screen.getByText(/Спершу усуньте причину, названу вище/)).toBeInTheDocument();
  });

  it('хід видно в панелі, а тост каже вже про кінець', async () => {
    const said = [vi.spyOn(notify, 'info'), vi.spyOn(notify, 'success')];
    const ready = job({ kind: 'DISCIPLINE_PROGRAM', status: 'READY', canApply: true });
    server.use(http.post(apiPath('/import/jobs/:id/apply'), () => HttpResponse.json({ ...ready, status: 'APPLYING' })));
    const user = userEvent.setup();
    const panel = (status: ImportJob['status'], result?: ImportJob['result']) => (
      <>
        <ApplyPanel job={{ ...ready, status, result }} onShowTab={vi.fn()} />
        <ConfirmDialogHost />
      </>
    );
    const view = renderWithProviders(panel('READY'));
    await user.click(screen.getByRole('button', { name: 'Застосувати' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Застосувати' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    view.rerender(panel('APPLYING'));
    expect(screen.getByRole('progressbar', { name: 'Хід застосування' })).toBeInTheDocument();
    for (const toast of said) expect(toast).not.toHaveBeenCalled();

    view.rerender(panel('APPLIED', { load: { created: 0, updated: 1, unchanged: 2 } } as unknown as ImportJob['result']));
    expect(screen.getByText('Навантаження: оновлено 1, без змін 2.')).toBeInTheDocument();
    expect(notify.success).toHaveBeenCalledExactlyOnceWith('Імпорт застосовано');
    expect(notify.info).not.toHaveBeenCalled();
  });

  it('застосований раніше імпорт про кінець не нагадує', () => {
    const success = vi.spyOn(notify, 'success');
    renderWithProviders(<ApplyPanel job={job({ status: 'APPLIED' })} onShowTab={vi.fn()} />);
    expect(screen.getByText('Імпорт застосовано')).toBeInTheDocument();
    expect(success).not.toHaveBeenCalled();
  });

  it('коди графіка: називає кнопку, що їх зберігає', () => {
    const calendar = job({ kind: 'ACADEMIC_CALENDAR_XLSX', status: 'READY', canApply: true });
    const view = renderWithProviders(<ApplyPanel job={calendar} onShowTab={vi.fn()} activeTab="draft" unsavedTab="draft" />);
    expect(screen.getByText('Спершу натисніть «Перевірити знову» нижче: інакше зміни в кодах не потраплять в імпорт.')).toBeInTheDocument();
    // рішення щодо груп графіка зберігає «Зберегти рішення», як у решті імпортів
    view.rerender(<ApplyPanel job={calendar} onShowTab={vi.fn()} activeTab="decisions" unsavedTab="decisions" />);
    expect(screen.getByText('Спершу збережіть зміни нижче: інакше вони не потраплять в імпорт.')).toBeInTheDocument();
  });

  it('розклад: спершу чернетка версії, нові записи — лише якщо вони є', () => {
    renderWithProviders(<ApplyPanel job={job({ kind: 'TIMETABLE_XLSX', status: 'READY', canApply: true })} onShowTab={vi.fn()} />);
    expect(screen.getByText(/^Буде створено чернетку версії розкладу, а також нові записи каталогу й псевдоніми за вашими рішеннями, якщо вони є\./)).toBeInTheDocument();
  });

  it('«Відкрити навантаження» веде до групи, якій записали години; кілька груп — до всіх', () => {
    const group = (code: string) => row({ severity: 'OK', type: 'GROUP', raw: code, matched: { id: `g-${code}`, label: code, score: 1 } });
    const applied = (codes: string[]) => job({ kind: 'DISCIPLINE_PROGRAM', status: 'APPLIED', options: { groupCodes: codes }, report: codes.map(group) });
    const link = () => screen.getByRole('link', { name: 'Відкрити навантаження' });
    const view = renderWithProviders(<ApplyPanel job={applied(['4КІ2'])} onShowTab={vi.fn()} />);
    expect(new URL(link().getAttribute('href') ?? '', 'http://x').searchParams.get('group')).toBe('g-4КІ2');
    view.rerender(<ApplyPanel job={applied(['4КІ1', '4КІ2'])} onShowTab={vi.fn()} />);
    expect(link()).toHaveAttribute('href', '/admin/load');
  });

  it('розклад неактивного семестру: замість посилання в редактор, що показав би активний, — слова', async () => {
    const applied = (active: boolean) =>
      job({
        kind: 'TIMETABLE_XLSX',
        status: 'APPLIED',
        semesterId: SEMESTERS.find((s) => s.active === active)?.id ?? '',
        result: { timetable: { versionId: 'v-1', name: 'Імпорт', lessonCount: 5, hardConflicts: 0, softWarnings: 0 } },
      });
    const view = renderWithProviders(<ApplyPanel job={applied(false)} onShowTab={vi.fn()} />);
    expect(await screen.findByText(/^Чернетку збережено для «II семестр 2026\/2027»\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Відкрити редактор розкладу' })).not.toBeInTheDocument();
    view.rerender(<ApplyPanel job={applied(true)} onShowTab={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Відкрити редактор розкладу' })).toHaveAttribute('href', '/admin/timetable?version=v-1');
    expect(screen.queryByText(/^Чернетку збережено/)).not.toBeInTheDocument();
  });

  it('«Відкрити навантаження» веде в семестр, у який імпортували, а не в активний', () => {
    const applied = job({ kind: 'CURRICULUM', status: 'APPLIED', semesterId: 's-2', options: { groupCodes: ['4КІ1', '4КІ2'] } });
    renderWithProviders(<ApplyPanel job={applied} onShowTab={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Відкрити навантаження' })).toHaveAttribute('href', '/admin/load?semester=s-2');
  });

  it('параметри програми — на «Чернетці», рішення щодо назв — на «Рішенні»', () => {
    const options = row({ severity: 'ERROR', type: 'OPTIONS', location: 'параметри імпорту', message: 'Вкажіть групи' });
    expect(blockingReason({ kind: 'DISCIPLINE_PROGRAM', report: [options] }).tab).toBe('draft');
    const duplicate = row({ severity: 'WARN', type: 'TEACHER', raw: 'Стець', suggestions: [{ id: 't', label: 'Стецьо', score: 0.93 }] });
    expect(blockingReason({ kind: 'TIMETABLE_XLSX', report: [options, duplicate] })).toMatchObject({ tab: 'decisions', decisions: 1 });
  });
});

describe('рішення щодо назв', () => {
  it('розпорядження нічого не створює, програма — лише дисципліни', () => {
    expect(creates('ORDER_DOCUMENT', 'TEACHER')).toBe(false);
    expect(creates('DISCIPLINE_PROGRAM', 'GROUP')).toBe(false);
    expect(creates('CURRICULUM', 'DISCIPLINE')).toBe(true);
    expect(creates('TIMETABLE_XLSX', 'GROUP')).toBe(true);
    // графік пише періоди наявним групам: невідому групу зіставляють або пропускають
    expect(creates('ACADEMIC_CALENDAR_XLSX', 'GROUP')).toBe(false);
    const unknownCode = { severity: 'ERROR' as const, type: 'PERIOD_KIND' as const, raw: 'Ф', location: 'X44', suggestions: [] };
    expect(blockingReason({ kind: 'ACADEMIC_CALENDAR_XLSX', report: [unknownCode] }).tab).toBe('draft');
  });

  it('для розпорядження — довідка без «Створити …»', () => {
    const order = job({
      report: [row({ severity: 'INFO', type: 'TEACHER', raw: 'Бадун', location: 'рядок 12', suggestions: [{ id: 't', label: 'Бадунь', score: 0.96 }] })],
    });
    renderWithProviders(<MappingPanel job={order} />);

    expect(screen.getByText(/каталог не змінюється/)).toBeInTheDocument();
    expect(screen.getByText('схоже: «Бадунь»')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('програма не пропонує створити групу', () => {
    const program = job({
      kind: 'DISCIPLINE_PROGRAM',
      report: [row({ severity: 'ERROR', type: 'GROUP', raw: '4КІ9', location: 'параметри імпорту', message: 'Немає в каталозі.' })],
    });
    renderWithProviders(<MappingPanel job={program} />);

    expect(screen.getByRole('button', { name: 'Обрати групу' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Створити групу' })).not.toBeInTheDocument();
  });

  // w10 planning-1: «Створити дисципліну» вела до гарантованої відмови 400
  it('дисципліну, якої importer не створить, пропонує лише обрати — і каже чому', async () => {
    const user = userEvent.setup();
    const reason = 'Немає в каталозі. Назви дисципліни в програмі не знайдено, тож нової дисципліни з неї не створюємо.';
    const untitled = row({ severity: 'ERROR', type: 'DISCIPLINE', raw: 'program-fragment', message: reason, creatable: false });
    renderWithProviders(<MappingPanel job={job({ kind: 'DISCIPLINE_PROGRAM', report: [untitled] })} />);

    expect(screen.queryByRole('button', { name: 'Створити дисципліну' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Обрати дисципліну' })).toHaveAccessibleDescription(reason);
    await user.click(screen.getByRole('button', { name: 'Дії: «program-fragment»' }));
    expect(await screen.findByRole('menuitem', { name: 'Інший запис каталогу…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Створити дисципліну' })).not.toBeInTheDocument();
  });

  it('схожий запис для такої дисципліни: створення не пропонуємо ні в меню, ні текстом сервера', async () => {
    const user = userEvent.setup();
    const message = 'У каталозі є схожі записи — оберіть відповідник або підтвердіть створення нового.';
    const similar = row({ severity: 'WARN', type: 'DISCIPLINE', raw: 'Кібербезпека мереж', message, creatable: false, suggestions: [{ id: 'd1', label: 'КБМ', score: 0.8 }] });
    renderWithProviders(<MappingPanel job={job({ kind: 'DISCIPLINE_PROGRAM', report: [similar] })} />);
    expect(screen.getByRole('button', { name: 'Так, це «КБМ»' })).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Дії: «Кібербезпека мереж»' }));
    expect(await screen.findByRole('menuitem', { name: 'Інший запис каталогу…' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Створити дисципліну' })).not.toBeInTheDocument();
  });

  it('без ознаки `creatable` (старіший importer) створити дисципліну можна, як і раніше', () => {
    const named = row({ severity: 'ERROR', type: 'DISCIPLINE', raw: 'Культурологія', message: 'Підтвердіть нову дисципліну.' });
    renderWithProviders(<MappingPanel job={job({ kind: 'DISCIPLINE_PROGRAM', report: [named] })} />);
    expect(screen.getByRole('button', { name: 'Створити дисципліну' })).toBeInTheDocument();
    expect(screen.queryByText('Підтвердіть нову дисципліну.')).not.toBeInTheDocument();
  });

  // w10 planning-2: у програмах дисципліну пишуть повністю, а список знав лише скорочення
  it.each([
    ['DISCIPLINE', 'дисципліну', 'Економіка та упр', /^ЕУ/],
    ['TEACHER', 'викладача', 'Кренцін Михайло', /^Кренцін/],
    ['GROUP', 'групу', '4ki2', /^4КІ2$/],
    ['ROOM', 'аудиторію', '301', /^301$/],
  ] as const)('список каталогу (%s) знаходить запис за повною назвою', async (type, noun, query, expected) => {
    const user = userEvent.setup();
    const unknown = row({ severity: 'ERROR', type, raw: 'Невідоме', creatable: false, message: 'Немає в каталозі.' });
    renderWithProviders(<MappingPanel job={job({ kind: 'TIMETABLE_XLSX', report: [unknown] })} />);
    await user.click(screen.getByRole('button', { name: `Обрати ${noun}` }));
    await user.click(screen.getByRole('combobox', { name: 'Запис каталогу для «Невідоме»' }));
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(3));
    await user.type(screen.getByPlaceholderText('Пошук у каталозі'), query);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent(expected);
  });

  it('схожий запис — одна відповідь «Так», решта варіантів у «⋯»', async () => {
    const user = userEvent.setup();
    const timetable = job({
      kind: 'TIMETABLE_XLSX',
      report: [
        row({
          severity: 'WARN',
          type: 'TEACHER',
          raw: 'Граболінська',
          location: 'Розклад · 1ТК2 · понеділок, 2 пара',
          message: 'Схоже на одруківку.',
          suggestions: [{ id: 't-1', label: 'Гарболінська', score: 0.93 }],
        }),
      ],
    });
    renderWithProviders(<MappingPanel job={timetable} />);

    // у спокої — лише пропозиція й «Так», без трьох перемикачів і пояснення на кожному рядку
    expect(screen.getByText('Схоже на «Гарболінська»')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText('Схоже на одруківку.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Так, це «Гарболінська»' }));
    expect(screen.getByText(/Це «Гарболінська»/)).toHaveTextContent('написання запамʼятаємо');

    await user.click(screen.getByRole('button', { name: 'Дії: «Граболінська»' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Створити викладача' }));
    expect(screen.getByText('Створимо нового викладача')).toBeInTheDocument();
  });

  const twoTeachers = () =>
    job({
      kind: 'TIMETABLE_XLSX',
      report: [
        row({ severity: 'WARN', type: 'TEACHER', raw: 'Граболінська', suggestions: [{ id: 't-1', label: 'Гарболінська', score: 0.93 }] }),
        row({ severity: 'WARN', type: 'TEACHER', raw: 'Герасменко', suggestions: [{ id: 't-2', label: 'Герасименко', score: 0.96 }] }),
      ],
    });

  it('однаковий збіг — кнопка на кожен запис, а не «Так» для першого', async () => {
    const user = userEvent.setup();
    const suggestions = [
      { id: 'd-1', label: 'ЕУ', score: 0.9 },
      { id: 'd-2', label: 'ЕУІТ', score: 0.9 },
      { id: 'd-3', label: 'Ек.', score: 0.8 },
    ];
    const program = job({ kind: 'DISCIPLINE_PROGRAM', report: [row({ severity: 'WARN', type: 'DISCIPLINE', raw: 'Економіка та управління ІТ-проєктами', suggestions })] });
    renderWithProviders(<MappingPanel job={program} />);

    expect(screen.queryByText('Так')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Так, це «ЕУ»' })).toHaveTextContent('«ЕУ»');
    // слабший збіг — у «⋯»
    expect(screen.queryByRole('button', { name: 'Так, це «Ек.»' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Так, це «ЕУІТ»' }));
    expect(screen.getByText(/Це «ЕУІТ»/)).toBeInTheDocument();
  });

  it('з клавіатури: після відповіді фокус іде до наступного рядка без рішення, після останньої — лишається в рядку', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MappingPanel job={twoTeachers()} />);
    const [first, second] = screen.getAllByRole('listitem');
    screen.getByRole('button', { name: 'Так, це «Гарболінська»' }).focus();
    await user.keyboard('{Enter}');
    expect(second).toHaveFocus();
    expect(within(first as HTMLElement).getByText(/Це «Гарболінська»/)).toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Так, це «Герасименко»' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(second).toHaveFocus();
  });

  it('«Обрати групу» з клавіатури переводить фокус у список записів', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MappingPanel job={job({ kind: 'DISCIPLINE_PROGRAM', report: [row({ severity: 'ERROR', type: 'GROUP', raw: '4КІ9' })] })} />);
    screen.getByRole('button', { name: 'Обрати групу' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('combobox', { name: 'Запис каталогу для «4КІ9»' })).toHaveFocus();
  });
});

describe('застосований імпорт — у минулому часі', () => {
  const applied = job({
    kind: 'TIMETABLE_XLSX',
    status: 'APPLIED',
    result: { timetable: { versionId: 'v', name: 'Імпорт з «Розклад»', lessonCount: 1077, hardConflicts: 0 } } as unknown as ImportJob['result'],
    report: [
      row({ severity: 'WARN', type: 'TEACHER', raw: 'Граболінська', suggestions: [{ id: 't-1', label: 'Гарболінська', score: 0.93 }] }),
      row({ severity: 'WARN', type: 'DISCIPLINE', raw: 'Вс.' }),
    ],
    mappings: [
      { type: 'TEACHER', raw: 'Граболінська', targetId: 't-1', createNew: null, addAlias: true },
      { type: 'DISCIPLINE', raw: 'Вс.', targetId: null, createNew: {}, addAlias: false },
    ],
  });

  it('рішення: «запамʼятали», «Створено», без пояснення, як це працює', () => {
    renderWithProviders(<MappingPanel job={applied} />);
    expect(screen.getByText(/Це «Гарболінська»/)).toHaveTextContent('написання запамʼятали');
    expect(screen.getByText('Створено нову дисципліну')).toBeInTheDocument();
    expect(screen.queryByText(/запамʼятаємо|Створимо|Як це працює/)).not.toBeInTheDocument();
  });

  it('результат називає версію розкладу, а не чернетку: її могли вже опублікувати', () => {
    renderWithProviders(<ApplyPanel job={applied} onShowTab={vi.fn()} />);
    expect(screen.getByText(/^Версія розкладу «Імпорт з «Розклад»»: 1077\sзанять\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/Чернетка/)).not.toBeInTheDocument();
  });
});

describe('застосоване розпорядження з паперу', () => {
  const imported = (changes: Partial<NonNullable<NonNullable<ImportJob['result']>['changes']>>) =>
    job({
      status: 'APPLIED',
      result: { changes: { orderId: 'o-34', number: 34, date: '2026-10-14', kind: 'ORDER', itemCount: 7, created: true, replaced: false, ...changes } },
    });
  const result = () => screen.getByRole('region', { name: 'Результат імпорту' });
  // документ є в архіві; тест про видалений відповідає 404 сам
  beforeEach(() => server.use(http.get(apiPath('/admin/orders/:id'), () => HttpResponse.json({ id: 'o-34' }))));

  it('видаленого з архіву розпорядження не відкриває, а каже, що його видалено', async () => {
    server.use(http.get(apiPath('/admin/orders/:id'), () => HttpResponse.json({ status: 404, title: 'Не знайдено' }, { status: 404 })));
    const view = renderWithProviders(<ApplyPanel job={imported({})} onShowTab={vi.fn()} />);
    expect(await screen.findByText('Розпорядження видалено')).toBeInTheDocument();
    expect(within(result()).queryByRole('link')).not.toBeInTheDocument();
    view.rerender(<ApplyPanel job={imported({ kind: 'AMENDMENT' })} onShowTab={vi.fn()} />);
    expect(screen.getByText('Доповнення видалено')).toBeInTheDocument();
  });

  it('коли сервер не відповів, посилання лишається: чи видалено документ, невідомо', async () => {
    const asked = vi.fn();
    server.use(
      http.get(apiPath('/admin/orders/:id'), () => {
        asked();
        return HttpResponse.json({ status: 403 }, { status: 403 });
      }),
    );
    const { queryClient } = renderWithProviders(<ApplyPanel job={imported({})} onShowTab={vi.fn()} />);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(within(result()).getByRole('link', { name: 'Відкрити розпорядження' })).toBeInTheDocument();
  });

  it('каже, яке саме розпорядження записано, і веде просто до нього', () => {
    renderWithProviders(<ApplyPanel job={imported({})} onShowTab={vi.fn()} />);
    expect(result()).toHaveTextContent(/Розпорядження №34 на 14\.10\.2026: 7\sрядків\./);
    expect(within(result()).getByRole('link', { name: 'Відкрити розпорядження' })).toHaveAttribute('href', '/admin/orders?date=2026-10-14&order=o-34');
  });

  it('повторний імпорт не видає себе за новий запис', () => {
    renderWithProviders(<ApplyPanel job={imported({ created: false })} onShowTab={vi.fn()} />);
    expect(result()).toHaveTextContent(/Розпорядження №34 на 14\.10\.2026: уже було в архіві, 7\sрядків\./);
  });

  it('виправлений імпорт каже, що рядки оновлено; доповнення так і названо', () => {
    renderWithProviders(<ApplyPanel job={imported({ kind: 'AMENDMENT', number: 35, itemCount: 2, created: false, replaced: true })} onShowTab={vi.fn()} />);
    expect(result()).toHaveTextContent(/Доповнення №35 на 14\.10\.2026: рядки оновлено, тепер 2\sрядки\./);
    expect(within(result()).getByRole('link', { name: 'Відкрити доповнення' })).toBeInTheDocument();
  });
});

describe('параметри застосування', () => {
  // r3-ai-imports-02: тижневі години задають на завданні, без повторного завантаження
  it('зберігає групи й години з версією завдання', async () => {
    const sent = vi.fn();
    server.use(
      http.put(apiPath('/import/jobs/:id/options'), async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json(job({ kind: 'DISCIPLINE_PROGRAM', status: 'READY', canApply: true, version: 4 }));
      }),
    );
    const user = userEvent.setup();
    const program = job({
      kind: 'DISCIPLINE_PROGRAM',
      options: { groupCodes: ['4КІ1'] },
      report: [row({ severity: 'ERROR', type: 'OPTIONS', location: 'параметри імпорту', message: 'У програмі не вказано годин на тиждень.' })],
    });
    renderWithProviders(<LoadOptionsPanel job={program} />);

    expect(screen.getByText('У програмі не вказано годин на тиждень.')).toBeInTheDocument();
    await user.type(screen.getByRole('spinbutton', { name: /Годин на тиждень/ }), '2');
    await user.click(screen.getByRole('button', { name: 'Зберегти параметри' }));

    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    expect(sent).toHaveBeenCalledWith({ version: 3, options: { groupCodes: ['4КІ1'], hoursPerWeek: 2 } });
  });
});

describe('панель застосування після невдалого розбору', () => {
  it('замість вимкненої кнопки веде до нового завантаження', () => {
    const failed = job({
      status: 'FAILED',
      summary: { recognized: 0, unknown: 0, conflicts: 0, warnings: 0 },
      error: 'Файл зображення пошкоджений — його не вдалося прочитати.',
      canApply: false,
    });
    renderWithProviders(<ApplyPanel job={failed} onShowTab={vi.fn()} />);

    expect(screen.getByText(/Файл зображення пошкоджений/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Завантажити файл ще раз' })).toHaveAttribute('href', '/admin/import');
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).not.toBeInTheDocument();
  });
});

describe('сторінка невдало розібраного файлу', () => {
  it('не каже «Зауважень немає.» над помилкою: причина — лише в панелі', async () => {
    const failed = job({
      id: 'job-failed',
      kind: 'ACADEMIC_CALENDAR_XLSX',
      fileName: 'calendar.xlsx',
      fileType: 'XLSX',
      status: 'FAILED',
      summary: { recognized: 0, unknown: 0, conflicts: 0, warnings: 0 },
      error: '2026-2027!I6: перший тиждень графіка (31–6) не припадає на понеділок–неділю біля 1 вересня 2026 р.',
      canApply: false,
    });
    server.use(http.get(apiPath('/import/jobs/:id'), () => HttpResponse.json(failed)));
    renderWithProviders(<JobReview jobId="job-failed" />);

    expect(await screen.findByText(/перший тиждень графіка/)).toBeInTheDocument();
    expect(screen.queryByText('Зауважень немає.')).not.toBeInTheDocument();
  });
});

describe('хід розбору файлу', () => {
  const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

  it('фото читає ШІ: пояснює, скільки це триває, і показує, скільки минуло', () => {
    renderWithProviders(<ParsingProgress job={{ kind: 'ORDER_DOCUMENT', fileName: 'фото.jpg', status: 'PARSING', createdAt: ago(12) }} />);

    const region = screen.getByRole('region', { name: 'Розбір файлу' });
    expect(region).toHaveTextContent('ШІ читає документ…');
    expect(region).toHaveTextContent('зазвичай 15–60 секунд');
    expect(region).toHaveTextContent(/минуло 1[2-3] с/);
    expect(region).not.toHaveTextContent('Довше, ніж зазвичай');
  });

  it('довгий розбір каже, що це довше, ніж зазвичай', () => {
    renderWithProviders(<ParsingProgress job={{ kind: 'ORDER_DOCUMENT', fileName: 'скан.pdf', status: 'PARSING', createdAt: ago(95) }} />);
    expect(screen.getByRole('region', { name: 'Розбір файлу' })).toHaveTextContent(/Довше, ніж зазвичай: сервіс ШІ/);
  });

  it('таблицю читаємо самі, а файл у черзі так і названо', () => {
    const { unmount } = renderWithProviders(
      <ParsingProgress job={{ kind: 'TIMETABLE_XLSX', fileName: 'розклад.xlsx', status: 'PARSING', createdAt: ago(2) }} />,
    );
    expect(screen.getByRole('region', { name: 'Розбір файлу' })).toHaveTextContent('Розбираємо файл…');
    expect(screen.getByRole('region', { name: 'Розбір файлу' })).not.toHaveTextContent('ШІ');
    unmount();

    renderWithProviders(<ParsingProgress job={{ kind: 'TIMETABLE_XLSX', fileName: 'розклад.xlsx', status: 'UPLOADED', createdAt: ago(40) }} />);
    expect(screen.getByRole('region', { name: 'Розбір файлу' })).toHaveTextContent('Файл у черзі на розбір…');
  });
});

describe('рішення після застосування', () => {
  const failed = job({
    kind: 'TIMETABLE_XLSX',
    status: 'FAILED',
    canApply: true,
    error: 'Сервер розкладу не відповідає.',
    draft: { groups: [], lessons: [] },
    report: [row({ type: 'DISCIPLINE', raw: 'Соціол.', location: '1 курс' })],
  });

  // planning-system-3
  it('невдале застосування: рішення можна виправити', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MappingPanel job={failed} />);
    expect(screen.queryByText(/уже застосовано/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Дії: «Соціол.»' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Інший запис каталогу…' }));
    expect(screen.getByRole('button', { name: 'Зберегти рішення' })).toBeEnabled();
  });

  it('поки імпорт застосовується, не каже, що його вже застосовано', () => {
    renderWithProviders(<MappingPanel job={{ ...failed, status: 'APPLYING', error: undefined }} />);
    expect(screen.getByText('Імпорт застосовується — рішення поки змінити не можна.')).toBeInTheDocument();
    expect(screen.queryByText(/уже застосовано/)).not.toBeInTheDocument();
  });

  it('застосований імпорт — рішення лише для довідки', () => {
    renderWithProviders(<MappingPanel job={{ ...failed, status: 'APPLIED', error: undefined }} />);
    expect(screen.getByText('Імпорт уже застосовано — рішення змінити не можна.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зберегти рішення' })).not.toBeInTheDocument();
  });
});
