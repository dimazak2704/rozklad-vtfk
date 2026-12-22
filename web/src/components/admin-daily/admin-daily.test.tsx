import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeOption } from '@/api/admin-daily';
import { api } from '@/api/client';
import type { AbsenceDto, ChangeDto, Conflict, CreateChangeRequest, LessonOptionsDto, OrderDto, SettingsDto } from '@/api/types';
import {
  DAY_PLAN,
  FIXTURE_LESSON,
  FIXTURE_TEACHERS,
  OPTIONS_EMPTY_POOL,
  OPTIONS_EQUAL,
  OPTIONS_PAST,
  OPTIONS_RECOMMENDED,
  TEACHER_AVAILABILITY,
} from '@/mocks/fixtures/lesson-options';
import { apiPath, conflict, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { useNavigate } from 'react-router';
import ChangesPage from '@/pages/admin/ChangesPage';
import DashboardPage from '@/pages/admin/DashboardPage';
import OrdersPage from '@/pages/admin/OrdersPage';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialogHost';
import { renderWithProviders } from '@/test/render';
import { OptionsPanel } from './changes/OptionsPanel';
import type { ManualChoice } from './changes/useDecisionActions';
import { NBSP } from './format';
import { optionKey, type LessonEntry, type PlanChoice } from './model';
import { OrderSheet } from './orders/OrderSheet';
import { SettingsForm } from './settings/SettingsForm';

const NOW = new Date('2026-11-09T05:40:00Z');

// форми й сторінки рендеряться повністю (Radix, react-hook-form, мок-API): кілька секунд під навантаженням — норма
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
});
afterEach(() => vi.useRealTimers());

const ORDER: OrderDto = {
  id: 'o-35',
  number: 35,
  date: '2026-10-19',
  kind: 'ORDER',
  parentId: null,
  status: 'PUBLISHED',
  title: 'РОЗПОРЯДЖЕННЯ №35',
  subtitle: 'По коледжу про деякі зміни в розкладі занять',
  dateLabel: 'На 19 жовтня 2026 р.',
  publishedAt: '2026-10-16T12:40:00Z',
  publishedBy: 'admin',
  version: 1,
  imported: false,
  revision: 1,
  correctedAt: null,
  correctedBy: null,
  weekdayLabel: 'ПОНЕДІЛОК',
  parityLabel: 'ЗНАМЕННИК',
  items: [
    { id: 'i1', groupCode: '1ТК1', pairLabel: '1-4', rowType: 'BLOCK', fromDiscipline: 'ЗУ', fromTeacher: 'Ємельяненко', reasonText: null, toDiscipline: null, toTeacher: null, roomText: '204', changeId: null },
    { id: 'i2', groupCode: '1ОП2', pairLabel: '4', rowType: 'ADDITIONAL', fromDiscipline: null, fromTeacher: null, reasonText: null, toDiscipline: 'БЖ', toTeacher: 'Погосян', roomText: '403', changeId: null },
    { id: 'i3', groupCode: '1ТК1', pairLabel: '1', rowType: 'CANCELLATION', fromDiscipline: 'Ін. мова', fromTeacher: 'Крисак Л. (п.)', reasonText: 'Відп.', toDiscipline: null, toTeacher: null, roomText: null, changeId: null },
    { id: 'i4', groupCode: '4КІ1', pairLabel: '2', rowType: 'REPLACEMENT', fromDiscipline: 'СТП', fromTeacher: 'Кренцін', reasonText: 'Зв.зам.', toDiscipline: 'НДКС', toTeacher: 'Непийвода', roomText: '6', changeId: null },
  ],
  roomChanges: [{ id: 'r1', groupCode: '2КІ1', pairLabel: '3', rowType: 'ROOM_CHANGE', fromDiscipline: null, fromTeacher: null, reasonText: null, toDiscipline: null, toTeacher: null, roomText: '304/309', changeId: null }],
  notes: ['Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.'],
  signatoryPosition: 'Заступник директора з НР',
  signatoryName: 'Микола ПОЛІЩУК',
};

