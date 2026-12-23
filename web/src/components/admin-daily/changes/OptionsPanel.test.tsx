import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeOption } from '@/api/admin-daily';
import { qk } from '@/api/queryKeys';
import type { AbsenceDto, LessonOptionsDto, LessonView } from '@/api/types';
import { FIXTURE_LESSON, FIXTURE_TEACHERS, OPTIONS_RECOMMENDED } from '@/mocks/fixtures/lesson-options';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import { optionKey, type LessonEntry } from '../model';
import { OptionsPanel } from './OptionsPanel';
import { OPTIONS_FADE_MS, shouldFadeOptions } from './useOptionsFade';

vi.setConfig({ testTimeout: 20_000 });

const NOW = new Date('2026-11-09T05:40:00Z');

const absence: AbsenceDto = {
  id: 'a-krysak',
  teacher: FIXTURE_TEACHERS.krysak,
  dateFrom: '2026-11-09',
  dateTo: '2026-11-09',
  pairs: null,
  reasonCategory: 'SICK_LEAVE',
  comment: null,
  source: 'BOT',
  status: 'ACTIVE',
  createdBy: 'telegram-bot',
  createdAt: '2026-11-09T04:00:00Z',
  version: 0,
};

const lessonAt = (id: string, pair: number, code: string): LessonView => ({ ...FIXTURE_LESSON, id, pair, group: { ...FIXTURE_LESSON.group, code } });
const entryOf = (lesson: LessonView): LessonEntry => ({
  absence,
  item: { date: '2026-11-09', lesson, decision: null, asSubstitute: false },
  state: 'uncovered',
  change: null,
});

const [replace, merge, ...rest] = OPTIONS_RECOMMENDED.options as [ChangeOption, ChangeOption, ...ChangeOption[]];

/** Обʼєднання — рекомендований перший варіант (як Крисак → 3Ф → 4 пара на демо-ранку). */
const MERGE_FIRST: LessonOptionsDto = {
  ...OPTIONS_RECOMMENDED,
  declined: [],
  options: [{ ...merge, recommended: true, warnings: ['Можаровська веде дві підгрупи разом'] }, { ...replace, recommended: false }, ...rest],
};

/** Стан вибору й причини, як у ChangesPage: панель лише повідомляє, що обрано. */
function Harness({ entry, onAct }: { entry: LessonEntry; onAct: (option: ChangeOption, lessonId: string) => void }) {
  const [selection, setSelection] = useState<{ lessonId: string; key: string } | null>(null);
  const lessonId = entry.item.lesson.id;
  return (
    <OptionsPanel
      entry={entry}
      approvalMode="CONFIRM"
      reasonCode="ABSENT"
      reasonText=""
      onReasonCodeChange={() => undefined}
      onReasonTextChange={() => undefined}
      selectedKey={selection?.lessonId === lessonId ? selection.key : null}
      onSelect={(option) => setSelection({ lessonId, key: optionKey(option) })}
      expanded={false}
      onExpandedChange={() => undefined}
      saving={null}
      planSaving={false}
      onAct={(option) => onAct(option, lessonId)}
      onAssignManual={() => Promise.resolve(true)}
      planCount={1}
      onApplyPlan={() => Promise.resolve(true)}
      decisionBusy={null}
      onResend={() => undefined}
      onConfirm={() => undefined}
      onCancelDecision={() => undefined}
      onRevise={() => undefined}
    />
  );
}

