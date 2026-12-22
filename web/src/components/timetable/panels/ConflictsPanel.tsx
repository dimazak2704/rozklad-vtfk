import { ChevronDown, CircleCheck } from 'lucide-react';
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TimetableConflict, TimetableConflictKind } from '@/api/timetable';
import type { TemplateLessonDto } from '@/api/types';
import { Button, ErrorState, SegmentedControl, Select, Skeleton, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { ConflictSummaries } from '../conflict-context';
import { CONFLICT_KIND_LABEL, PARITY_SHORT } from '../model/labels';
import { lessonShort } from '../model/text';
import { washWhenSettled } from '../targetWash';
import { CONFLICT_PAGE, filterByKind, INITIAL_CONFLICT_LIST, keyConflicts, slotTargets, type ConflictListRestore, type ConflictListState } from './conflictList';

export type ConflictSeverityTab = 'HARD' | 'SOFT';

const ALL_KINDS = 'all';
type KindFilter = TimetableConflictKind | typeof ALL_KINDS;

interface ConflictsPanelProps {
  hard: readonly TimetableConflict[] | undefined;
  soft: readonly TimetableConflict[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  tab: ConflictSeverityTab;
  onTabChange: (tab: ConflictSeverityTab) => void;
  onFocusConflict: (conflict: TimetableConflict, lesson?: TemplateLessonDto) => void;
  /** Списки звужено до рядків, які видно в сітці (пошук чи фільтр). */
  scoped?: boolean;
  inDrawer?: boolean;
  /** Панель під вибраною парою: змонтована (стан і прокрутка живі), але не показана. */
  hidden?: boolean;
  className?: string;
  /** Стан списку від редактора: переживає закриття шторки й перехід до сітки. Без нього — власний. */
  state?: ConflictListState;
  onStateChange?: (state: ConflictListState) => void;
  /** Повернення до списку: прокрутка й фокус на рядку чи парі, з якої переходили. */
  restore?: ConflictListRestore | null;
  onRestored?: (nonce: number) => void;
  onScrollTopChange?: (scrollTop: number) => void;
}
const WARNING_FORMS = ['попередження', 'попередження', 'попереджень'] as const;

interface ConflictRowProps {
  conflict: TimetableConflict;
  rowKey: string;
  expanded: boolean;
  onToggle: () => void;
  onFocus: ConflictsPanelProps['onFocusConflict'];
}

/** The main target jumps to the slot. The chevron reveals the full reason without moving the board. */
function ConflictRow({ conflict, rowKey, expanded, onToggle, onFocus }: ConflictRowProps) {
  const info = useContext(ConflictSummaries).get(conflict);
  const id = useId();
  const title = info?.title ?? CONFLICT_KIND_LABEL[conflict.kind];
  const detail = info?.detail ?? conflict.message;
  const canFocus = Boolean(info?.lessons.length);
  const targets = slotTargets(conflict, info?.lessons ?? []);
  return (
    <li data-conflict-key={rowKey} className={cn('rounded-cell', expanded && 'bg-sunken')}>
      <div className="flex items-center">
        <button
          type="button"
          data-conflict-main=""
          aria-expanded={canFocus ? undefined : expanded}
          aria-controls={!canFocus && expanded ? id : undefined}
          onClick={() => canFocus ? onFocus(conflict) : onToggle()}
          className="relative flex min-w-0 flex-1 items-start gap-2.5 rounded-control px-2.5 py-2.5 text-start transition-colors hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
        >
          <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', conflict.severity === 'HARD' ? 'bg-[var(--fill-cancel)]' : 'bg-[var(--fill-change)]')} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-ui font-semibold text-primary">{title}</span>
              <span className="whitespace-nowrap text-caption text-secondary figures">{info?.when}</span>
            </span>
            <span className="line-clamp-2 text-caption text-secondary">{detail}</span>
            {canFocus ? <span className="sr-only">Показати в сітці</span> : null}
          </span>
        </button>
        <Tooltip content={expanded ? 'Згорнути' : 'Докладніше'}>
          <button
            type="button"
            aria-label={`Подробиці — ${title} ${info?.when ?? ''}`}
            aria-expanded={expanded}
            aria-controls={expanded ? id : undefined}
            onClick={onToggle}
            className="flex size-9 shrink-0 items-center justify-center rounded-control text-secondary hover-fine:bg-hover hover-fine:text-primary active:bg-active focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-11"
          >
            <ChevronDown aria-hidden="true" className={cn('size-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
          </button>
        </Tooltip>
      </div>
      {expanded ? (
        <div id={id} className="flex flex-col gap-2 px-3 pb-3 text-caption">
          <p className="wrap-anywhere text-primary">{conflict.message}</p>
          {targets.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              {targets.map((lesson) => (
                <Button
                  key={lesson.id}
                  size="sm"
                  data-target-lesson={lesson.id}
                  onClick={() => onFocus(conflict, lesson)}
                  className="h-auto min-h-8 whitespace-normal px-2 text-caption"
                >
                  {lessonShort(lesson)}{lesson.parity !== 'BOTH' ? ` · ${PARITY_SHORT[lesson.parity]}` : ''}
                  <span className="sr-only">Показати в сітці</span>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Елемент, до якого повертаємось: кнопка пари в розгорнутому рядку або головна кнопка рядка. */
function findTarget(scroller: HTMLElement, key: string, lessonId: string | null): { row: HTMLElement; target: HTMLElement } | null {
  // ключі містять «|» і коми — шукаємо порівнянням, а не селектором з екрануванням
  const row = [...scroller.querySelectorAll<HTMLElement>('li[data-conflict-key]')].find((li) => li.dataset.conflictKey === key);
  if (!row) return null;
  const lesson = lessonId
    ? [...row.querySelectorAll<HTMLElement>('[data-target-lesson]')].find((button) => button.dataset.targetLesson === lessonId)
    : undefined;
  const target = lesson ?? row.querySelector<HTMLElement>('[data-conflict-main]');
  return target ? { row, target } : null;
}

/** Підкручує лише список (не сторінку й не шторку), щоб рядок і ціль були видні повністю. */
function revealIn(scroller: HTMLElement, element: HTMLElement) {
  const box = scroller.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom + 8;
  if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top + 8;
}

/**
 * Конфлікти версії: жорсткі (блокують публікацію) і попередження. Вибір виду, клік — до клітинки
 * в сітці. Довгий список показуємо порціями, щоб панель лишалась швидкою.
 */
export function ConflictsPanel({
  hard,
  soft,
  loading,
  error,
  onRetry,
  tab,
  onTabChange,
  onFocusConflict,
  scoped = false,
  inDrawer = false,
  hidden = false,
  className,
  state: controlled,
  onStateChange,
  restore = null,
  onRestored,
  onScrollTopChange,
}: ConflictsPanelProps) {
  const [own, setOwn] = useState<ConflictListState>(INITIAL_CONFLICT_LIST);
  const state = controlled ?? own;
  const setState = (next: ConflictListState) => (onStateChange ? onStateChange(next) : setOwn(next));
  const { kind, limit, expanded } = state;
  const list = useMemo(() => (tab === 'HARD' ? hard : soft) ?? [], [tab, hard, soft]);
  const { kinds, activeKind, filtered } = useMemo(() => filterByKind(list, kind), [list, kind]);
  const keys = useMemo(() => keyConflicts(filtered), [filtered]);
  const sectionRef = useRef<HTMLElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const switchTab = (next: ConflictSeverityTab) => {
    onTabChange(next);
    setState(INITIAL_CONFLICT_LIST);
  };

  const toggle = (key: string) =>
    setState({ ...state, expanded: expanded.includes(key) ? expanded.filter((k) => k !== key) : [...expanded, key] });

  // Повернення до списку: прокрутка як була, фокус і коротке тонування — на тому самому рядку чи парі.
  // Лише за явним запитом (nonce), а не на кожне оновлення даних чи рендер.
  const cancelWash = useRef<() => void>(undefined);
  useLayoutEffect(() => () => cancelWash.current?.(), []);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!restore || hidden || loading || !scroller) return;
    scroller.scrollTop = restore.scrollTop;
    const found = restore.key ? findTarget(scroller, restore.key, restore.lessonId) : null;
    cancelWash.current?.();
    cancelWash.current = undefined;
    if (found) {
      // рамка фокусу видна й після дотику: людина бачить, куди повернулась (не лише клавіатурою)
      found.target.focus({ preventScroll: true, focusVisible: true });
      revealIn(scroller, found.row);
      revealIn(scroller, found.target);
      cancelWash.current = washWhenSettled(found.target);
    } else if (restore.focusFallback) {
      // ціль зникла (правка розвʼязала конфлікт) — фокус на вибрану вкладку цього ж списку
      sectionRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true, focusVisible: true });
    }
    onRestored?.(restore.nonce);
  }, [restore, hidden, loading, onRestored]);

  return (
    <section
      ref={sectionRef}
      aria-labelledby="conflicts-title"
      className={cn('flex min-h-0 flex-col', !inDrawer && 'rounded-panel border border-separator bg-surface', hidden && 'hidden', className)}
    >
      <header className={cn('flex flex-col gap-3 border-b border-separator', inDrawer ? 'pb-3' : 'p-3.5')}>
        <h2 id="conflicts-title" tabIndex={-1} className={cn('text-heading font-bold text-primary', inDrawer && 'sr-only')}>
          Конфлікти
        </h2>
        <SegmentedControl<ConflictSeverityTab>
          aria-label="Вид конфліктів"
          size="sm"
          stretch
          value={tab}
          onValueChange={switchTab}
          options={[
            { value: 'HARD', label: `Помилки · ${hard?.length ?? '…'}` },
            { value: 'SOFT', label: `Попередження · ${soft?.length ?? '…'}` },
          ]}
        />
        {scoped ? <p className="text-caption text-muted">За фільтрами сітки</p> : null}
        {/* вид — один тихий вибір без лічильників: числа вже є у вкладках вище */}
        {kinds.length > 1 ? (
          <Select<KindFilter>
            aria-label="Вид конфлікту"
            size="sm"
            value={activeKind ?? ALL_KINDS}
            onValueChange={(value) => setState({ ...state, kind: value === ALL_KINDS ? null : value, limit: CONFLICT_PAGE })}
            options={[{ value: ALL_KINDS, label: 'Усі види' }, ...kinds.map(([value]) => ({ value, label: CONFLICT_KIND_LABEL[value] }))]}
          />
        ) : null}
      </header>

      <div
        ref={scrollerRef}
        onScroll={(event) => onScrollTopChange?.(event.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {loading ? (
          <div className="flex flex-col gap-3 p-3" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : error ? (
          <ErrorState size="sm" error={error} onRetry={onRetry} title="Конфлікти не завантажились" />
        ) : filtered.length === 0 ? (
          // чи можна публікувати, каже речення якості над сіткою (і лише для чернетки); тут — що саме перевірено,
          // без повтору «Жорстких конфліктів немає» і без поради публікувати вже опубліковану версію
          <div className="flex flex-col items-start gap-2 px-3 py-6">
            <p className="flex items-start gap-2 text-ui text-secondary">
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-add" />
              {tab === 'HARD'
                ? // попередження — теж порушення правил, тож «порушень немає» поруч із «Попередження · 95» — неправда
                  soft && soft.length > 0
                  ? `Накладок немає; ${countLabel(soft.length, WARNING_FORMS)}.`
                  : 'Накладок і порушень правил немає.'
                : 'Попереджень немає: без вікон, рваних днів і перевантажених днів.'}
            </p>
            {tab === 'HARD' && soft && soft.length > 0 ? (
              <Button size="sm" variant="ghost" className="ms-4" onClick={() => switchTab('SOFT')}>
                Переглянути попередження
              </Button>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col gap-1 p-1.5">
            {filtered.slice(0, limit).map((conflict, index) => {
              const key = keys[index] as string;
              return (
                <ConflictRow
                  key={key}
                  rowKey={key}
                  conflict={conflict}
                  expanded={expanded.includes(key)}
                  onToggle={() => toggle(key)}
                  onFocus={onFocusConflict}
                />
              );
            })}
          </ul>
        )}
        {!loading && filtered.length > limit ? (
          <div className="border-t border-separator p-2">
            <Button size="sm" variant="ghost" className="w-full" onClick={() => setState({ ...state, limit: limit + CONFLICT_PAGE })}>
              Показати ще {Math.min(CONFLICT_PAGE, filtered.length - limit)} з {filtered.length - limit}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