describe('аркуш розпорядження', () => {
  it('відтворює формат коледжу: шапка, обʼєднані колонки, усі типи рядків, примітки й підпис', () => {
    renderWithProviders(<OrderSheet order={ORDER} />);
    // між числом і місяцем — нерозривний пробіл (formatLongDate), тому \s
    const sheet = screen.getByRole('article', { name: /Розпорядження №35 на 19\sжовтня 2026/ });
    expect(within(sheet).getByText('ПОНЕДІЛОК - ЗНАМЕННИК')).toBeInTheDocument();
    // дата — як у документах коледжу (день двома цифрами, «рік»), незалежно від dateLabel core
    expect(within(sheet).getByText('На 19 жовтня 2026 рік')).toBeInTheDocument();
    expect(within(sheet).getByRole('columnheader', { name: 'Ауд.' })).toBeInTheDocument();
    expect(within(sheet).getByRole('columnheader', { name: 'За розкладом' })).toHaveAttribute('colspan', '2');
    expect(within(sheet).getByRole('columnheader', { name: 'По заміні' })).toHaveAttribute('colspan', '2');
    expect(within(sheet).getByText('Пари не буде')).toHaveAttribute('colspan', '2');
    expect(within(sheet).getByText('ДОДАТКОВО')).toHaveAttribute('colspan', '2');
    expect(within(sheet).getByText('1-4')).toBeInTheDocument();
    expect(within(sheet).getByRole('rowheader', { name: 'ЗАМІНА АУДИТОРІЙ' })).toHaveAttribute('colspan', '8');
    // заміна аудиторії — вісім окремих комірок з лініями колонок; дві аудиторії одна під одною, як у DOCX
    const roomRow = within(sheet).getAllByRole('row').find((row) => row.textContent?.includes('2КІ1'));
    expect(roomRow?.querySelectorAll('td')).toHaveLength(8);
    expect(within(roomRow!).getByText((_, node) => node?.textContent === '304\n309' && node.tagName === 'SPAN')).toBeInTheDocument();
    // порожній роздільник перед «ЗАМІНА АУДИТОРІЙ» теж має всі вісім колонок
    const section = within(sheet).getByRole('rowheader', { name: 'ЗАМІНА АУДИТОРІЙ' }).closest('tr');
    expect(section?.previousElementSibling?.querySelectorAll('td')).toHaveLength(8);
    expect(within(sheet).getByRole('table')).toHaveAttribute('data-density', 'normal');
    expect(within(sheet).getByText('Микола ПОЛІЩУК')).toBeInTheDocument();
    expect(within(sheet).queryByText('ЧЕРНЕТКА')).not.toBeInTheDocument();
  });

  it('чернетка — без номера, з водяним знаком і поясненням, коли рядків ще немає', () => {
    renderWithProviders(<OrderSheet order={{ ...ORDER, status: 'DRAFT', number: null, items: [], roomChanges: [] }} />);
    expect(screen.getByRole('article', { name: /№ ____.*\(чернетка\)/ })).toBeInTheDocument();
    expect(screen.getByText('ЧЕРНЕТКА')).toBeInTheDocument();
    expect(screen.getByText('Підтверджених змін на цю дату ще немає')).toBeInTheDocument();
  });

  it('без парності друкує лише день тижня, без висячого дефіса', () => {
    renderWithProviders(<OrderSheet order={{ ...ORDER, parityLabel: '' }} />);
    const sheet = screen.getByRole('article');
    expect(within(sheet).getByText('ПОНЕДІЛОК')).toBeInTheDocument();
    expect(within(sheet).queryByText(/ПОНЕДІЛОК -/)).not.toBeInTheDocument();
  });

  it('друкує той самий текст, що DOCX: «Вичит.» без причини й «Об’єднання підгруп» з типографським апострофом', () => {
    const base = ORDER.items[3]!;
    renderWithProviders(
      <OrderSheet
        order={{
          ...ORDER,
          items: [
            { ...base, id: 'f1', rowType: 'FINISHED', reasonText: null },
            { ...base, id: 'f2', groupCode: '3ЕА2', rowType: 'FINISHED', reasonText: 'Хвороба' },
            { ...base, id: 'm1', groupCode: '2ВЕ', rowType: 'MERGE_SUBGROUPS', reasonText: 'Відп.', toDiscipline: 'Ін.мова', toTeacher: 'Можаровська' },
            { ...base, id: 'm2', groupCode: '2ТК', rowType: 'MERGE_SUBGROUPS', reasonText: 'Відп.', toDiscipline: null, toTeacher: 'Крисак Л.' },
          ],
          notes: ['  '],
        }}
      />,
    );
    const sheet = screen.getByRole('article');
    expect(within(sheet).getByText('Вичит.')).toBeInTheDocument();
    expect(within(sheet).getByText('Хвороба')).toBeInTheDocument();
    expect(within(sheet).getByText('Об’єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи')).toHaveAttribute('colspan', '2');
    // без дисципліни — лише викладач, без «—» на її місці (як OrderDocxRenderer.merged)
    expect(within(sheet).getByText('Об’єднання підгруп: Крисак Л. — обидві підгрупи')).toBeInTheDocument();
    // порожня примітка не друкується
    expect(sheet.querySelectorAll('footer')).toHaveLength(1);
    expect(sheet.querySelector('footer')?.previousElementSibling?.tagName).toBe('TABLE');
  });

  it('наведення на рядок додаткових пар 3–4 називає обидві пари', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const block = {
      id: 'c-block',
      kind: 'ADDITIONAL',
      status: 'APPLIED',
      group: { id: 'g', code: '1ОП2', course: 1 },
      pairFrom: 3,
      pairTo: 4,
      history: [],
    } as unknown as ChangeDto;
    renderWithProviders(
      <OrderSheet order={{ ...ORDER, items: [{ ...ORDER.items[1]!, pairLabel: '3-4', changeId: block.id }] }} changes={new Map([[block.id, block]])} />,
    );
    await user.hover(screen.getByText('Погосян'));
    expect(await screen.findByText(/1ОП2, 3–4\sпари/)).toBeInTheDocument();
  });

  it('доповнення називає основне розпорядження', () => {
    renderWithProviders(<OrderSheet order={{ ...ORDER, kind: 'AMENDMENT', number: 37, parentId: 'o-35' }} parentNumber={35} />);
    expect(screen.getByRole('article', { name: /Доповнення №37 до розпорядження №35/ })).toBeInTheDocument();
  });

  it('виправлення друкується під номером розпорядження, яке виправляє', () => {
    renderWithProviders(
      <OrderSheet order={{ ...ORDER, kind: 'CORRECTION', status: 'DRAFT', number: null, parentId: 'o-35', publishedAt: null }} parentNumber={35} />,
    );
    const sheet = screen.getByRole('article', { name: /^Виправлення розпорядження №35 на 19\sжовтня\s2026 \(чернетка\)$/ });
    expect(within(sheet).getByText(/РОЗПОРЯДЖЕННЯ/).closest('p')).toHaveTextContent(/№35$/);
  });
});

