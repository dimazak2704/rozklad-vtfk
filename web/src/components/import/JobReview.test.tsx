import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, ImportReportRow, OrderDraft } from '@/api/import';
import { qk } from '@/api/queryKeys';
import { renderInDataRouter } from '@/components/teacher/render-in-data-router';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { notify } from '@/components/ui';
import { academicCalendarDraft } from '@/mocks/handlers/calendar-import';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { useConfirmStore } from '@/stores/confirm';
import { JobReview } from './JobReview';

/** Доповнення з Word: власного номера в заголовку немає — «ДОПОВНЕННЯ до розпорядження №34». */
const addendum: OrderDraft = {
  number: null,
  kind: 'AMENDMENT',
  parentNumber: 34,
  date: '2026-10-14',
  weekdayLabel: 'СЕРЕДА',
  parityLabel: 'ЧИСЕЛЬНИК',
  rows: [{ section: 'CHANGES', groupCode: '1ВЕ', pairLabel: '4', rowType: 'REPLACEMENT', fromDiscipline: 'Ін.мова', toTeacher: 'Прокопчук' }],
  notes: [],
  source: 'DOCX',
};
const problem = (message: string): ImportReportRow => ({ severity: 'ERROR', type: 'ORDER', raw: '', suggestions: [], location: 'заголовок', message });
const NO_NUMBER = 'Вкажіть номер розпорядження: його не розпізнано.';

const jobOf = (patch: Partial<ImportJob>): ImportJob => ({
  id: 'job-1',
  kind: 'ORDER_DOCUMENT',
  fileName: 'доповнення-34.docx',
  fileType: 'DOCX',
  fileSize: 4000,
  status: 'NEEDS_REVIEW',
  createdAt: '2026-11-08T10:00:00Z',
  updatedAt: '2026-11-08T10:00:00Z',
  summary: { recognized: 19, unknown: 0, conflicts: 1, warnings: 0 },
  report: [problem(NO_NUMBER)],
  draft: addendum,
  canApply: false,
  version: 3,
  ...patch,
});

/** Сервер з одним завданням: PUT …/draft відповідає тим, що дав `answer`, і воно стає новим станом. */
function serve(job: ImportJob, answer?: (draft: OrderDraft) => ImportJob) {
  let current = job;
  const sent = vi.fn();
  server.use(
    http.get(apiPath('/import/jobs/:id'), () => HttpResponse.json(current)),
    http.put(apiPath('/import/jobs/:id/draft'), async ({ request }) => {
      const body = (await request.json()) as OrderDraft;
      sent(body);
      if (answer) current = answer(body);
      return HttpResponse.json(current);
    }),
  );
  return sent;
}

const open = () =>
  renderInDataRouter(
    <>
      <JobReview jobId="job-1" />
      <ConfirmDialogHost />
    </>,
    { route: '/admin/import?job=job-1' },
  );

afterEach(() => {
  act(() => useConfirmStore.getState().settle(false));
  vi.restoreAllMocks();
});