const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetMockStores();
  animate.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, writable: true, value: animate });
});
afterEach(() => {
  vi.useRealTimers();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

describe('варіант: дія окремо від пояснення', () => {
  it('обʼєднання: «Обʼєднати підгрупи», нижче хто й де; причина сервера — лише під «Чому цей варіант»', async () => {
    server.use(http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(MERGE_FIRST)));
    const user = userEvent.setup();
    const onAct = vi.fn();
    renderWithProviders(<Harness entry={entryOf(FIXTURE_LESSON)} onAct={onAct} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    const best = within(list).getByRole('button', { pressed: true });
    expect(best).toHaveAccessibleName(/^Найкращий варіант Обʼєднати підгрупи Можаровська\s*· ауд\. 12$/);
    // прізвище читається один раз: не в назві й не реченням сервера в рядку
    const row = best.parentElement as HTMLElement;
    expect(best.textContent.match(/Можаровська/g)).toHaveLength(1);
    // застереження, розклад дня, причина в розпорядженні й дія — на місці
    expect(within(row).getByText('Увага:')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Розклад дня' })).toBeInTheDocument();
    expect(within(row).getByText(/Причина:/)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Надіслати прохання' })).toBeEnabled();

    // «Чому цей варіант» — наступна зупинка Tab після рядка (Enter на ній відкриває браузер — це e2e)
    const why = within(row).getByText('Чому цей варіант');
    const reason = within(row).getByText('Можаровська уже веде Ін.мова для 2 підгрупи — візьме обидві');
    expect(reason).not.toBeVisible();
    best.focus();
    await user.tab();
    expect(why).toHaveFocus();
    await user.click(why);
    expect(reason).toBeVisible();
    // Enter на обраному рядку — та сама дія, розгортка її не перехоплює
    best.focus();
    await user.keyboard('{Enter}');
    expect(onAct).toHaveBeenCalledWith(expect.objectContaining({ kind: 'MERGE_SUBGROUPS' }), FIXTURE_LESSON.id);
  });

  it('без аудиторії — лише викладач; інша дисципліна — аудиторія й дві причини, третя під «Чому цей варіант»', async () => {
    const noRoom: LessonOptionsDto = { ...MERGE_FIRST, options: MERGE_FIRST.options.map((o) => ({ ...o, suggestedRoom: null })) };
    server.use(http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(noRoom)));
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<Harness entry={entryOf(FIXTURE_LESSON)} onAct={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    expect(within(list).getByRole('button', { pressed: true })).toHaveAccessibleName('Найкращий варіант Обʼєднати підгрупи Можаровська');
    unmount();

    server.use(http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(OPTIONS_RECOMMENDED)));
    renderWithProviders(<Harness entry={entryOf(FIXTURE_LESSON)} onAct={vi.fn()} />);
    const again = await screen.findByRole('list', { name: 'Варіанти' });
    const best = within(again).getByRole('button', { pressed: true });
    expect(best).toHaveAccessibleName(/^Найкращий варіант НДКС — Непийвода ауд\. 6\s*· НДКС відстає від плану\s*· Закриває вікно в розкладі викладача$/);
    const row = best.parentElement as HTMLElement;
    await user.click(within(row).getByText('Чому цей варіант'));
    expect(within(row).getByText('Сьогодні має 2 і 4 пари')).toBeVisible();
    // необраний рядок обʼєднання: без «Чому цей варіант» і без повтору прізвища
    const mergeRow = within(again).getByRole('button', { name: /^Обʼєднати підгрупи/ });
    expect(mergeRow).toHaveAccessibleName(/^Обʼєднати підгрупи Можаровська\s*· ауд\. 12$/);
    expect(within(again).getAllByText('Чому цей варіант')).toHaveLength(1);
  });
});

describe('варіанти іншої пари проявляються', () => {
  it('рішення про рух: лише коли готовий вміст іншої пари, не на першому показі й не на оновленні тієї ж пари', () => {
    expect(shouldFadeOptions(undefined, { lessonId: 'a', ready: true })).toBe(false);
    expect(shouldFadeOptions('a', { lessonId: 'a', ready: true })).toBe(false);
    expect(shouldFadeOptions('a', { lessonId: 'b', ready: true })).toBe(true);
    // силует завантаження іншої пари — без руху; її варіанти, коли приїдуть, — проявляються
    expect(shouldFadeOptions('a', { lessonId: 'b', ready: false })).toBe(false);
    expect(OPTIONS_FADE_MS).toBeGreaterThanOrEqual(120);
    expect(OPTIONS_FADE_MS).toBeLessThanOrEqual(160);
  });

  it('шапка — одразу, блок варіантів — прозорістю без перемонтування; reduced motion — без руху', async () => {
    server.use(http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(OPTIONS_RECOMMENDED)));
    const first = lessonAt('l-3', 3, '1М');
    const second = lessonAt('l-4', 4, '3Ф');
    const { rerender, queryClient } = renderWithProviders(<Harness entry={entryOf(first)} onAct={vi.fn()} />);
    await screen.findByRole('list', { name: 'Варіанти' });
    const block = screen.getByRole('region', { name: 'Варіанти рішення' }).parentElement as HTMLElement;
    // перший показ — без руху
    expect(animate).not.toHaveBeenCalled();

    // варіанти другої пари вже в кеші: вміст готовий одразу, тож проявляється один раз
    queryClient.setQueryData(qk.admin.lessonOptions('l-4'), OPTIONS_RECOMMENDED);
    rerender(<Harness entry={entryOf(second)} onAct={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Варіанти для 3Ф (1 п/г), 4 пара' })).toBeInTheDocument();
    await screen.findByRole('list', { name: 'Варіанти' });
    await waitFor(() => expect(animate).toHaveBeenCalledTimes(1));
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], expect.objectContaining({ duration: OPTIONS_FADE_MS }));
    // той самий вузол: форма й колонка не перемонтовуються
    expect(animate.mock.contexts[0]).toBe(screen.getByRole('region', { name: 'Варіанти рішення' }).parentElement);
    expect(screen.getByRole('region', { name: 'Варіанти рішення' }).parentElement).toBe(block);

    // живе оновлення тієї ж пари — без руху
    await queryClient.refetchQueries();
    expect(animate).toHaveBeenCalledTimes(1);

    const reduce = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
    );
    rerender(<Harness entry={entryOf(first)} onAct={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Варіанти для 1М (1 п/г), 3 пара' });
    await screen.findByRole('list', { name: 'Варіанти' });
    expect(animate).toHaveBeenCalledTimes(1);
    reduce.mockRestore();
  });

  it('три пари поспіль і повільний сервер: поки їдуть варіанти, дій попередньої пари немає; дія — для останньої', async () => {
    // відповіді приходять у зворотному порядку: перша пара — найповільніша
    const wait: Record<string, number> = { 'l-1': 600, 'l-2': 400, 'l-3': 200 };
    server.use(
      http.get(apiPath('/admin/lessons/:id/options'), async ({ params }) => {
        const id = String(params.id);
        await delay(wait[id] ?? 0);
        return HttpResponse.json({
          ...OPTIONS_RECOMMENDED,
          declined: [],
          options: [{ ...replace, title: `НДКС — Непийвода (${id})` }],
        });
      }),
    );
    const onAct = vi.fn();
    const lessons = [lessonAt('l-1', 1, '1М'), lessonAt('l-2', 2, '2Ф'), lessonAt('l-3', 3, '3Ф')] as const;
    const { rerender } = renderWithProviders(<Harness entry={entryOf(lessons[0])} onAct={onAct} />);
    rerender(<Harness entry={entryOf(lessons[1])} onAct={onAct} />);
    rerender(<Harness entry={entryOf(lessons[2])} onAct={onAct} />);
    // шапка вже про останню пару, а замість чужих варіантів — силует завантаження, без кнопок дії
    expect(screen.getByRole('heading', { name: 'Варіанти для 3Ф (1 п/г), 3 пара' })).toBeInTheDocument();
    expect(screen.getByText('Підбираємо варіанти…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Надіслати прохання' })).not.toBeInTheDocument();

    const list = await screen.findByRole('list', { name: 'Варіанти' });
    // повільніші відповіді попередніх пар приходять пізніше й нічого не підміняють
    await new Promise((resolve) => setTimeout(resolve, 700));
    const best = within(list).getByRole('button', { pressed: true });
    expect(best).toHaveTextContent('(l-3)');
    await userEvent.click(within(list).getByRole('button', { name: 'Надіслати прохання' }));
    expect(onAct).toHaveBeenCalledOnce();
    expect(onAct).toHaveBeenCalledWith(expect.objectContaining({ title: 'НДКС — Непийвода (l-3)' }), 'l-3');
  });
});

describe('діалоги колонки рішення', () => {
  it('«Інший викладач…»: пошук, введений для попередньої пари, до іншої не переходить', async () => {
    server.use(http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json(OPTIONS_RECOMMENDED)));
    const user = userEvent.setup();
    const onAct = vi.fn();
    const { rerender } = renderWithProviders(<Harness entry={entryOf(FIXTURE_LESSON)} onAct={onAct} />);
    await user.click(await screen.findByRole('button', { name: 'Інший викладач…' }));
    await user.type(await screen.findByRole('searchbox', { name: 'Пошук викладача' }), 'Верн');
    // «Назад» чи жива подія відкриває іншу пару під діалогом
    rerender(<Harness entry={entryOf({ ...FIXTURE_LESSON, id: 'l-other' })} onAct={onAct} />);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(await screen.findByRole('button', { name: 'Інший викладач…' }));
    expect(await screen.findByRole('searchbox', { name: 'Пошук викладача' })).toHaveValue('');
  });
});

describe('варіант із викладачем, до якого прохання не дійде', () => {
  const swap = rest.find((option) => option.kind === 'SWAP') as ChangeOption;

  it('перестановка називає викладача, над кнопкою — що йому треба дзвонити, а сама вона прохання не обіцяє', async () => {
    server.use(
      http.get(apiPath('/admin/lessons/:id/options'), () => HttpResponse.json({ ...OPTIONS_RECOMMENDED, declined: [], options: [{ ...swap, recommended: true }] })),
      http.get(apiPath('/notify/email/reach'), ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.getAll('teacherId').map((teacherId) => ({ teacherId, reached: false, obstacle: 'NO_ACCOUNT' }))),
      ),
    );
    renderWithProviders(<Harness entry={entryOf(FIXTURE_LESSON)} onAct={vi.fn()} />);
    const list = await screen.findByRole('list', { name: 'Варіанти' });
    expect(within(list).getByRole('button', { pressed: true })).toHaveAccessibleName(new RegExp(`Переставити 5 пару.*${FIXTURE_TEACHERS.balun.displayName}`));
    const note = await within(list).findByText(/не має облікового запису й прохання не отримає\. Зателефонуйте й підтвердьте за викладача\./);
    expect(note.compareDocumentPosition(within(list).getByRole('button', { name: 'Запропонувати' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
