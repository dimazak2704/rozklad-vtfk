/**
 * Речення якості й панель конфліктів разом: «можна публікувати» — лише для чернетки, і «Жорстких конфліктів
 * немає» звучить на екрані один раз, а не і в реченні, і в панелі.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TimetableConflict } from '@/api/timetable';
import type { MetricsDto, TemplateLessonDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { ConflictSummaries } from '../conflict-context';
import type { ConflictSummary } from '../model/conflicts';
import { conflictKey, INITIAL_CONFLICT_LIST, type ConflictListRestore, type ConflictListState } from './conflictList';
import { ConflictsPanel, type ConflictSeverityTab } from './ConflictsPanel';
import { MetricsBar } from './MetricsBar';

const METRICS: MetricsDto = { groupWindows: 3, teacherWindows: 0, brokenDays: 1, latePairs: 0, maxPairsPerDay: 4, perGroup: [] };

const WINDOW: TimetableConflict = { kind: 'WINDOW', severity: 'SOFT', message: '1ВЕ: вікно у вівторок', lessonIds: [], pair: 2 };

function Screen({ publishable, soft, onTabChange = vi.fn() }: { publishable: boolean; soft: TimetableConflict[]; onTabChange?: (tab: ConflictSeverityTab) => void }) {
  return (
    <>
      <MetricsBar
        versionId="v1"
        metrics={METRICS}
        baseline={null}
        hardConflicts={0}
        softWarnings={soft.length}
        loading={false}
        publishable={publishable}
        onShowConflicts={vi.fn()}
      />
      <ConflictsPanel
        hard={[]}
        soft={soft}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        tab="HARD"
        onTabChange={onTabChange}
        onFocusConflict={vi.fn()}
      />
    </>
  );
}

describe('показники поруч з опублікованою версією', () => {
  it('4-та пара зміни — лише довідка: зміна без кольору; вікна — з кольором', () => {
    renderWithProviders(
      <MetricsBar
        versionId="draft"
        metrics={{ ...METRICS, latePairs: 318, teacherWindows: 90 }}
        baseline={{ ...METRICS, latePairs: 291, teacherWindows: 70 }}
        hardConflicts={0}
        softWarnings={3}
        loading={false}
        publishable
        onShowConflicts={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Порівняно з опублікованою: більше на 27')).toHaveClass('text-secondary');
    expect(screen.getByLabelText('Порівняно з опублікованою: більше на 27')).not.toHaveClass('text-danger');
    expect(screen.getByLabelText('Порівняно з опублікованою: більше на 20')).toHaveClass('text-danger');
  });
});

it.each([
  [1, 1, '1 жорсткий, 1 попередження'],
  [3, 22, '3 жорсткі, 22 попередження'],
  [21, 11, '21 жорсткий, 11 попереджень'],
])('кнопка конфліктів для читача екрана: %i і %i', (hard, soft, text) => {
  renderWithProviders(
    <MetricsBar versionId="draft" metrics={METRICS} baseline={null} hardConflicts={hard} softWarnings={soft} loading={false} publishable onShowConflicts={vi.fn()} />,
  );
  expect(screen.getByRole('button', { name: `Конфлікти: ${text} — показати список` })).toBeInTheDocument();
});

describe('ConflictsPanel without hard conflicts', () => {
  it('keeps the warnings reachable when the panel is closed', async () => {
    const onShowConflicts = vi.fn();
    renderWithProviders(
      <MetricsBar versionId="draft" metrics={METRICS} baseline={null} hardConflicts={0} softWarnings={3} loading={false} publishable onShowConflicts={onShowConflicts} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /3\sпопередження/ }));
    expect(onShowConflicts).toHaveBeenCalledOnce();
  });

  it('does not suggest publishing a version that is already published', () => {
    renderWithProviders(<Screen publishable={false} soft={[WINDOW]} />);

    expect(screen.queryByText(/можна публікувати/)).toBeNull();
    expect(screen.getAllByText(/Жорстких конфліктів немає/)).toHaveLength(1);
    // попередження — теж порушення правил: панель не каже «порушень немає» поруч із «Попередження · 1»
    expect(screen.getByText(/^Накладок немає; 1\sпопередження\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/порушень правил немає/)).toBeNull();
  });

  it('without warnings either, says there are no rule violations at all', () => {
    renderWithProviders(<Screen publishable={false} soft={[]} />);

    expect(screen.getByText('Накладок і порушень правил немає.')).toBeInTheDocument();
  });

  it('says a draft can be published once, in the quality sentence', () => {
    renderWithProviders(<Screen publishable soft={[WINDOW]} />);

    expect(screen.getAllByText(/можна публікувати/)).toHaveLength(1);
    expect(screen.getAllByText(/Жорстких конфліктів немає/)).toHaveLength(1);
  });

  it('offers the warnings tab as the next step when there are warnings', async () => {
    const onTabChange = vi.fn();
    renderWithProviders(<Screen publishable={false} soft={[WINDOW]} onTabChange={onTabChange} />);

    await userEvent.click(screen.getByRole('button', { name: 'Переглянути попередження' }));

    expect(onTabChange).toHaveBeenCalledWith('SOFT');
  });

  it('has no warnings button when there are no warnings', () => {
    renderWithProviders(<Screen publishable={false} soft={[]} />);

    expect(screen.queryByRole('button', { name: 'Переглянути попередження' })).toBeNull();
  });
});

/**
 * Повернення до того самого конфлікту (FINISH §1): на телефоні шторка розмонтовує панель, коли диспетчер
 * іде до сітки, тож вид, порції й розгорнуті рядки живуть у редакторі, а фокус повертається на ту саму пару.
 */