describe('розпорядження, яке не можна застосувати', () => {
  it('називає причину над документом, а «Виправити» ставить курсор у потрібне поле', async () => {
    const sent = serve(jobOf({}), (draft) => jobOf({ status: 'READY', canApply: true, version: 4, report: [], summary: { recognized: 19, unknown: 0, conflicts: 0, warnings: 0 }, draft: { ...addendum, ...draft } }));
    const success = vi.spyOn(notify, 'success');
    const user = userEvent.setup();
    open();

    const reasons = await screen.findByRole('list', { name: 'Що виправити' });
    expect(reasons).toHaveTextContent(NO_NUMBER);
    expect(screen.getByText('Потрібна перевірка')).toBeInTheDocument();
    expect(screen.getByText(/^19\sназв з каталогу, 1\sзауваження до виправлення\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/рішення/i, { selector: 'p' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Виправити' }));
    const number = screen.getByRole('textbox', { name: /Номер/ });
    expect(number).toHaveFocus();
    expect(number).toHaveAccessibleDescription(/Номер не розпізнано/);
    await user.type(number, '35');
    expect(number).not.toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));

    await waitFor(() => expect(sent).toHaveBeenCalledWith(expect.objectContaining({ version: 3, number: 35, parentNumber: 34 })));
    expect(await screen.findByRole('button', { name: 'Виправити рядки' })).toHaveFocus();
    expect(success).toHaveBeenCalledWith('Рядки збережено', { description: 'Тепер розпорядження можна застосувати.' });
    expect(screen.getByRole('button', { name: 'Застосувати' })).toBeEnabled();
    expect(screen.queryByRole('list', { name: 'Що виправити' })).not.toBeInTheDocument();
  });

  it('збережене з новою помилкою не обіцяє, що його вже можна застосувати', async () => {
    const mismatch = 'У розпорядженні надруковано «СЕРЕДА», а 15.10.2026 — четвер. Перевірте дату або день тижня.';
    serve(jobOf({}), (draft) => jobOf({ version: 4, report: [problem(mismatch)], draft: { ...addendum, ...draft } }));
    const success = vi.spyOn(notify, 'success');
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole('button', { name: 'Виправити' }));
    await user.type(screen.getByRole('textbox', { name: /Номер/ }), '35');
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));

    expect(await screen.findByText(mismatch)).toBeInTheDocument();
    expect(success).toHaveBeenCalledWith('Рядки збережено', { description: 'Лишилося виправити позначене.' });
    expect(screen.getByRole('button', { name: 'Застосувати' })).toBeDisabled();
  });

  it('прочитане ШІ просить звірити один раз, а не двічі тими самими словами', async () => {
    const ai = 'Рядки розпорядження прочитав ШІ з фото/скану: звірте кожен рядок з оригіналом.';
    serve(jobOf({ draft: { ...addendum, number: 35, source: 'AI', reviewed: false }, report: [{ ...problem(ai), location: '' }] }));
    open();
    expect(await screen.findByRole('button', { name: 'Звірити рядки' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Що виправити' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/прочитав ШІ/)).toHaveLength(1);
  });
});

describe('незбережене в перегляді імпорту', () => {
  const ready = jobOf({ status: 'READY', canApply: true, report: [], summary: { recognized: 19, unknown: 0, conflicts: 0, warnings: 0 }, draft: { ...addendum, number: 35 } });
  const edited = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Виправити рядки' }));
    const notes = screen.getByRole('textbox', { name: /Примітки/ });
    await user.type(notes, '4КІ1 — дистанційно');
    return notes;
  };

  it('переживає перегляд іншої вкладки', async () => {
    serve(ready);
    const user = userEvent.setup();
    open();
    await edited(user);
    await user.click(screen.getByRole('tab', { name: /Звіт/ }));
    expect(screen.queryByRole('textbox', { name: /Примітки/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    expect(screen.getByRole('textbox', { name: /Примітки/ })).toHaveValue('4КІ1 — дистанційно');
  });

  it('застосувати без збереження не можна: інакше записалося б старе', async () => {
    serve(ready);
    const user = userEvent.setup();
    open();
    const notes = await edited(user);
    const panel = screen.getByRole('region', { name: 'Застосування імпорту' });
    expect(within(panel).getByText(/Спершу збережіть зміни нижче/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Застосувати' })).toBeDisabled();

    await user.click(screen.getByRole('tab', { name: /Звіт/ }));
    expect(within(panel).getByText(/Спершу збережіть зміни на вкладці «Чернетка»/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'До чернетки' }));
    // повернули як було — зберігати нічого
    await user.clear(notes);
    expect(within(panel).getByRole('button', { name: 'Застосувати' })).toBeEnabled();
  });

  it('вихід зі сторінки й «Скасувати» спершу питають', async () => {
    serve(ready);
    const user = userEvent.setup();
    const { router } = open();
    await edited(user);

    // «Усі імпорти» — та сама сторінка, лише без ?job
    act(() => void router.navigate('/admin/import'));
    const leave = await screen.findByRole('alertdialog', { name: 'Піти без збереження?' });
    await user.click(within(leave).getByRole('button', { name: 'Лишитися' }));
    expect(router.state.location.search).toBe('?job=job-1');

    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    const close = await screen.findByRole('alertdialog', { name: 'Закрити без збереження?' });
    await user.click(within(close).getByRole('button', { name: 'Закрити' }));
    expect(await screen.findByRole('button', { name: 'Виправити рядки' })).toBeInTheDocument();
    await waitFor(() => expect(document.body).not.toHaveFocus());
    act(() => void router.navigate('/admin/import'));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('рішення щодо назв і параметри програми тримає той самий запобіжник', async () => {
    const program = jobOf({
      kind: 'DISCIPLINE_PROGRAM',
      fileName: 'програма.docx',
      status: 'READY',
      canApply: true,
      options: { groupCodes: ['4КІ1'], hoursPerWeek: 2 },
      draft: { discipline: 'Економіка', rows: [], checks: [], warnings: [] },
      report: [{ severity: 'INFO', type: 'DISCIPLINE', raw: 'ЕУІТП', suggestions: [], location: 'титул' }],
      summary: { recognized: 1, unknown: 1, conflicts: 0, warnings: 0 },
    });
    server.use(http.get(apiPath('/import/jobs/:id'), () => HttpResponse.json(program)));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('tab', { name: /Рішення/ }));
    await user.click(await screen.findByRole('button', { name: /^Дії: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }));
    const panel = screen.getByRole('region', { name: 'Застосування імпорту' });
    expect(within(panel).getByText(/Спершу збережіть зміни нижче/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    expect(within(panel).getByText(/Спершу збережіть зміни на вкладці «Рішення»/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Застосувати' })).toBeDisabled();
  });
});

type PutKind = 'mappings' | 'options' | 'draft';

/** Сервер, де кожен PUT дає `answer(що, тіло, теперішнє завдання)`; `set` — зміна, яку зробив хтось інший. */
function serveEdits(job: ImportJob, answer: (kind: PutKind, body: never, current: ImportJob) => ImportJob | Response) {
  let current = job;
  const sent: Array<[PutKind, unknown]> = [];
  server.use(
    http.get(apiPath('/import/jobs/:id'), () => HttpResponse.json(current)),
    http.put(apiPath('/import/jobs/:id/:kind'), async ({ request, params }) => {
      const body = (await request.json()) as never;
      const kind = params.kind as PutKind;
      sent.push([kind, body]);
      const next = answer(kind, body, current);
      if (next instanceof Response) return next;
      current = next;
      return HttpResponse.json(current);
    }),
  );
  return { sent, set: (next: ImportJob) => (current = next) };
}

const stale = () =>
  HttpResponse.json(
    { type: 'urn:rozklad:problem:stale-data', title: 'Дані змінилися', status: 409, detail: 'Запис щойно змінив інший користувач. Оновіть сторінку та повторіть дію.' },
    { status: 409 },
  );

/** Повернення у вікно: завдання перечитується у фоні. */
const refocus = (queryClient: ReturnType<typeof open>['queryClient']) => act(() => queryClient.refetchQueries());

const clean = { recognized: 1, unknown: 0, conflicts: 0, warnings: 0 };
const applyPanel = () => screen.getByRole('region', { name: 'Застосування імпорту' });
const catalogDown: ImportReportRow = {
  severity: 'ERROR',
  type: 'CATALOG',
  suggestions: [],
  message: 'Не вдалося отримати каталог із сервера розкладу. Зіставлення з каталогом не виконано — повторіть його (збережіть зіставлення), коли сервер розкладу буде доступний.',
} as unknown as ImportReportRow;

describe('рішення й параметри на сусідніх вкладках', () => {
  const discipline: ImportReportRow = { severity: 'INFO', type: 'DISCIPLINE', raw: 'ЕУІТП', suggestions: [], location: 'титул' };
  const noHours: ImportReportRow = { severity: 'ERROR', type: 'OPTIONS', raw: '', suggestions: [], location: 'параметри імпорту', message: 'У програмі не вказано годин на тиждень.' };
  const program = jobOf({
    kind: 'DISCIPLINE_PROGRAM',
    fileName: 'програма.docx',
    options: { groupCodes: ['4КІ1'] },
    draft: { discipline: 'Економіка', rows: [], checks: [], warnings: [], source: 'TABLE' },
    report: [noHours, discipline],
  });

  // planning-system-0
  it('збереження параметрів не стирає незбереженого рішення, навіть коли імпорт стає готовим', async () => {
    serveEdits(program, (_kind, body: { options: ImportJob['options'] }) => ({ ...program, version: 4, status: 'READY', canApply: true, report: [discipline], summary: clean, options: body.options }));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('tab', { name: /Рішення/ }));
    await user.click(await screen.findByRole('button', { name: /^Дії: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }));
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    await user.type(screen.getByRole('spinbutton', { name: /Годин на тиждень/ }), '2');
    await user.click(screen.getByRole('button', { name: 'Зберегти параметри' }));

    expect(await within(applyPanel()).findByText(/Спершу збережіть зміни на вкладці «Рішення»/)).toBeInTheDocument();
    expect(within(applyPanel()).getByRole('button', { name: 'Застосувати' })).toBeDisabled();
    await user.click(screen.getByRole('tab', { name: /Рішення/ }));
    expect(screen.getByRole('button', { name: 'Створити дисципліну' })).toBeInTheDocument();
    expect(screen.queryByText('Створимо нову дисципліну')).not.toBeInTheDocument();
  });

  it('збережені рішення більше не вважаються незбереженими', async () => {
    const { sent } = serveEdits({ ...program, status: 'READY', canApply: true, report: [discipline], summary: clean }, (_kind, body: { mappings: ImportJob['mappings'] }, current) => ({ ...current, version: 4, mappings: body.mappings }));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('tab', { name: /Рішення/ }));
    await user.click(await screen.findByRole('button', { name: /^Дії: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }));
    await user.click(screen.getByRole('button', { name: 'Створити дисципліну' }));
    expect(screen.getByText('Рішення не збережено')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    expect(await screen.findByText('Рішення збережено')).toBeInTheDocument();
    expect(within(applyPanel()).getByRole('button', { name: 'Застосувати' })).toBeEnabled();
    expect(sent).toEqual([['mappings', { mappings: [{ type: 'DISCIPLINE', raw: 'ЕУІТП', targetId: null, createNew: {}, addAlias: false }] }]]);
  });

  it('збій фонового оновлення не прибирає вкладок із незбереженим', async () => {
    serveEdits({ ...program, status: 'READY', canApply: true, report: [discipline], summary: clean }, (_kind, _body, current) => current);
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole('tab', { name: /Рішення/ }));
    await user.click(await screen.findByRole('button', { name: /^Дії: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Скасувати рішення' }));
    server.use(http.get(apiPath('/import/jobs/:id'), () => HttpResponse.json({ status: 403, detail: 'Немає доступу.' }, { status: 403 })));
    await refocus(queryClient);
    expect(await screen.findByText('Стан імпорту не оновлено.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Створити дисципліну' })).toBeInTheDocument();
  });
});

describe('рядки розпорядження тим часом змінив хтось інший', () => {
  const mine = jobOf({ status: 'READY', canApply: true, report: [], summary: clean, draft: { ...addendum, number: 35 } });
  const theirs: ImportJob = { ...mine, version: 4, draft: { ...addendum, number: 35, notes: ['виправив колега'], reviewed: true } };
  const save = (_kind: PutKind, body: { version: number } & OrderDraft, current: ImportJob) =>
    body.version !== current.version ? stale() : { ...current, version: (current.version ?? 0) + 1, draft: { ...(current.draft as OrderDraft), ...body } };
  const notes = () => screen.getByRole('textbox', { name: /Примітки/ });

  // planning-system-1
  it('зберігає з версією, яку відкрили: 409, введене на місці, а свіжі рядки — за кнопкою', async () => {
    const { sent, set } = serveEdits(mine, save as never);
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole('button', { name: 'Виправити рядки' }));
    await user.type(notes(), 'моя правка');
    set(theirs);
    await refocus(queryClient);
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Ці рядки щойно змінив хтось інший, тому ваші правки не збережено/);
    expect(sent).toEqual([['draft', expect.objectContaining({ version: 3, notes: ['моя правка'] })]]);
    expect(notes()).toHaveValue('моя правка');

    await user.click(screen.getByRole('button', { name: 'Показати свіжі рядки' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Показати свіжі рядки?' });
    await user.click(within(ask).getByRole('button', { name: 'Повернутися до рядків' }));
    expect(notes()).toHaveValue('моя правка');
    await user.click(screen.getByRole('button', { name: 'Показати свіжі рядки' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Показати свіжі рядки' }));
    await waitFor(() => expect(notes()).toHaveValue('виправив колега'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.type(notes(), ' і я');
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));
    expect(await screen.findByRole('button', { name: 'Виправити рядки' })).toBeInTheDocument();
    expect(sent.at(-1)).toEqual(['draft', expect.objectContaining({ version: 4, notes: ['виправив колега і я'] })]);
  });

  it('версію підняло інше збереження, а рядки ті самі — конфлікту немає', async () => {
    const { sent, set } = serveEdits(mine, save as never);
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole('button', { name: 'Виправити рядки' }));
    await user.type(notes(), 'моя правка');
    set({ ...mine, version: 4 });
    await refocus(queryClient);
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));
    expect(await screen.findByRole('button', { name: 'Виправити рядки' })).toBeInTheDocument();
    expect(sent).toEqual([['draft', expect.objectContaining({ version: 4 })]]);
  });

  it('версію підняли деінде, а рядки ті самі — друге збереження проходить', async () => {
    const { sent, set } = serveEdits(mine, save as never);
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Виправити рядки' }));
    await user.type(notes(), 'моя правка');
    set({ ...mine, version: 4 });
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Дані вже змінив хтось інший. Ми оновили їх — перевірте й повторіть дію.');
    expect(screen.queryByRole('button', { name: 'Показати свіжі рядки' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти звірені рядки' }));
    expect(await screen.findByRole('button', { name: 'Виправити рядки' })).toBeInTheDocument();
    expect(sent.at(-1)).toEqual(['draft', expect.objectContaining({ version: 4, notes: ['моя правка'] })]);
  });

  it('імпорт уже застосували деінде — введене лишається видним, але зберегти його не можна', async () => {
    const { set } = serveEdits(mine, save as never);
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole('button', { name: 'Виправити рядки' }));
    await user.type(notes(), 'моя правка');
    set({ ...theirs, status: 'APPLIED', canApply: false });
    await refocus(queryClient);
    expect(await screen.findByText(/Імпорт уже застосував хтось інший/)).toBeInTheDocument();
    expect(notes()).toHaveValue('моя правка');
    expect(screen.getByRole('button', { name: 'Зберегти звірені рядки' })).toBeDisabled();
  });
});

describe('файл розібрано, коли каталог не відповідав', () => {
  const timetable = jobOf({
    kind: 'TIMETABLE_XLSX',
    fileName: 'розклад.xlsx',
    report: [catalogDown],
    summary: { recognized: 0, unknown: 0, conflicts: 1, warnings: 0 },
    draft: { sheet: 'Розклад друк', groups: [], teachers: [], disciplines: [], rooms: [], lessons: [], bellProfiles: [] },
  });

  // planning-system-2: після перевірки нові назви мають свій початковий стан, а не «без рішення»
  it('каже, що назв не звірено, і «Перевірити знову» звіряє їх без нового завантаження', async () => {
    const found: ImportReportRow = { severity: 'INFO', type: 'DISCIPLINE', raw: 'Соціол.', suggestions: [], location: '1 курс' };
    const { sent } = serveEdits(timetable, (_kind, _body, current) => ({ ...current, version: 4, status: 'READY', canApply: true, report: [found], summary: { ...clean, unknown: 1 } }));
    const user = userEvent.setup();
    open();
    expect(await screen.findByText('Назви з файлу ще не звірено з каталогом')).toBeInTheDocument();
    expect(screen.queryByText(/Усі назви/)).not.toBeInTheDocument();
    expect(within(applyPanel()).getByText('Застосувати можна, коли назви з файлу буде звірено з каталогом.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Перевірити знову' }));
    expect(await screen.findByText('Створимо нову дисципліну')).toBeInTheDocument();
    expect(sent).toEqual([['mappings', { mappings: [] }]]);
    expect(screen.getByText('Рішення збережено')).toBeInTheDocument();
    expect(within(applyPanel()).getByRole('button', { name: 'Застосувати' })).toBeEnabled();
    expect(screen.getByRole('tabpanel', { name: /Рішення/ })).toHaveFocus();
  });

  it('каталог досі недоступний — причина поруч із кнопкою', async () => {
    serveEdits(timetable, () => HttpResponse.json({ status: 503, detail: 'Не вдалося отримати каталог із сервера розкладу. Спробуйте пізніше.' }, { status: 503 }));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Перевірити знову' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося отримати каталог із сервера розкладу. Спробуйте пізніше.');
    expect(screen.getByRole('button', { name: 'Перевірити знову' })).toBeEnabled();
  });

  // planning-system-extra-0
  it('розпорядження теж не твердить, що всі назви є в каталозі', async () => {
    const { sent } = serveEdits(jobOf({ report: [catalogDown], draft: { ...addendum, number: 35 } }), (_kind, _body, current) => ({ ...current, version: 4, status: 'READY', canApply: true, report: [], summary: clean }));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Перевірити знову' }));
    expect(await screen.findByText('Усі назви є в каталозі')).toBeInTheDocument();
    expect(sent).toEqual([['mappings', { mappings: [] }]]);
  });

  it('графік не називає кодів невідомими, доки їх не звірено з видами періодів', async () => {
    const { draft } = academicCalendarDraft(null);
    const unread = { ...draft, periods: [], check: null, codes: draft.codes.map((code) => ({ ...code, kindCode: null, kindName: null, effect: null })) };
    serveEdits(jobOf({ kind: 'ACADEMIC_CALENDAR_XLSX', fileName: 'графік.xlsx', report: [catalogDown], draft: unread }), (_kind, _body, current) => current);
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('tab', { name: 'Чернетка' }));
    expect(screen.getByText(/Коди й періоди ще не звірено з каталогом/)).toBeInTheDocument();
    expect(screen.queryByText(/Невідомі коди/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /невідомий/ })).not.toBeInTheDocument();
  });
});

describe('група графіка, якої немає в каталозі', () => {
  const { draft } = academicCalendarDraft(null);
  const missing: ImportReportRow = {
    severity: 'ERROR',
    type: 'GROUP',
    raw: '4РТ2',
    suggestions: [],
    location: '2026-2027!рядок 44',
    message: 'Немає в каталозі. Цей імпорт не створює нових груп. Зіставте її з групою каталогу або пропустіть на вкладці «Рішення».',
  };
  const calendar = jobOf({ kind: 'ACADEMIC_CALENDAR_XLSX', fileName: 'графік.xlsx', report: [missing], draft: { ...draft, check: null } });
  /** Як importer: пропущеної групи у звіті немає; незіставлена блокує. */
  const answer = (_kind: PutKind, body: { options?: ImportJob['options']; mappings?: ImportJob['mappings'] }, current: ImportJob): ImportJob => {
    const next = { ...current, version: (current.version ?? 0) + 1, options: body.options ?? current.options, mappings: body.mappings ?? current.mappings };
    const target = next.mappings?.find((m) => m.raw === '4РТ2')?.targetId;
    const report: ImportReportRow[] = next.options?.skipGroups?.includes('4РТ2')
      ? []
      : [target ? { ...missing, severity: 'OK', matched: { id: target, label: '4КІ1', score: 1 }, message: 'Зіставлено вручну.' } : missing];
    const blocked = report.some((row) => row.severity === 'ERROR');
    return { ...next, report, status: blocked ? 'NEEDS_REVIEW' : 'READY', canApply: !blocked, summary: { ...clean, conflicts: blocked ? 1 : 0 } };
  };

  // planning-system-extra-1
  it('групу можна пропустити, рішення видно й після збереження, а передумавши — зіставити', async () => {
    const { sent } = serveEdits({ ...calendar, options: { skipCodes: ['Ф'] } }, answer);
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Пропустити групу' }));
    expect(screen.getByText(/Групу пропустимо/)).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    expect(await screen.findByText('Рішення збережено')).toBeInTheDocument();
    expect(sent).toEqual([['options', { version: 3, options: { skipCodes: ['Ф'], skipGroups: ['4РТ2'] } }]]);
    expect(screen.getByText(/Групу пропустимо/)).toBeInTheDocument();
    expect(within(applyPanel()).getByRole('button', { name: 'Застосувати' })).toBeEnabled();

    await user.click(await screen.findByRole('button', { name: 'Дії: «4РТ2»' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Інший запис каталогу…' }));
    await user.click(await screen.findByRole('combobox', { name: 'Запис каталогу для «4РТ2»' }));
    await user.click(await screen.findByRole('option', { name: /^4КІ1/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    expect(await screen.findByText('Рішення збережено')).toBeInTheDocument();
    // спершу група знову в імпорті, потім — зіставлення з нею
    expect(sent.slice(1).map(([kind]) => kind)).toEqual(['options', 'mappings']);
    expect(sent[1]).toEqual(['options', { version: 4, options: { skipCodes: ['Ф'], skipGroups: [] } }]);
    expect(screen.getByText(/Це «4КІ1»/)).toBeInTheDocument();
  });

  it('збережена пропущена група не стирає незбережених кодів на «Чернетці»', async () => {
    serveEdits(calendar, answer);
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('tab', { name: 'Чернетка' }));
    // сервер розкладу доступний: періоди не перевірено, бо групу ще не вирішено
    expect(screen.getByText(/це станеться, коли ви вирішите, що робити з невідомими назвами й кодами/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^НС / }));
    await user.click(screen.getByRole('tab', { name: /Рішення/ }));
    await user.click(screen.getByRole('button', { name: 'Пропустити групу' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    // коди зберігає «Перевірити знову»: кнопки «Зберегти» на «Чернетці» графіка немає
    expect(await within(applyPanel()).findByText(/Спершу натисніть «Перевірити знову» на вкладці «Чернетка»/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Чернетка' }));
    expect(screen.getByRole('button', { name: /^НС .*пропущено/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('завдання тим часом змінив хтось інший — вибране лишається, і друге збереження проходить', async () => {
    let first = true;
    const { sent, set } = serveEdits(calendar, ((kind: PutKind, body: never, current: ImportJob) => {
      if (!first) return answer(kind, body, current);
      first = false;
      set({ ...calendar, version: 9 });
      return stale();
    }) as never);
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole('button', { name: 'Пропустити групу' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Дані вже змінив хтось інший. Ми оновили їх — перевірте й повторіть дію.');
    expect(screen.getByText(/Групу пропустимо/)).toBeInTheDocument();
    await waitFor(() => expect(queryClient.getQueryData<ImportJob>(qk.importer.job('job-1'))?.version).toBe(9));
    await user.click(screen.getByRole('button', { name: 'Зберегти рішення' }));
    expect(await screen.findByText('Рішення збережено')).toBeInTheDocument();
    expect(sent.at(-1)).toEqual(['options', { version: 9, options: { skipGroups: ['4РТ2'] } }]);
  });
});
