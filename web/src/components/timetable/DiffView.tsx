import { ArrowRight, Crosshair, DoorOpen, Minus, Plus, Search } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { useVersionDiff } from '@/api/timetable';
import type { IsoDate, TemplateLessonDto, TimetableVersionDto, Uuid } from '@/api/types';
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  LoadingRegion,
  Plate,
  SegmentedControl,
  Select,
  Skeleton,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { roomLabel } from '@/lib/schedule';
import { useTeacherNameDirectory } from '@/hooks/useTeacherNames';
import { matchScore } from '@/lib/search';
import { ukCollator } from '@/lib/sort';
import { DIFF_PAGE, INITIAL_DIFF_STATE, movedKind, type DiffKind, type DiffViewState } from './model/diff';
import { slotShort } from './model/text';
import { versionState } from './model/versions';
import { ambiguousGridNames, formatTeacherName, type TeacherNameOptions } from '@/lib/teacher-name';

type DiffFilter = DiffViewState['filter'];

const KIND_ORDER: readonly DiffKind[] = ['moved', 'room', 'roomAssigned', 'added', 'removed'];

interface DiffRow {
  kind: DiffKind;
  key: string;
  groupCode: string;
  course: number;
  /** Заняття в цільовій версії (для «показати в сітці»); у прибраних — немає. */
  target: TemplateLessonDto | null;
  before: TemplateLessonDto | null;
  after: TemplateLessonDto | null;
}

interface DiffViewProps {
  versions: readonly TimetableVersionDto[];
  target: TimetableVersionDto;
  today: IsoDate;
  baseId: Uuid | null;
  onBaseChange: (baseId: Uuid) => void;
  onShowInGrid: (lesson: TemplateLessonDto) => void;
  /**
   * Стан фільтра й пошуку, коли ним володіє сторінка: після «Показати в сітці» й «Назад» порівняння
   * повертається таким, яким його лишили, а не з нуля. Без нього DiffView тримає стан сам.
   */
  state?: DiffViewState;
  onStateChange?: (state: DiffViewState) => void;
  /** Повернення з сітки: рядок цієї пари прокручується у вид, фокус — на його «Показати в сітці». */
  returnTo?: { lessonId: Uuid; nonce: number } | null;
}

const PAGE = DIFF_PAGE;

const KIND_META: Record<DiffKind, { label: string; tone: string; icon: ReactNode }> = {
  moved: { label: 'Переміщено', tone: 'text-change', icon: <ArrowRight aria-hidden="true" className="size-3.5" /> },
  room: { label: 'Інша аудиторія', tone: 'text-change', icon: <DoorOpen aria-hidden="true" className="size-3.5" /> },
  roomAssigned: { label: 'Аудиторію призначено', tone: 'text-secondary', icon: <DoorOpen aria-hidden="true" className="size-3.5" /> },
  added: { label: 'Додано', tone: 'text-add', icon: <Plus aria-hidden="true" className="size-3.5" /> },
  removed: { label: 'Прибрано', tone: 'text-cancel', icon: <Minus aria-hidden="true" className="size-3.5" /> },
};

const who = (lesson: TemplateLessonDto, names: TeacherNameOptions) =>
  [
    lesson.discipline.shortName,
    lesson.subgroup > 0 ? `${lesson.subgroup} п/г` : null,
    lesson.teacher ? formatTeacherName(lesson.teacher, 'grid', names) : null,
  ]
    .filter(Boolean)
    .join(' · ');
const where = (lesson: TemplateLessonDto) => [slotShort(lesson), roomLabel(lesson.room?.name)].filter(Boolean).join(', ');
const roomOf = (lesson: TemplateLessonDto) => roomLabel(lesson.room?.name) ?? 'без аудиторії';

/**
 * Порівняння версій: що в «цільовій» версії додано, прибрано й переміщено відносно базової (зазвичай
 * опублікованої). Рядки згруповано за групами; «показати в сітці» відкриває пару в редакторі.
 */