describe('ConflictsPanel: стан списку й повернення до цілі', () => {
  const lesson = (id: string, group: string, parity: TemplateLessonDto['parity']): TemplateLessonDto => ({
    id,
    weekday: 3,
    pair: 2,
    parity,
    group: { id: `g-${group}`, code: group, course: 1 },
    subgroup: 0,
    discipline: { id: 'd-fk', shortName: 'ФК', name: 'Фізична культура', color: null },
    teacher: { id: 't-1', shortName: 'Бурбела О.С.', displayName: 'Бурбела' },
    room: { id: 'r-gym', name: 'с.з.', type: 'GYM' },
    lessonKind: 'PRACTICE',
    loadItemId: null,
    pinned: false,
    online: false,
    streamId: null,
  });
  const lessons = [lesson('l1', '1КІ1', 'DENOMINATOR'), lesson('l2', '1КІ2', 'NUMERATOR'), lesson('l3', '3ЕА2', 'BOTH')];
  const GYM: TimetableConflict = { kind: 'ROOM', severity: 'HARD', message: 'с.з. приймає до 3 груп одночасно', lessonIds: ['l1', 'l2', 'l3'], weekday: 3, pair: 2 };
  const TEACHER: TimetableConflict = { kind: 'TEACHER', severity: 'HARD', message: 'Викладач у двох місцях', lessonIds: ['l9'], weekday: 1, pair: 1 };
  const summaries = new Map<TimetableConflict, ConflictSummary>([
    [GYM, { title: 'Спортзал', detail: '4 групи, ліміт 3', when: 'Ср · 2 пара', lessons }],
    [TEACHER, { title: 'Бурбела О. С.', detail: '1КІ1 · ФК', when: 'Пн · 1 пара', lessons: [] }],
  ]);

  function Harness({ hard, open, restore, onFocusConflict = vi.fn() }: { hard: TimetableConflict[]; open: boolean; restore?: ConflictListRestore | null; onFocusConflict?: () => void }) {
    const [state, setState] = useState<ConflictListState>(INITIAL_CONFLICT_LIST);
    return (
      <ConflictSummaries value={summaries}>
        <button type="button">Сітка</button>
        {open ? (
          <ConflictsPanel
            hard={hard}
            soft={[]}
            loading={false}
            error={null}
            onRetry={vi.fn()}
            tab="HARD"
            onTabChange={vi.fn()}
            onFocusConflict={onFocusConflict}
            state={state}
            onStateChange={setState}
            restore={restore}
          />
        ) : null}
      </ConflictSummaries>
    );
  }

  const restoreTo = (nonce: number, key: string | null, lessonId: string | null, focusFallback = true): ConflictListRestore => ({ nonce, scrollTop: 0, key, lessonId, focusFallback });

  it('вид і розгорнутий рядок переживають закриття й нове відкриття шторки', async () => {
    const view = renderWithProviders(<Harness hard={[TEACHER, GYM]} open />);
    await userEvent.click(screen.getByRole('combobox', { name: 'Вид конфлікту' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Аудиторія' }));
    await userEvent.click(screen.getByRole('button', { name: 'Подробиці — Спортзал Ср · 2 пара' }));
    expect(screen.getByRole('button', { name: /ФК · 1КІ1 · знам/ })).toBeVisible();

    view.rerender(<Harness hard={[TEACHER, GYM]} open={false} />);
    view.rerender(<Harness hard={[TEACHER, GYM]} open />);

    expect(screen.getByRole('combobox', { name: 'Вид конфлікту' })).toHaveTextContent('Аудиторія');
    expect(screen.queryByText('Бурбела О. С.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Подробиці — Спортзал Ср · 2 пара' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /ФК · 1КІ1 · знам/ })).toBeVisible();
  });

  it('повернення до рядка шукає його за ключем, а не за позицією: список після правки перемішався', () => {
    const view = renderWithProviders(<Harness hard={[GYM, TEACHER]} open />);
    view.rerender(<Harness hard={[GYM, TEACHER]} open={false} />);
    view.rerender(<Harness hard={[TEACHER, GYM]} open restore={restoreTo(1, conflictKey(GYM), null)} />);
    expect(screen.getByRole('button', { name: /^Спортзал/ })).toHaveFocus();
  });

  it('до конкретної пари в розгорнутому рядку — фокус на її кнопці', async () => {
    const key = conflictKey(GYM);
    const view = renderWithProviders(<Harness hard={[TEACHER, GYM]} open />);
    await userEvent.click(screen.getByRole('button', { name: 'Подробиці — Спортзал Ср · 2 пара' }));
    view.rerender(<Harness hard={[TEACHER, GYM]} open restore={restoreTo(1, key, 'l2')} />);
    expect(screen.getByRole('button', { name: /ФК · 1КІ2 · чис/ })).toHaveFocus();
  });

  it('ціль зникла — фокус на вибрану вкладку списку, а не губиться на сторінці', () => {
    renderWithProviders(<Harness hard={[TEACHER]} open restore={restoreTo(1, null, null)} />);
    expect(screen.getByRole('radio', { name: /Помилки/ })).toHaveFocus();
  });

  it('оновлення даних без запиту на повернення фокус не забирає', () => {
    const view = renderWithProviders(<Harness hard={[TEACHER, GYM]} open />);
    const grid = screen.getByRole('button', { name: 'Сітка' });
    grid.focus();
    view.rerender(<Harness hard={[GYM, TEACHER]} open />);
    expect(grid).toHaveFocus();
  });

  it('відкриття шторки без цілі не переносить фокус на вкладку (це робить лише «До конфліктів»)', () => {
    const view = renderWithProviders(<Harness hard={[TEACHER, GYM]} open={false} />);
    const grid = screen.getByRole('button', { name: 'Сітка' });
    grid.focus();
    view.rerender(<Harness hard={[TEACHER, GYM]} open restore={restoreTo(1, null, null, false)} />);
    expect(grid).toHaveFocus();
  });
});