describe('варіанти рішення (рекомендатор v2)', () => {
  const absence: AbsenceDto = {
    id: 'a-krysak',
    teacher: FIXTURE_TEACHERS.krysak,
    dateFrom: '2026-11-09',
    dateTo: '2026-11-11',
    pairs: null,
    reasonCategory: 'SICK_LEAVE',
    comment: null,
    source: 'BOT',
    status: 'ACTIVE',
    createdBy: 'telegram-bot',
    createdAt: '2026-11-09T04:00:00Z',
    version: 0,
  };
  const entry: LessonEntry = {
    absence,
    item: { date: '2026-11-09', lesson: FIXTURE_LESSON, decision: null, asSubstitute: false },
    state: 'uncovered',
    change: null,
  };

  function serve(options: LessonOptionsDto) {
    server.use(
      http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(options)),
      http.get(apiPath('/admin/lessons/:id/teacher-availability'), () => HttpResponse.json(TEACHER_AVAILABILITY)),
      http.get(apiPath('/admin/absences/:id/plan'), () => HttpResponse.json(DAY_PLAN)),
    );
  }

  /** Стан вибору, як у ChangesPage: панель лише повідомляє, що обрано. */
  function Harness(props: {
    onAct: (option: ChangeOption) => void;
    onAssignManual?: (choice: ManualChoice) => Promise<boolean>;
    onApplyPlan?: (choices: PlanChoice[]) => Promise<boolean>;
    approvalMode?: string;
    planCount?: number;
  }) {
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [expanded, setExpanded] = useState(false);
    return (
      <OptionsPanel
        entry={entry}
        approvalMode={props.approvalMode ?? 'CONFIRM'}
        reasonCode="ABSENT"
        reasonText=""
        onReasonCodeChange={() => undefined}
        onReasonTextChange={() => undefined}
        selectedKey={selectedKey}
        onSelect={(option) => setSelectedKey(optionKey(option))}
        expanded={expanded}
        onExpandedChange={setExpanded}
        saving={null}
        planSaving={false}
        onAct={props.onAct}
        onAssignManual={props.onAssignManual ?? (() => Promise.resolve(true))}
        planCount={props.planCount ?? 1}
        onApplyPlan={props.onApplyPlan ?? (() => Promise.resolve(true))}
        decisionBusy={null}
        onResend={() => undefined}
        onConfirm={() => undefined}
        onCancelDecision={() => undefined}
        onRevise={() => undefined}
      />
    );
  }

  const rows = () => within(screen.getByRole('list', { name: 'Варіанти' })).getAllByRole('button', { pressed: false }).concat(
    within(screen.getByRole('list', { name: 'Варіанти' })).queryAllByRole('button', { pressed: true }),
  );

  it('один список у порядку сервера: три рядки, «Ще варіанти», без балів і номерів', async () => {
    serve(OPTIONS_RECOMMENDED);
    const user = userEvent.setup();
    const { container } = renderWithProviders(<Harness onAct={vi.fn()} />);
    await screen.findByRole('list', { name: 'Варіанти' });
    // рекомендований перший уже обраний (розгорнутий блок), тож рахуємо всі кнопки вибору
    const titles = rows().map((b) => b.textContent);
    expect(titles).toHaveLength(3);
    expect(titles.some((t) => t.includes('НДКС — Непийвода'))).toBe(true);
    // обʼєднання: дія окремо, а хто й де — рядком нижче, без повтору прізвища реченням сервера
    const merge = titles.find((t) => t.includes('Обʼєднати підгрупи'));
    expect(merge).toBe(`Обʼєднати підгрупи Можаровська${NBSP}· ауд. 12`);
    // жодних вкладок, шкал і «N зі 100»
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/зі 100|\b(100|90|80)\b/);

    const more = screen.getByRole('button', { name: 'Ще 2 варіанти' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(rows()).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Менше варіантів' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('«Найкращий варіант» лише на першому й лише коли сервер так позначив — він одразу обраний; відмови й аудиторія', async () => {
    serve(OPTIONS_RECOMMENDED);
    renderWithProviders(<Harness onAct={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    expect(within(list).getAllByText('Найкращий варіант')).toHaveLength(1);
    const best = within(list).getByRole('button', { pressed: true });
    expect(best).toHaveTextContent('Найкращий варіант');
    expect(best).toHaveTextContent('НДКС — Непийвода');
    // єдина головна дія — у розгорнутому блоці найкращого
    expect(within(list).getAllByRole('button', { name: 'Надіслати прохання' })).toHaveLength(1);
    // смуги — реченнями: «Теж підходить», «З нюансами»
    expect(within(list).getByText('З нюансами')).toBeInTheDocument();
    expect(screen.queryByText('Рівноцінні варіанти — оберіть самі')).not.toBeInTheDocument();
    const previous = screen.getByText('Відмови · 1');
    expect(screen.getByText(/^Ганза/)).not.toBeVisible();
    await userEvent.click(previous);
    expect(screen.getByText(/^Ганза/)).toBeVisible();
    expect(screen.getByText(/14:05$/)).toBeVisible();
    // аудиторія, куди прийде група: своя аудиторія замінника й аудиторія іншої підгрупи
    expect(within(list).getByText('ауд. 6')).toBeInTheDocument();
    expect(within(list).getByText('ауд. 12')).toBeInTheDocument();
    // «⚠» видно словом і кольором; у рядку не більше трьох чипів
    const caution = within(list).getAllByRole('listitem').find((li) => li.textContent.includes('Прогр. — Стець'));
    expect(caution).toBeDefined();
    expect(within(caution as HTMLElement).getByText(/Вже має пару з цією групою/)).toBeInTheDocument();
    // у спокої — одне застереження; обраний рядок показує всі
    expect(within(caution as HTMLElement).getAllByText('Увага:')).toHaveLength(1);
    await userEvent.click(within(caution as HTMLElement).getByRole('button', { pressed: false }));
    expect(within(caution as HTMLElement).getAllByText('Увага:').length).toBeGreaterThan(1);
  });

  it('без рекомендації — «Рівноцінні варіанти»; минула пара — свій заголовок; порожній пул — пояснення', async () => {
    serve(OPTIONS_EQUAL);
    const { unmount } = renderWithProviders(<Harness onAct={vi.fn()} />);
    expect(await screen.findByText('Рівноцінні варіанти — оберіть самі')).toBeInTheDocument();
    expect(screen.queryByText('Найкращий варіант')).not.toBeInTheDocument();
    unmount();

    serve(OPTIONS_PAST);
    const past = renderWithProviders(<Harness onAct={vi.fn()} />);
    expect(await screen.findByText('Заняття вже минуло — позначте, що було насправді.')).toBeInTheDocument();
    past.unmount();

    serve(OPTIONS_EMPTY_POOL);
    renderWithProviders(<Harness onAct={vi.fn()} />);
    expect(await screen.findByText('На цю пару немає вільних викладачів групи.')).toBeInTheDocument();
  });

  it('keeps the manual route without suggesting unavailable actions when no options exist', async () => {
    serve({ ...OPTIONS_EMPTY_POOL, options: [] });
    renderWithProviders(<Harness onAct={vi.fn()} />);
    expect(await screen.findByText('Варіантів немає')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Інший викладач…' })).toBeEnabled();
    expect(screen.queryByText(/немає вільних викладачів|скасувати пару|призначте викладача/i)).toBeNull();
  });

  it('вибір ≠ дія: клік лише обирає, дія — кнопка в обраному рядку або Enter', async () => {
    serve(OPTIONS_RECOMMENDED);
    const user = userEvent.setup();
    const onAct = vi.fn();
    renderWithProviders(<Harness onAct={onAct} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    // рекомендований обрано одразу: одна дія — у його блоці; решта рядків без кнопок
    expect(within(list).getAllByRole('button', { name: 'Надіслати прохання' })).toHaveLength(1);

    const merge = within(list).getByRole('button', { name: /^Обʼєднати підгрупи Можаровська/, pressed: false });
    await user.click(merge);
    expect(onAct).not.toHaveBeenCalled();
    expect(merge).toHaveAttribute('aria-pressed', 'true');
    const send = within(list).getByRole('button', { name: 'Надіслати прохання' });
    await user.click(send);
    expect(onAct).toHaveBeenCalledOnce();
    expect(onAct.mock.calls[0]?.[0]).toMatchObject({ kind: 'MERGE_SUBGROUPS' });

    // Enter на обраному рядку — та сама дія; на необраному — лише вибір
    const first = within(list).getByRole('button', { name: /НДКС — Непийвода/, pressed: false });
    first.focus();
    await user.keyboard('{Enter}');
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(onAct).toHaveBeenCalledOnce();
    await user.keyboard('{Enter}');
    expect(onAct).toHaveBeenCalledTimes(2);
    expect(onAct.mock.calls[1]?.[0]).toMatchObject({ kind: 'REPLACE_DISCIPLINE', teacher: { shortName: 'Непийвода' } });
  });

  it('напис дії за режимом: не CONFIRM — «Призначити», скасування — «Застосувати»', async () => {
    serve(OPTIONS_RECOMMENDED);
    const user = userEvent.setup();
    renderWithProviders(<Harness onAct={vi.fn()} approvalMode="NOTIFY" />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    // рекомендований уже обраний
    expect(within(list).getByRole('button', { name: /НДКС — Непийвода/, pressed: true })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Призначити' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ще 2 варіанти' }));
    await user.click(within(list).getByRole('button', { name: /Пари не буде/, pressed: false }));
    expect(within(list).getByRole('button', { name: 'Застосувати' })).toBeInTheDocument();
  });

  async function openManual(onAssignManual = vi.fn((_choice: ManualChoice) => Promise.resolve(true))) {
    serve(OPTIONS_RECOMMENDED);
    const user = userEvent.setup();
    renderWithProviders(<Harness onAct={vi.fn()} onAssignManual={onAssignManual} />);
    await user.click(await screen.findByRole('button', { name: 'Інший викладач…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Інший викладач на 3 пару' });
    await within(dialog).findByRole('radiogroup', { name: 'Ведуть у 1М (1 п/г)' });
    return { user, dialog, onAssignManual };
  }

  it('«Інший викладач…»: спершу викладачі групи зі своїми дисциплінами, далі та сама дисципліна, решта згорнута', async () => {
    const { user, dialog } = await openManual();
    expect(within(dialog).getByText('Ручне призначення — лише як виняток.')).toBeInTheDocument();
    expect(within(dialog).getByPlaceholderText('Прізвище')).toBeInTheDocument();
    const group = within(dialog).getByRole('radiogroup', { name: 'Ведуть у 1М (1 п/г)' });
    expect(within(group).getAllByRole('radio').map((radio) => radio.id)).toHaveLength(4);
    expect(within(group).getByRole('radio', { name: 'Балунь — Укр.літ.' })).toBeEnabled();
    // вільний — з його іншими парами цього дня (core надсилає їх у detail)
    expect(within(group).getByRole('radio', { name: 'Балунь — Укр.літ.' })).toHaveAccessibleDescription('Вільний(а). Цього дня пар немає');
    expect(within(group).getByRole('radio', { name: 'Осадчук — Історія, Фіз.' })).toHaveAccessibleDescription(
      /Вільний\(а\)\. Цього дня має 2 і 4 пари\s*Не серед варіантів: веде лише всій групі, не підгрупі/,
    );
    expect(within(group).getByRole('radio', { name: 'Стець — Хімія' })).toBeDisabled();
    expect(within(group).getByText('Зайнятий(а): 3 пара, 4КІ2')).toBeInTheDocument();
    expect(within(group).getByText('Відмова о 14:05')).toBeInTheDocument();
    const same = within(dialog).getByRole('radiogroup', { name: 'Ведуть Ін.мова в інших групах і підгрупах' });
    expect(within(same).getByRole('radio', { name: 'Можаровська' })).toBeEnabled();
    // старіший core без detail для вільного — просто «Вільний(а)»
    expect(within(same).getByRole('radio', { name: 'Можаровська' })).toHaveAccessibleDescription('Вільний(а)');

    // «Інші викладачі» згорнуто: прізвищ не видно, доки не розгорнули
    const others = within(dialog).getByRole('button', { name: 'Інші викладачі (3)' });
    expect(others).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).queryByRole('radio', { name: 'Прокопчук' })).not.toBeInTheDocument();
    await user.click(others);
    expect(others).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByText('Недоступний(а) в цей час')).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Прокопчук' })).toBeEnabled();
    // згорнути можна, доки серед них нікого не обрано
    await user.click(others);
    expect(others).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).queryByRole('radio', { name: 'Прокопчук' })).not.toBeInTheDocument();
    await user.click(others);
    await user.click(within(dialog).getByRole('radio', { name: 'Прокопчук' }));
    // перемикач став заголовком, а сам список не перемонтувався: фокус лишився на обраному
    expect(within(dialog).getByRole('radio', { name: 'Прокопчук' })).toHaveFocus();
    expect(within(dialog).queryByRole('button', { name: 'Інші викладачі (3)' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('radiogroup', { name: 'Інші викладачі (3)' })).toBeInTheDocument();
  });

  it('«Інший викладач…»: викладач групи веде свою дисципліну («Зв.зам.»)', async () => {
    const { user, dialog, onAssignManual } = await openManual();
    const send = within(dialog).getByRole('button', { name: 'Надіслати прохання' });
    expect(send).toBeDisabled();

    await user.click(within(dialog).getByRole('radio', { name: 'Балунь — Укр.літ.' }));
    expect(within(dialog).getByText(/^Причина:/)).toHaveTextContent('Причина: взаємна заміна');
    expect(within(dialog).getByRole('button', { name: 'Розклад дня' })).toHaveAttribute('aria-expanded', 'false');
    await user.click(send);
    expect(onAssignManual).toHaveBeenLastCalledWith({
      teacher: FIXTURE_TEACHERS.balun,
      disciplineId: 'd-ukrlit',
      reason: { code: 'MUTUAL', text: '' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('«Інший викладач…»: до обраного прохання не дійде — кнопка його й не обіцяє', async () => {
    server.use(
      http.get(apiPath('/notify/email/reach'), ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.getAll('teacherId').map((teacherId) => ({ teacherId, reached: false, obstacle: 'NO_ACCOUNT' }))),
      ),
    );
    const { user, dialog } = await openManual();
    await user.click(within(dialog).getByRole('radio', { name: 'Балунь — Укр.літ.' }));
    expect(await within(dialog).findByRole('button', { name: 'Запропонувати' })).toBeEnabled();
    expect(within(dialog).queryByRole('button', { name: 'Надіслати прохання' })).not.toBeInTheDocument();
  });

  it('«Інший викладач…»: свої дисципліни, що ламають когорту, — лише явним вибором; за замовчуванням та сама', async () => {
    // Осадчук веде 1М лише для всієї групи (WHOLE_GROUP_ONLY), а пара — 1 п/г
    const { user, dialog, onAssignManual } = await openManual();
    await user.click(within(dialog).getByRole('radio', { name: 'Осадчук — Історія, Фіз.' }));
    const discipline = within(dialog).getByRole('combobox', { name: 'Дисципліна' });
    expect(discipline).toHaveTextContent('Ін.мова — та сама');
    expect(within(dialog).getByText(/^Причина:/)).toHaveTextContent('Причина: викладач відсутній');
    await user.click(discipline);
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Ін.мова — та сама',
      'Історія — веде всій групі, не підгрупі',
      'Фіз. — веде всій групі, не підгрупі',
    ]);
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Надіслати прохання' }));
    expect(onAssignManual).toHaveBeenLastCalledWith(expect.objectContaining({ disciplineId: null, reason: { code: 'ABSENT', text: '' } }));
  });

  it('«Інший викладач…»: свідомо обрана своя дисципліна поза когортою — REPLACE_DISCIPLINE із «Зв.зам.»', async () => {
    const { user, dialog, onAssignManual } = await openManual(vi.fn((_choice: ManualChoice) => Promise.resolve(false)));
    await user.click(within(dialog).getByRole('radio', { name: 'Осадчук — Історія, Фіз.' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Дисципліна' }));
    await user.click(await screen.findByRole('option', { name: 'Історія — веде всій групі, не підгрупі' }));
    expect(within(dialog).getByText(/^Причина:/)).toHaveTextContent('Причина: взаємна заміна');
    await user.click(within(dialog).getByRole('button', { name: 'Надіслати прохання' }));
    expect(onAssignManual).toHaveBeenLastCalledWith(expect.objectContaining({ disciplineId: 'd-hist', reason: { code: 'MUTUAL', text: '' } }));
  });

  it('«Інший викладач…»: змінену причину не стирає перехід на іншого викладача', async () => {
    const { user, dialog, onAssignManual } = await openManual();
    await user.click(within(dialog).getByRole('radio', { name: 'Балунь — Укр.літ.' }));
    await user.click(within(dialog).getByRole('button', { name: 'змінити' }));
    await user.click(within(dialog).getByRole('radio', { name: /^Інше/ }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Текст причини (до 20 символів)' }), 'Конф.');
    await user.click(within(dialog).getByRole('radio', { name: 'Осадчук — Історія, Фіз.' }));
    await user.click(within(dialog).getByRole('button', { name: 'Надіслати прохання' }));
    expect(onAssignManual).toHaveBeenLastCalledWith(
      expect.objectContaining({ teacher: expect.objectContaining({ shortName: 'Осадчук' }), reason: { code: 'OTHER', text: 'Конф.' } }),
    );
  });

  it('«Інший викладач…»: пошук розгортає «Інших викладачів», не з групи — дисципліна пари', async () => {
    const { user, dialog, onAssignManual } = await openManual();
    await user.type(within(dialog).getByPlaceholderText('Прізвище'), 'про');
    // розгорнуто примусово: замість перемикача, що нічого б не змінив, — звичайний заголовок розділу
    expect(await within(dialog).findByRole('radiogroup', { name: 'Інші викладачі (3)' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Інші викладачі (3)' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Прокопчук' }));
    expect(within(dialog).queryByRole('combobox', { name: 'Дисципліна' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Надіслати прохання' }));
    expect(onAssignManual).toHaveBeenLastCalledWith(
      expect.objectContaining({ teacher: expect.objectContaining({ shortName: 'Прокопчук' }), disciplineId: null }),
    );
  });

  it('обраний варіант має «Розклад дня»: смужка кандидата й групи, пара, яку заміняють, підсвічена', async () => {
    serve(OPTIONS_RECOMMENDED);
    server.use(
      http.get(apiPath('/public/schedule/:type/:id'), ({ params }) =>
        HttpResponse.json({
          owner: { type: params.type === 'group' ? 'GROUP' : 'TEACHER', id: String(params.id), label: '' },
          from: '2026-11-09',
          to: '2026-11-09',
          days: [
            {
              date: '2026-11-09',
              weekday: 1,
              weekdayLabel: 'ПОНЕДІЛОК',
              parity: 'NUMERATOR',
              studyDay: true,
              note: null,
              lessons: params.type === 'group' ? [FIXTURE_LESSON] : [],
            },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<Harness onAct={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    // лише в обраному рядку
    expect(within(list).getAllByRole('button', { name: 'Розклад дня' })).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'Розклад дня' }));
    const candidate = await within(list).findByRole('list', { name: 'Непийвода' });
    expect(within(candidate).getByText('3 пара: вільний(а) — пара, яку заміняють')).toBeInTheDocument();
    expect(within(list).getByRole('list', { name: '1М (1 п/г)' })).toHaveTextContent('Ін.мова');
    // інший варіант — смужка лишається розгорнутою, але вже без кандидата
    await user.click(screen.getByRole('button', { name: 'Ще 2 варіанти' }));
    await user.click(within(list).getByRole('button', { name: /Пари не буде/, pressed: false }));
    expect(within(list).getByRole('button', { name: 'Розклад дня' })).toHaveAttribute('aria-expanded', 'true');
    expect(await within(list).findByRole('list', { name: '1М (1 п/г)' })).toBeInTheDocument();
    expect(within(list).queryByRole('list', { name: 'Непийвода' })).not.toBeInTheDocument();
  });

  it('план дня: пропозиція не надсилається сама, підсумок прізвищами, «Запропонувати всі (n)»', async () => {
    serve(OPTIONS_RECOMMENDED);
    const user = userEvent.setup();
    const onApplyPlan = vi.fn((_choices: PlanChoice[]) => Promise.resolve(true));
    renderWithProviders(<Harness onAct={vi.fn()} onApplyPlan={onApplyPlan} planCount={2} />);
    await user.click(await screen.findByRole('button', { name: 'Запропонувати план дня' }));
    const dialog = await screen.findByRole('dialog', { name: 'План дня: Крисак Л.' });
    expect(await within(dialog).findByText('2 прохання на підтвердження: Непийвода, Балунь')).toBeInTheDocument();
    expect(onApplyPlan).not.toHaveBeenCalled();

    // другу пару лишаємо без рішення — у підсумку й на кнопці одна
    await user.click(within(dialog).getByRole('combobox', { name: 'Рішення для 4 пари, 1М' }));
    await user.click(await screen.findByRole('option', { name: 'Не вирішувати зараз' }));
    expect(within(dialog).getByText('1 прохання на підтвердження: Непийвода')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Запропонувати всі (1)' }));
    expect(onApplyPlan).toHaveBeenCalledOnce();
    expect(onApplyPlan.mock.calls[0]?.[0].map((c) => c.option.title)).toEqual(['НДКС — Непийвода']);
  });
});

describe('налаштування', () => {
  const settings: SettingsDto = {
    approvalMode: 'CONFIRM',
    confirmTimeoutMinutes: 15,
    signatoryPosition: 'Заступник директора з НР',
    signatoryName: 'Микола ПОЛІЩУК',
    collegeName: 'Вінницький технічний фаховий коледж',
    hoursPerPair: 2,
    showTeacherFullNames: false,
    changesHistoryDays: 7,
    activeBellProfileId: null,
    version: 0,
  };

  it('історія замін для відвідувачів: степпер від 0 до 365 днів, одиниця — у підписі, значення йде на сервер', async () => {
    let sent: unknown;
    server.use(
      http.put(apiPath('/admin/settings'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...settings, ...(sent as object), version: 1 });
      }),
    );
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      <SettingsForm settings={{ ...settings, changesHistoryDays: 0 }} guardNavigation={false} numbering={null} ai={null} />,
    );
    const days = screen.getByRole('spinbutton', { name: /^Історія замін для відвідувачів, днів/ });
    expect(days).toHaveValue('0');
    expect(days).toHaveAttribute('aria-valuemin', '0');
    expect(days).toHaveAttribute('aria-valuemax', '365');
    // у центрі степпера лише число: «днів» стоїть у підписі поля
    expect(days.parentElement).not.toHaveTextContent(/дн/);
    const stepper = within(days.parentElement as HTMLElement);
    expect(stepper.getByRole('button', { name: 'Зменшити' })).toBeDisabled();
    await user.click(stepper.getByRole('button', { name: 'Збільшити' }));
    expect(days).toHaveValue('1');

    // більше за межу не ввести: при виході з поля значення стає 365, і «+» вимикається
    await user.clear(days);
    await user.type(days, '400');
    await user.tab();
    expect(days).toHaveValue('365');
    expect(stepper.getByRole('button', { name: 'Збільшити' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(sent).toMatchObject({ changesHistoryDays: 365 }));
    unmount();

    renderWithProviders(<SettingsForm settings={{ ...settings, changesHistoryDays: 365 }} guardNavigation={false} numbering={null} ai={null} />);
    const top = screen.getByRole('spinbutton', { name: /^Історія замін для відвідувачів, днів/ });
    expect(within(top.parentElement as HTMLElement).getByRole('button', { name: 'Збільшити' })).toBeDisabled();
    await user.clear(top);
    await user.type(top, '-3');
    await user.tab();
    expect(top).toHaveValue('0');
  });

  it('найбільше пар на день у викладача (genfix §3.4): 1..8, іде на сервер; старий сервер без поля — поля немає', async () => {
    let sent: unknown;
    server.use(
      http.put(apiPath('/admin/settings'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...settings, ...(sent as object), version: 1 });
      }),
    );
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      <SettingsForm settings={{ ...settings, teacherMaxPairsPerDay: 4 }} guardNavigation={false} numbering={null} ai={null} />,
    );
    const pairs = screen.getByRole('spinbutton', { name: /^Найбільше пар на день у викладача/ });
    expect(pairs).toHaveValue('4');
    expect(pairs).toHaveAttribute('aria-valuemin', '1');
    expect(pairs).toHaveAttribute('aria-valuemax', '8');
    await user.click(within(pairs.parentElement as HTMLElement).getByRole('button', { name: 'Збільшити' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(sent).toMatchObject({ teacherMaxPairsPerDay: 5 }));
    unmount();

    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    expect(screen.queryByRole('spinbutton', { name: /^Найбільше пар на день у викладача/ })).not.toBeInTheDocument();
  });

  it('максимум пар у пʼятницю (власник, 15.11.2026): 1..8, іде на сервер; старий сервер без поля — поля немає', async () => {
    let sent: unknown;
    server.use(
      http.put(apiPath('/admin/settings'), async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...settings, ...(sent as object), version: 1 });
      }),
    );
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      <SettingsForm settings={{ ...settings, fridayMaxPairs: 3 }} guardNavigation={false} numbering={null} ai={null} />,
    );
    const pairs = screen.getByRole('spinbutton', { name: /^Максимум пар у пʼятницю/ });
    expect(pairs).toHaveValue('3');
    expect(pairs).toHaveAttribute('aria-valuemin', '1');
    expect(pairs).toHaveAttribute('aria-valuemax', '8');
    await user.click(within(pairs.parentElement as HTMLElement).getByRole('button', { name: 'Збільшити' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(sent).toMatchObject({ fridayMaxPairs: 4 }));
    unmount();

    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    expect(screen.queryByRole('spinbutton', { name: /^Максимум пар у пʼятницю/ })).not.toBeInTheDocument();
  });

  it('перевіряє поля до відправки й показує живий підпис', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const name = screen.getByLabelText(/Імʼя підписанта/);
    await user.clear(name);
    await user.type(name, 'Олена КОВАЛЬ');
    expect(screen.getByText('Олена КОВАЛЬ', { selector: 'span' })).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Посада підписанта/));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Вкажіть посаду підписанта')).toBeInTheDocument();
  });

  it('зберігає зміни і ховає панель збереження', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    await user.click(screen.getByRole('radio', { name: 'Призначити й повідомити' }));
    expect(screen.getByText('Є незбережені зміни')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByText('Є незбережені зміни')).not.toBeInTheDocument());
  });

  it('пропонує три режими, «Призначити й повідомити» першим; строк відповіді — лише для прохання', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const group = screen.getByRole('radiogroup', { name: 'Як призначати заміну' });
    const names = within(group)
      .getAllByRole('radio')
      .map((radio) => document.getElementById(radio.getAttribute('aria-labelledby') ?? '')?.textContent);
    expect(names).toEqual(['Призначити й повідомити', 'Чекати згоди викладача', 'Призначити без повідомлення']);
    const timeout = screen.getByRole('spinbutton', { name: /Скільки чекати відповіді/ });
    expect(timeout).toBeEnabled();
    await user.click(screen.getByRole('radio', { name: 'Призначити й повідомити' }));
    expect(timeout).toBeDisabled();
    expect(screen.getByText('Лише для режиму «Чекати згоди викладача».')).toBeInTheDocument();
  });

  it('одиниці степперів стоять у підписі поля, а не поруч із числом', () => {
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const timeout = screen.getByRole('spinbutton', { name: /^Скільки чекати відповіді, хв/ });
    expect(timeout).toHaveValue(String(settings.confirmTimeoutMinutes));
    expect(timeout.parentElement).not.toHaveTextContent(/хв/);
    expect(screen.getByRole('spinbutton', { name: /^Годин за пару/ }).parentElement).not.toHaveTextContent(/год/);
  });

  it('підказка до повних імен описує поточний стан перемикача', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    const fullNames = screen.getByRole('switch', { name: 'Показувати повні імена викладачів' });
    expect(fullNames).not.toBeChecked();
    // стан («вимкнено») читач екрана чує від самого перемикача; підказка — що цей стан означає
    expect(fullNames).toHaveAccessibleDescription(/^На сайті лише прізвище та ініціали \(«Кренцін М\. Д\.»\)/);
    await user.click(fullNames);
    expect(fullNames).toBeChecked();
    // підказка міняється разом зі станом: де саме видно повне імʼя, і що сітка розкладу його не бере
    const on = fullNames.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') ?? '';
    expect(on).toMatch(/^Повне імʼя з довідника/);
    expect(on).toContain('видно в пошуку, на сторінці викладача й у деталях пари');
    expect(on).toContain('У сітці розкладу лишаються ініціали');
  });

  it('помилки сервера стають помилками полів', async () => {
    server.use(
      http.put(apiPath('/admin/settings'), () =>
        problem({ status: 400, detail: 'Перевірте налаштування.', errors: [{ field: 'collegeName', message: 'Така назва вже є' }] }),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<SettingsForm settings={settings} guardNavigation={false} numbering={null} ai={null} />);
    await user.type(screen.getByLabelText(/Назва коледжу/), ' (ВТФК)');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(await screen.findByText('Така назва вже є')).toBeInTheDocument();
  });
});

describe('екран «Заміни»', () => {
  // сторінка робить десяток запитів до мок-API: під навантаженням (кілька прогонів поруч) даємо запас часу
  const WAIT = { timeout: 8_000 };

  it('показує відсутніх і пари; «1» лише обирає варіант, Enter виконує; J/K перемикають пару', { timeout: 30_000 }, async () => {
    const user = userEvent.setup();
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });

    // демо-ранок: три відсутні, пара 3Ф (Крисак) — перша без рішення, її варіанти вже відкриті
    expect(await screen.findByRole('heading', { level: 3, name: 'Крисак Л. В.' }, WAIT)).toBeInTheDocument();
    // мок працює в режимі CONFIRM: вибір викладача лише просить його згоди
    const list = await screen.findByRole('list', { name: 'Варіанти' }, WAIT);
    expect(screen.getByRole('button', { name: /3Ф/, current: true })).toBeInTheDocument();

    // «1» лише обирає перший варіант і ставить на нього фокус — запиту ще немає
    await user.keyboard('1');
    const chosen = await within(list).findByRole('button', { pressed: true }, WAIT);
    await waitFor(() => expect(chosen).toHaveFocus(), WAIT);
    expect(within(screen.getByRole('button', { name: /3Ф/ })).queryByText('Чекає відповіді')).not.toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Надіслати прохання' })).toBeInTheDocument();

    await user.keyboard('{Enter}');
    await waitFor(() => {
      const row = screen.getByRole('button', { name: /3Ф/ });
      expect(within(row).getByText('Чекає відповіді')).toBeInTheDocument();
    }, WAIT);

    await user.keyboard('j');
    await waitFor(() => expect(screen.getByRole('button', { name: /4КІ1/, current: true })).toBeInTheDocument(), WAIT);
    // J/K переводять і фокус на обрану пару (через ref рядка, а не пошук за id)
    await waitFor(() => expect(screen.getByRole('button', { name: /4КІ1/, current: true })).toHaveFocus(), WAIT);
  });

  it('варіант із самими попередженнями (замала аудиторія): питаємо й зберігаємо все одно з acceptWarnings', { timeout: 30_000 }, async () => {
    const tooSmall: Conflict = {
      kind: 'CAPACITY',
      severity: 'SOFT',
      message: 'Аудиторія 304 розрахована на 10 місць, а в групі 3Ф — 25 студентів',
      lessonIds: [],
      date: '2026-11-09',
      pair: 1,
    };
    const posted: CreateChangeRequest[] = [];
    server.use(
      http.post(apiPath('/admin/changes'), async ({ request }) => {
        posted.push((await request.clone().json()) as CreateChangeRequest);
        return posted.length === 1 ? conflict('Зміну не збережено: є попередження.', [tooSmall]) : undefined;
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <ChangesPage />
        <ConfirmDialogHost />
      </>,
      { route: '/admin/changes?date=2026-11-09' },
    );

    const list = await screen.findByRole('list', { name: 'Варіанти' }, WAIT);
    await user.keyboard('1');
    const chosen = await within(list).findByRole('button', { pressed: true }, WAIT);
    await waitFor(() => expect(chosen).toHaveFocus(), WAIT);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(posted).toHaveLength(1), WAIT);

    const ask = await screen.findByRole('alertdialog', { name: 'Зберегти все одно?' }, WAIT);
    expect(ask).toHaveTextContent(tooSmall.message);
    await user.click(within(ask).getByRole('button', { name: 'Зберегти все одно' }));

    await waitFor(() => expect(within(screen.getByRole('button', { name: /3Ф/ })).getByText('Чекає відповіді')).toBeInTheDocument(), WAIT);
    expect(posted).toHaveLength(2);
    expect(posted[0]).not.toHaveProperty('acceptWarnings');
    expect(posted[1]).toEqual({ ...posted[0], acceptWarnings: true });
  });

  it('телефон: відсутні → пари → варіанти в шторці, і з кожного рівня є дорога назад', { timeout: 30_000 }, async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    try {
      const user = userEvent.setup();
      renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
      // перший рівень — лише відсутні, без пар і варіантів
      const krysak = await screen.findByRole('button', { name: /Крисак Л\.\sВ\./ }, WAIT);
      expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
      expect(screen.queryByRole('list', { name: 'Варіанти' })).not.toBeInTheDocument();

      await user.click(krysak);
      expect(await screen.findByRole('heading', { level: 3, name: 'Крисак Л. В.' }, WAIT)).toBeInTheDocument();
      // назад на рівень відсутніх і знову до пар
      await user.click(screen.getByRole('button', { name: 'Усі відсутні' }));
      await waitFor(() => expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument(), WAIT);
      await user.click(screen.getByRole('button', { name: /Крисак Л\.\sВ\./ }));

      // пара відкриває варіанти в шторці (там є «Закрити» і Esc)
      await user.click(await screen.findByRole('button', { name: /3Ф/ }, WAIT));
      expect(await screen.findByRole('list', { name: 'Варіанти' }, WAIT)).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });

  it('порожня чернетка — речення, а не порожній аркуш A4', { timeout: 20_000 }, async () => {
    // 1 грудня: ні змін, ні приміток періодів (16–27.11 розпорядження несуть примітку НС 4КІ1)
    renderWithProviders(<OrdersPage />, { route: '/admin/orders?date=2026-12-01' });
    expect(await screen.findByText(/^На вівторок, 1\sгрудня підтверджених змін ще немає\.$/, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Опублікувати/ })).not.toBeInTheDocument();
  });

  it('чернетка називає й пари без рішення, а не лише очікування й відмови', { timeout: 20_000 }, async () => {
    // демо-ранок 9.11: 4 пари без заміни, з них 1 після відмови, і 2 заміни чекають відповіді
    renderWithProviders(<OrdersPage />, { route: '/admin/orders?date=2026-11-09' });
    expect(await screen.findByText('Ще не вирішено · 6', undefined, WAIT)).toBeVisible();
    for (const item of ['Без викладача — 3', 'Очікують підтвердження — 2', 'Після відмови — 1']) {
      expect(screen.getByText(item)).toBeVisible();
    }
    expect(screen.getByRole('link', { name: 'До замін' })).toHaveAttribute('href', '/admin/changes?date=2026-11-09');
  });

  it('дата з опублікованим документом: «Чернетки» поруч немає, коли сервер віддав сам документ чи лише автопримітки', { timeout: 20_000 }, async () => {
    const summary = { id: ORDER.id, number: 35, date: ORDER.date, kind: 'ORDER', status: 'PUBLISHED', itemCount: 5, publishedAt: ORDER.publishedAt, imported: false };
    server.use(
      // як core для 19.11: на дату з опублікованим документом /draft повертає його самого
      http.get(apiPath('/admin/orders/draft'), () => HttpResponse.json(ORDER)),
      http.get(apiPath('/admin/orders'), () => HttpResponse.json({ items: [summary], page: 0, size: 50, total: 1 })),
      http.get(apiPath(`/admin/orders/${ORDER.id}`), () => HttpResponse.json(ORDER)),
    );
    renderWithProviders(<OrdersPage />, { route: `/admin/orders?date=${ORDER.date}` });
    const documents = await screen.findByRole('group', { name: 'Документи на цю дату' }, WAIT);
    expect(within(documents).getByRole('button', { name: /Розпорядження №35/ })).toBeInTheDocument();
    expect(within(documents).queryByRole('button', { name: /Чернетка/ })).not.toBeInTheDocument();
  });

  it('після публікації нова підтверджена зміна відкриває виправлення того самого №36: що зміниться, кнопка без нового номера', { timeout: 20_000 }, async () => {
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: '2026-11-09' });
    await api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
    const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: '2026-11-09', status: 'PENDING_CONFIRMATION' });
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);

    renderWithProviders(<OrdersPage />, { route: '/admin/orders?date=2026-11-09' });
    const changes = await screen.findByRole('region', { name: 'Що змінює виправлення' }, WAIT);
    expect(within(changes).getByRole('heading', { name: /^Виправлення розпорядження №36 · 1\sрядок$/ })).toBeInTheDocument();
    expect(within(changes).getByRole('list', { name: 'Нові чи змінені рядки' }).children).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Опублікувати виправлення №36' })).toBeInTheDocument();
    const documents = screen.getByRole('group', { name: 'Документи на цю дату' });
    expect(within(documents).getByRole('button', { name: 'Виправлення №36' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /^Виправлення розпорядження №36/ })).toBeInTheDocument();
  });

  it('виправлене розпорядження: той самий №36, коли виправлено і попередня версія', { timeout: 20_000 }, async () => {
    const draft = await api.get<OrderDto>('/admin/orders/draft', { date: '2026-11-09' });
    await api.post<OrderDto>(`/admin/orders/${draft.id}/publish`);
    const [pending] = await api.get<ChangeDto[]>('/admin/changes', { date: '2026-11-09', status: 'PENDING_CONFIRMATION' });
    if (!pending) throw new Error('у демо-ранку немає заміни, що чекає підтвердження');
    await api.post(`/admin/changes/${pending.id}/confirm`);
    const correction = await api.get<OrderDto>('/admin/orders/draft', { date: '2026-11-09' });
    await api.post<OrderDto>(`/admin/orders/${correction.id}/publish`);

    renderWithProviders(<OrdersPage />, { route: '/admin/orders?date=2026-11-09' });
    const section = (title: RegExp) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
    await screen.findByRole('heading', { name: 'Версії' }, WAIT);
    const versions = section(/^Версії$/);
    expect(within(versions).getByText(/^Чинна — версія 2: виправлено .+ \(admin\)\.$/)).toBeInTheDocument();
    expect(await within(versions).findByText(/^Версія 1 від .+ \(admin\)$/, undefined, WAIT)).toBeInTheDocument();
    // історія версій — не про розсилку
    expect(within(section(/^Розсилка/)).queryByText(/Версія|версія/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Опублікувати/ })).not.toBeInTheDocument();
    const documents = screen.queryByRole('group', { name: 'Документи на цю дату' });
    if (documents) expect(within(documents).getAllByRole('button')).toHaveLength(1);
  });

  it('без мережі — пояснення замість вічних силуетів', { timeout: 20_000 }, async () => {
    onlineManager.setOnline(false);
    try {
      renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
      expect(await screen.findByText('Немає звʼязку з сервером', undefined, WAIT)).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('панель без мережі на новій даті — «немає звʼязку», а не дані попередньої дати', { timeout: 20_000 }, async () => {
    function GoToNextDay() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => void navigate('/admin?date=2026-11-10')}>
          наступний день
        </button>
      );
    }
    renderWithProviders(
      <>
        <GoToNextDay />
        <DashboardPage />
      </>,
      { route: '/admin?date=2026-11-09' },
    );
    await waitFor(() => expect(screen.queryByText('Завантажуємо, що потребує рішення…')).not.toBeInTheDocument(), WAIT);
    expect(await screen.findByRole('list', { name: 'Останні дії' }, WAIT)).toBeInTheDocument();

    onlineManager.setOnline(false);
    try {
      await userEvent.click(screen.getByRole('button', { name: 'наступний день' }));
      expect((await screen.findAllByText('Немає звʼязку з сервером', undefined, WAIT)).length).toBeGreaterThan(0);
      // події попередньої дати не показуємо
      expect(screen.queryByRole('list', { name: 'Останні дії' })).not.toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('«Сьогодні» після останньої пари: один рядок про завтра замість доріжки, без блоку «Сервіси» і зайвого «⋯»', { timeout: 20_000 }, async () => {
    // 22:00 за Києвом: усі пари дня скінчилися
    vi.setSystemTime(new Date('2026-11-09T20:00:00Z'));
    renderWithProviders(<DashboardPage />, { route: '/admin' });
    // заголовок — назва дня, як пункт меню й посилання назад «‹ Сьогодні»
    expect(screen.getByRole('heading', { level: 1, name: 'Сьогодні' })).toBeInTheDocument();
    const day = await screen.findByRole('region', { name: 'Стан навчального дня' }, WAIT);
    expect(day).toHaveTextContent(/^Пари закінчилися о \d{2}:\d{2}\./);
    await waitFor(() => expect(day).toHaveTextContent(/(Завтра \d+ пар\S* без заміни|На завтра)/), WAIT);
    expect(screen.queryByRole('heading', { name: 'Сервіси' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ще дії' })).not.toBeInTheDocument();

    await userEvent.click(within(day).getByRole('button', { name: 'Перейти на завтра' }));
    // на завтра живого стану немає — рядок зникає, а заголовок називає день, на який дивимося
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Стан навчального дня' })).not.toBeInTheDocument(), WAIT);
    expect(screen.getByRole('heading', { level: 1, name: 'Завтра' })).toBeInTheDocument();
  });

  it('«Сьогодні» посеред дня: під доріжкою — пари без заміни на завтра й перехід на завтра', { timeout: 20_000 }, async () => {
    // 12:00 за Києвом, пари ще йдуть; на завтра (10.11) дві пари без заміни й чернетка розпорядження
    vi.setSystemTime(new Date('2026-11-09T10:00:00Z'));
    server.use(
      http.get(apiPath('/admin/dashboard'), ({ request }) => {
        const date = new URL(request.url).searchParams.get('date');
        if (date !== '2026-11-10') return undefined;
        return HttpResponse.json({
          date, parity: 'NUMERATOR', absences: 1, uncoveredLessons: 2, undecidedLessons: 2, pending: 0, confirmed: 3, declined: 0,
          orderDraft: { id: 'd-10', itemCount: 3 }, generation: null, aiSpendToday: null, alerts: [],
        });
      }),
    );
    renderWithProviders(<DashboardPage />, { route: '/admin?date=2026-11-09' });
    const next = await screen.findByRole('region', { name: 'Наступний навчальний день' }, WAIT);
    expect(next).toHaveTextContent('Завтра 2 пари без заміни, розпорядження ще не опубліковане.');
    // живий стан дня лишається: рядок «Пари закінчилися» — лише після останньої пари
    expect(screen.queryByText(/^Пари закінчилися/)).not.toBeInTheDocument();

    await userEvent.click(within(next).getByRole('button', { name: 'Перейти на завтра' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Завтра' }, WAIT)).toBeInTheDocument();
  });

  it('розпорядження без мережі — пояснення замість вічного силуету аркуша', { timeout: 20_000 }, async () => {
    onlineManager.setOnline(false);
    try {
      renderWithProviders(<OrdersPage />, { route: '/admin/orders?date=2026-11-10' });
      // аркуш дня; архів під ним каже про звʼязок сам, у своїй таблиці
      expect(await screen.findByText(/^Дані на цю дату ще не завантажені/, undefined, WAIT)).toBeInTheDocument();
      expect(screen.queryByText('Складаємо розпорядження…')).not.toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it(
    'перше завантаження — силует усієї панелі, доки не прийшли пари: без напівзаповненого списку й хибного «пар немає»',
    { timeout: 30_000 },
    async () => {
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      // зачеплені пари приходять пізніше за відсутніх; без відповіді обробник передає запит далі, до мок-API
      server.use(
        http.get(apiPath('/admin/absences/:id/affected'), async () => {
          await gate;
        }),
      );
      const width = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: 375,
      });
      try {
        renderWithProviders(<ChangesPage />, {
          route: '/admin/changes?date=2026-11-09',
        });
        expect(await screen.findByText('Завантажуємо відсутніх і їхні пари…', undefined, WAIT)).toBeInTheDocument();
        // відсутні вже прийшли, але панель їх ще не показує: інакше рядки без смужок «вирішено» стрибали б
        expect(screen.queryByRole('button', { name: /Крисак Л\.\sВ\./ })).not.toBeInTheDocument();
        expect(screen.queryByText('пар у цей період немає')).not.toBeInTheDocument();
        expect(screen.queryByRole('progressbar', { name: 'Вирішено пар' })).not.toBeInTheDocument();

        release();
        expect(await screen.findByRole('progressbar', { name: 'Вирішено пар' }, WAIT)).toBeInTheDocument();
        expect(screen.queryByText('Завантажуємо відсутніх і їхні пари…')).not.toBeInTheDocument();
        expect(within(screen.getByRole('button', { name: /Крисак Л\.\sВ\./ })).getByText(/вирішено|усе вирішено/)).toBeInTheDocument();
      } finally {
        release();
        Object.defineProperty(window, 'innerWidth', {
          configurable: true,
          value: width,
        });
      }
    },
  );

  it('помилка сервера — повідомлення з повтором, а не порожня сторінка', { timeout: 20_000 }, async () => {
    server.use(http.get(apiPath('/admin/absences'), () => problem({ status: 503 })));
    renderWithProviders(<ChangesPage />, { route: '/admin/changes?date=2026-11-09' });
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' }, WAIT)).toBeInTheDocument();
  });
});