export function DiffView({ versions, target, today, baseId, onBaseChange, onShowInGrid, state, onStateChange, returnTo = null }: DiffViewProps) {
  const others = versions.filter((v) => v.id !== target.id);
  const base = others.find((v) => v.id === baseId) ?? others.find((v) => v.status === 'PUBLISHED') ?? others[0] ?? null;
  const diff = useVersionDiff(base?.id, target.id);
  const [ownState, setOwnState] = useState<DiffViewState>(INITIAL_DIFF_STATE);
  const current = state ?? ownState;
  const { filter, query, limit } = current;
  const patch = (next: Partial<DiffViewState>) => {
    const merged = { ...current, ...next };
    if (onStateChange) onStateChange(merged);
    else setOwnState(merged);
  };
  const setQuery = (next: string) => patch({ query: next });
  const listRef = useRef<HTMLDivElement>(null);

  const rows = useMemo<DiffRow[]>(() => {
    if (!diff.data) return [];
    const list: DiffRow[] = [
      ...diff.data.moved.map(({ from, to }) => ({
        kind: movedKind(from, to),
        key: `m-${to.id}`,
        groupCode: to.group.code,
        course: to.group.course,
        target: to,
        before: from,
        after: to,
      })),
      ...diff.data.added.map((lesson) => ({
        kind: 'added' as const,
        key: `a-${lesson.id}`,
        groupCode: lesson.group.code,
        course: lesson.group.course,
        target: lesson,
        before: null,
        after: lesson,
      })),
      ...diff.data.removed.map((lesson) => ({
        kind: 'removed' as const,
        key: `r-${lesson.id}`,
        groupCode: lesson.group.code,
        course: lesson.group.course,
        target: null,
        before: lesson,
        after: null,
      })),
    ];
    return list.sort((a, b) => a.course - b.course || ukCollator.compare(a.groupCode, b.groupCode));
  }, [diff.data]);

  // ті самі підписи, що в сітці: ініціали з каталогу, однофамільців розрізняє імʼя
  const directory = useTeacherNameDirectory('admin');
  const names = useMemo<TeacherNameOptions>(
    () => ({ names: directory, ambiguous: ambiguousGridNames(rows.flatMap((row) => [row.before?.teacher, row.after?.teacher]), directory) }),
    [rows, directory],
  );

  const visible = rows.filter((row) => {
    if (filter !== 'all' && row.kind !== filter) return false;
    if (!query.trim()) return true;
    const lesson = (row.after ?? row.before) as TemplateLessonDto;
    return matchScore(query, row.groupCode, lesson.discipline.shortName, lesson.discipline.name, lesson.teacher?.shortName, lesson.teacher && formatTeacherName(lesson.teacher, 'grid', names)) >= 40;
  });
  const counts = useMemo(() => {
    const result: Record<DiffKind, number> = { moved: 0, room: 0, roomAssigned: 0, added: 0, removed: 0 };
    for (const row of rows) result[row.kind] += 1;
    return result;
  }, [rows]);
  const groups = groupRows(visible.slice(0, limit));

  // повернення з сітки: та сама пара — у виді й під фокусом. Пошук, вид і «Показати ще» збереглися (стан
  // у сторінки), тож рядок, з якого пішли, знову серед показаних; якщо його вже немає — фокус не чіпаємо
  const handledReturn = useRef<number | null>(null);
  const showReturnRow = useEffectEvent(() => {
    if (!returnTo || handledReturn.current === returnTo.nonce) return;
    const button = listRef.current?.querySelector<HTMLElement>(`[data-diff-lesson="${returnTo.lessonId}"] button`);
    if (!button) return;
    handledReturn.current = returnTo.nonce;
    button.focus({ preventScroll: true });
    button.closest('[data-diff-row]')?.scrollIntoView({ block: 'center' });
  });
  useEffect(() => showReturnRow(), [returnTo, diff.data]);

  if (!base) {
    return (
      <EmptyState
        title="Немає з чим порівнювати."
        description="У семестрі лише одна версія. Створіть копію, змініть її — і тут зʼявиться різниця."
      />
    );
  }

  return (
    <section aria-labelledby="diff-title" className="flex flex-col gap-4">
      {/* скільки чого змінилось — у самому перемикачі нижче; окремі плитки з тими самими числами не потрібні */}
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="diff-title" className="text-heading font-bold text-primary">
            Що змінилось у «{target.name}»
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-caption text-secondary">
            <span>відносно</span>
            <Select
              aria-label="Базова версія для порівняння"
              className="w-full sm:w-72"
              value={base.id}
              onValueChange={onBaseChange}
              options={others.map((v) => ({ value: v.id, label: v.name, description: versionState(v, versions, today) }))}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<DiffFilter>
          aria-label="Які зміни показати"
          value={filter}
          onValueChange={(next) => patch({ filter: next, limit: PAGE })}
          // нульові види змін не показуємо: «Додано 0» — шум, а не вибір
          options={[
            { value: 'all' as const, label: `Усі ${rows.length}` },
            ...KIND_ORDER.filter((kind) => counts[kind] > 0 || filter === kind).map((kind) => ({
              value: kind,
              label: `${KIND_META[kind].label} ${counts[kind]}`,
            })),
          ]}
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Група, дисципліна, викладач"
          aria-label="Пошук у змінах"
          iconStart={<Search aria-hidden="true" className="size-4" />}
          wrapperClassName="w-full sm:w-80"
        />
      </div>

      {diff.isPending ? (
        <LoadingRegion label="Порівнюємо версії…" className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-panel" />
          ))}
        </LoadingRegion>
      ) : diff.error ? (
        <ErrorState error={diff.error} onRetry={() => void diff.refetch()} title="Порівняння не завантажилось" className="rounded-panel border border-default bg-surface" />
      ) : rows.length === 0 ? (
        <EmptyState
          inset
          title="Версії однакові"
          description={`У «${target.name}» ті самі пари в тих самих слотах, що й у «${base.name}». Змініть щось у сітці — і тут зʼявиться різниця.`}
          className="rounded-panel border border-default bg-surface"
        />
      ) : visible.length === 0 ? (
        <EmptyState
          inset
          size="sm"
          title="Нічого не знайдено"
          description="Спробуйте інший запит або покажіть усі зміни."
          action={
            <Button
              size="sm"
              onClick={() => patch({ query: '', filter: 'all' })}
            >
              Показати всі зміни
            </Button>
          }
          className="rounded-panel border border-default bg-surface"
        />
      ) : (
        <div ref={listRef} className="flex flex-col gap-3">
          {groups.map(([groupCode, groupRows_]) => (
            <section key={groupCode} aria-label={`Група ${groupCode}`} className="rounded-panel border border-default bg-surface">
              <header className="flex items-center gap-2 border-b border-separator px-3 py-2">
                <Plate>{groupCode}</Plate>
                <span className="text-caption text-muted">змін: {groupRows_.length}</span>
              </header>
              <ul className="divide-y divide-[var(--border-color-separator)]">
                {groupRows_.map((row) => (
                  <DiffRowItem key={row.key} row={row} names={names} onShowInGrid={onShowInGrid} />
                ))}
              </ul>
            </section>
          ))}
          {visible.length > limit ? (
            <Button variant="ghost" onClick={() => patch({ limit: limit + PAGE })}>
              Показати ще {Math.min(PAGE, visible.length - limit)} з {visible.length - limit}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function groupRows(rows: readonly DiffRow[]): Array<[string, DiffRow[]]> {
  const map = new Map<string, DiffRow[]>();
  for (const row of rows) map.set(row.groupCode, [...(map.get(row.groupCode) ?? []), row]);
  return [...map];
}

function DiffRowItem({ row, names, onShowInGrid }: { row: DiffRow; names: TeacherNameOptions; onShowInGrid: (lesson: TemplateLessonDto) => void }) {
  const meta = KIND_META[row.kind];
  const lesson = (row.after ?? row.before) as TemplateLessonDto;
  const whoText = who(lesson, names);
  return (
    // телефон: два однакові рядки — «вид · дисципліна, викладач» (обрізано), під ним «було → стало» і кнопка праворуч;
    // ширше — один рядок. Текст ніколи не рветься посеред «·»: рядки обрізаються, повний — у підказці
    <li
      data-diff-row
      data-diff-lesson={row.target?.id}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[11rem_minmax(0,1fr)_auto_auto] sm:gap-x-4"
    >
      <span data-diff-line="1" className="flex min-w-0 items-center gap-2 sm:contents">
        <span className={cn('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-caption font-semibold', meta.tone)}>
          {meta.icon}
          {meta.label}
        </span>
        <span
          title={whoText}
          className={cn(
            'min-w-0 truncate text-ui text-primary',
            row.kind === 'removed' && 'text-secondary line-through decoration-[var(--text-decoration-color-cancel)]',
          )}
        >
          {whoText}
        </span>
      </span>
      <span data-diff-line="2" className="col-start-1 row-start-2 min-w-0 truncate text-ui text-secondary figures sm:col-start-auto sm:row-start-auto sm:text-end">
        {row.kind === 'room' && row.before && row.after ? (
          <>
            {slotShort(row.after)},{' '}
            <s className="text-muted decoration-[var(--text-decoration-color-muted)]">{roomOf(row.before)}</s>
            <ArrowRight aria-label="на" className="mx-1.5 inline size-3.5 text-change" />
            <span className="font-semibold text-primary">{roomOf(row.after)}</span>
          </>
        ) : row.kind === 'roomAssigned' && row.after ? (
          <>
            {slotShort(row.after)}, <span className="font-semibold text-primary">{roomOf(row.after)}</span>
          </>
        ) : row.kind === 'moved' && row.before && row.after ? (
          <>
            <s className="text-muted decoration-[var(--text-decoration-color-muted)]">{where(row.before)}</s>
            <ArrowRight aria-label="на" className="mx-1.5 inline size-3.5 text-change" />
            <span className="font-semibold text-primary">{where(row.after)}</span>
          </>
        ) : (
          where(lesson)
        )}
      </span>
      <span className="col-start-2 row-span-2 row-start-1 flex sm:col-start-auto sm:row-span-1 sm:row-start-auto">
        {row.target ? (
          <IconButton
            label="Показати в сітці"
            size="sm"
            icon={<Crosshair aria-hidden="true" className="size-4" />}
            onClick={() => row.target && onShowInGrid(row.target)}
          />
        ) : (
          <span className="size-8" aria-hidden="true" />
        )}
      </span>
    </li>
  );
}
