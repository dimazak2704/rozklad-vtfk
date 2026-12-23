import { ArrowLeft, ChevronRight, Cpu, Lock, Move, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import {
  usePlanningCatalog,
  useVersionConflicts,
  useVersionLessons,
  useVersionMetrics,
  type TimetableConflict,
} from '@/api/timetable';
import { useShiftWindows } from '@/api/calendar';
import type { MetricsDto, Parity, TemplateLessonDto, TimetableVersionDto, Uuid, Weekday } from '@/api/types';
import { Button, buttonClass, Drawer, DrawerContent, EmptyState, IconButton, LoadingRegion, OfflineState, PageErrorBanner, type MoreMenuItem } from '@/components/ui';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { isModalOpen, useHotkeys, useShortcutHints } from '@/hooks/useHotkeys';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { isoWeekday, todayInKyiv } from '@/lib/date';
import { useRegisterCommands } from '@/stores/commands';
import { BoardSkeleton } from './board/BoardSkeleton';
import { TimetableBoard, type BoardFocus } from './board/TimetableBoard';
import { LessonDialog } from './dialogs/LessonDialog';
import { MoveDialog } from './dialogs/MoveDialog';
import { EditorToolbar } from './EditorToolbar';
import { ConflictSummaries } from './conflict-context';
import { summarizeConflict } from './model/conflicts';
import { buildEntities, conflictsOfVisible, EMPTY_FILTERS, entityIdOf, filterEntities, filtersActive, type BoardEntity, type BoardFilters, type BoardView } from './model/grid';
import { toLessonRequest } from './model/history';
import { EMPTY_LESSON_FORM, formValuesOf, type LessonFormValues } from './model/lessonForm';
import { lessonShort } from './model/text';
import {
  filterByKind,
  INITIAL_CONFLICT_LIST,
  keyConflicts,
  planReturn,
  slotTargets,
  type ConflictListRestore,
  type ConflictListState,
  type ConflictTarget,
} from './panels/conflictList';
import { ConflictsPanel, type ConflictSeverityTab } from './panels/ConflictsPanel';
import { LessonInspector } from './panels/LessonInspector';
import { MetricsBar } from './panels/MetricsBar';
import { useLessonEditing } from './useLessonEditing';
import { useTeacherLabel } from '@/components/admin-daily/useTeacherLabel';

interface TimetableEditorProps {
  version: TimetableVersionDto;
  /** Чому версію лише переглядають; `null` — чернетка. */
  readOnlyReason: string | null;
  /** Метрики опублікованої версії для порівняння (null — дивимось саму опубліковану або її немає). */
  baseline: MetricsDto | null;
  view: BoardView;
  /** Інше подання; `filters` — разом з ним (перехід до конфлікту), без них сторінка лише очищує пошук. */
  onViewChange: (view: BoardView, filters?: BoardFilters) => void;
  filters: BoardFilters;
  onFiltersChange: (filters: BoardFilters) => void;
  /** Запит «показати пару» ззовні (з порівняння версій). */
  initialFocusLessonId: Uuid | null;
  /** Телефон: дії версії зі сторінки — в одному «⋯» поруч із пошуком (заголовок тоді без кнопок). */
  phoneMenu?: readonly MoreMenuItem[];
}

const NO_CONFLICTS: TimetableConflict[] = [];

/**
 * Скільки знизу займає панель вибраної пари (телефон і планшет): відступ від краю 0,5rem, висота
 * кнопки 2,75rem, поля 2 × 0,5rem і рамка 2 × 1px — плюс 0,5rem повітря над нею.
 */
const SELECTION_BAR_SPACE = { '--selection-bar-space': 'calc(env(safe-area-inset-bottom) + 4.75rem + 2px)' } as CSSProperties;
/** Панель вибраної пари з рядком «До конфліктів» над нею — на рядок (2.75rem) вища. */
const SELECTION_BAR_SPACE_RETURN = { '--selection-bar-space': 'calc(env(safe-area-inset-bottom) + 7.5rem + 2px)' } as CSSProperties;

/**
 * Редактор версії: тулбар, табло метрик, дошка з сітками й бічна панель (вибрана пара + конфлікти).
 * Правки — лише в чернетці; опублікована й архівна версії відкриваються для перегляду.
 */
export function TimetableEditor({
  version,
  readOnlyReason,
  baseline,
  view,
  onViewChange,
  filters,
  onFiltersChange,
  initialFocusLessonId,
  phoneMenu = [],
}: TimetableEditorProps) {
  const editable = version.status === 'DRAFT';
  const wide = useMediaQuery('(min-width: 1440px)');
  // на телефоні пʼять днів у 350 px — це «Вст.с…»; там сітка показує один день з перемикачем
  const phone = useMediaQuery('(max-width: 767px)');
  const [day, setDay] = useState<Weekday>(() => {
    const today = isoWeekday(todayInKyiv());
    return (today <= 5 ? today : 1) as Weekday;
  });
  const catalog = usePlanningCatalog();
  const windowsQuery = useShiftWindows();
  const lessonsQuery = useVersionLessons(version.id);
  const conflictsQuery = useVersionConflicts(version.id);
  const metricsQuery = useVersionMetrics(version.id);
  const editing = useLessonEditing(version.id, {
    // Ctrl+Z повернув видалену пару — фокус і вибір на ній (якщо поверх не відкрите вікно, напр. журнал)
    onRestored: (lesson) => {
      if (isModalOpen()) return;
      selectLesson(lesson);
      if (phone) setDay(lesson.weekday);
      focusLesson(lesson);
    },
    // Ctrl+Z повернув перенесену пару: фокус — за нею, якщо він загубився разом зі старою карткою.
    // Вибір не змінюємо, а людину, яка вже на іншому елементі, не відриваємо.
    onMovedBack: (lesson) => {
      const active = document.activeElement;
      if (isModalOpen() || (active && active !== document.body)) return;
      if (phone) setDay(lesson.weekday);
      focusLesson(lesson);
    },
  });
  const searchRef = useRef<HTMLInputElement>(null);

  const [selectedId, setSelectedId] = useState<Uuid | null>(initialFocusLessonId);
  // «Показати в сітці» з порівняння версій — явний перехід до пари, тож ціль коротко тонується
  const [focus, setFocus] = useState<BoardFocus | null>(() =>
    initialFocusLessonId ? { entityId: null, lessonId: initialFocusLessonId, weekday: 1, pair: 1, nonce: 1, highlight: true } : null,
  );
  const focusLesson = (lesson: TemplateLessonDto) =>
    setFocus((prev) => ({ entityId: null, lessonId: lesson.id, weekday: lesson.weekday, pair: lesson.pair, nonce: (prev?.nonce ?? 0) + 1, highlight: true }));
  const [conflictTab, setConflictTab] = useState<ConflictSeverityTab>('HARD');
  const [panelOpen, setPanelOpen] = useState(false);
  const pendingJump = useRef<BoardFocus | null>(null);
  // Список конфліктів живе тут, а не в панелі: на телефоні шторка розмонтовує вміст, коли закривається
  // для переходу до сітки. Редактор має key версії, тож нова версія починає з чистого списку.
  const [conflictList, setConflictList] = useState<ConflictListState>(INITIAL_CONFLICT_LIST);
  const conflictScroll = useRef(0);
  // з якого конфлікту (і якої саме пари) пішли до сітки — дані, а не DOM-вузол чи індекс у списку
  const returnTarget = useRef<ConflictTarget | null>(null);
  const [listRestore, setListRestore] = useState<ConflictListRestore | null>(null);
  const restoredList = (nonce: number) => setListRestore((current) => (current?.nonce === nonce ? null : current));
  const [panel, setPanel] = useState<'lesson' | 'conflicts'>(initialFocusLessonId ? 'lesson' : 'conflicts');
  // телефон: пара, до якої перейшли з конфлікту. Шторка конфліктів закрилася, тож панель вибраної пари внизу
  // одразу пропонує «До конфліктів» — інакше шлях назад до списку був лише через «Подробиці пари»
  const [conflictJumpLessonId, setConflictJumpLessonId] = useState<Uuid | null>(null);
  const [lessonDialog, setLessonDialog] = useState<{ lesson: TemplateLessonDto | null; initial: LessonFormValues } | null>(null);
  const [moving, setMoving] = useState<TemplateLessonDto | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // від 1024 px тулбар липне під шапкою; його висота (він переноситься в два рядки) — у змінну,
  // щоб пара, до якої дійшли Shift+Tab чи стрілкою вгору, прокручувалась під нього, а не за нього
  useEffect(() => {
    const root = rootRef.current;
    const toolbar = toolbarRef.current;
    if (!root || !toolbar) return;
    const measure = () => {
      const sticky = getComputedStyle(toolbar).position === 'sticky';
      root.style.setProperty('--board-toolbar-space', sticky ? `${Math.ceil(toolbar.getBoundingClientRect().height)}px` : '0px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  const lessons = useMemo(() => lessonsQuery.data ?? [], [lessonsQuery.data]);
  const windows = useMemo(() => windowsQuery.data ?? [], [windowsQuery.data]);
  const lessonsById = useMemo(() => new Map(lessons.map((l) => [l.id, l])), [lessons]);
  const selected = selectedId ? (lessonsById.get(selectedId) ?? null) : null;
  const inspecting = selected !== null && panel === 'lesson';

  // «Показати в сітці» з порівняння: на телефоні сітка показує один день — день цієї пари, а не сьогоднішній,
  // інакше вибрана пара лишається за перемикачем днів і фокус нікуди не потрапляє
  const [initialDayPending, setInitialDayPending] = useState(initialFocusLessonId !== null);
  const initialLesson = initialDayPending && initialFocusLessonId ? lessonsById.get(initialFocusLessonId) : undefined;
  if (initialLesson) {
    setInitialDayPending(false);
    setDay(initialLesson.weekday);
  }

  function selectLesson(lesson: TemplateLessonDto) {
    setSelectedId(lesson.id);
    setPanel('lesson');
  }

  const conflictsByLesson = useMemo(() => {
    const map = new Map<Uuid, TimetableConflict[]>();
    for (const conflict of [...(conflictsQuery.data?.hard ?? []), ...(conflictsQuery.data?.soft ?? [])]) {
      for (const id of conflict.lessonIds) map.set(id, [...(map.get(id) ?? []), conflict]);
    }
    return map;
  }, [conflictsQuery.data]);
  const hardLessonIds = useMemo(() => new Set((conflictsQuery.data?.hard ?? []).flatMap((c) => c.lessonIds)), [conflictsQuery.data]);

  // викладач у рядку подання «Викладачі» — «Прізвище І. Б.» з іменами каталогу, як у клітинках
  const teacherLabel = useTeacherLabel();
  const entities = useMemo(
    () => (catalog.data ? buildEntities(view, lessons, catalog.data, teacherLabel) : []),
    [catalog.data, lessons, view, teacherLabel],
  );
  const visible = useMemo(() => filterEntities(entities, filters, hardLessonIds), [entities, filters, hardLessonIds]);
  // під пошуком чи фільтром панель конфліктів показує лише рядки, які видно в сітці
  const narrowed = filtersActive(filters);
  const visibleHard = useMemo(() => conflictsOfVisible(conflictsQuery.data?.hard, visible, narrowed), [conflictsQuery.data, visible, narrowed]);
  const visibleSoft = useMemo(() => conflictsOfVisible(conflictsQuery.data?.soft, visible, narrowed), [conflictsQuery.data, visible, narrowed]);
  const departments = useMemo(
    () =>
      [...new Set((catalog.data?.groups ?? []).flatMap((g) => (g.department ? [g.department] : [])))].sort((a, b) => a.localeCompare(b, 'uk')),
    [catalog.data],
  );
  const groupShift = useMemo(() => new Map((catalog.data?.groups ?? []).map((g) => [g.id, g.shift])), [catalog.data]);
  const roomsById = useMemo(() => new Map((catalog.data?.rooms ?? []).map((r) => [r.id, r])), [catalog.data]);
  const summaries = useMemo(() => {
    const issues = [...(conflictsQuery.data?.hard ?? []), ...(conflictsQuery.data?.soft ?? [])];
    return new Map(issues.map((issue) => [issue, summarizeConflict(issue, lessonsById, roomsById)]));
  }, [conflictsQuery.data, lessonsById, roomsById]);

  /** Інша вкладка — інший список: вид, порції, розгорнуті рядки, прокрутка й ціль повернення — з нуля. */
  const changeConflictTab = (tab: ConflictSeverityTab) => {
    if (tab !== conflictTab) {
      setConflictList(INITIAL_CONFLICT_LIST);
      conflictScroll.current = 0;
      returnTarget.current = null;
    }
    setConflictTab(tab);
  };

  /**
   * Повернутись до списку тим самим: прокрутка, фокус на рядку чи парі, з якої переходили. Якщо ціль за
   * межами підвантаженого чи в згорнутому рядку — підвантажуємо й розгортаємо тут же, в обробнику.
   */
  const restoreConflictList = (focusFallback: boolean) => {
    const target = returnTarget.current;
    const { filtered } = filterByKind((conflictTab === 'HARD' ? visibleHard : visibleSoft) ?? [], conflictList.kind);
    const plan = target
      ? planReturn(filtered, keyConflicts(filtered), target, conflictList, (conflict) =>
          slotTargets(conflict, summaries.get(conflict)?.lessons ?? []).map((lesson) => lesson.id),
        )
      : null;
    if (plan?.next) setConflictList(plan.next);
    setListRestore((prev) => ({
      nonce: (prev?.nonce ?? 0) + 1,
      scrollTop: conflictScroll.current,
      key: plan?.key ?? null,
      lessonId: plan?.lessonId ?? null,
      focusFallback,
    }));
  };

  const showConflicts = (tab: ConflictSeverityTab = 'HARD') => {
    const returning = tab === conflictTab && (!wide || inspecting);
    changeConflictTab(tab);
    setPanel('conflicts');
    if (!wide) setPanelOpen(true);
    // шторка відкривається наново (або панель ховала вибрану пару) — список такий, яким його лишили
    if (returning) restoreConflictList(false);
  };

  const backToIssues = () => {
    setPanel('conflicts');
    restoreConflictList(true);
  };

  /** Телефон: з панелі вибраної пари — назад до шторки конфліктів, на той самий рядок і прокрутку. */
  const backToIssuesFromBar = () => {
    setConflictJumpLessonId(null);
    backToIssues();
    setPanelOpen(true);
  };

  // ── дії

  const openAdd = (entity?: BoardEntity, weekday?: Weekday, pair?: number, parity?: Parity) => {
    if (!editable) return;
    const initial: LessonFormValues = { ...EMPTY_LESSON_FORM };
    if (weekday) initial.weekday = weekday;
    if (pair) initial.pair = pair;
    if (parity) initial.parity = parity;
    if (entity?.view === 'group') initial.groupId = entity.id;
    if (entity?.view === 'teacher') initial.teacherId = entity.id;
    if (entity?.view === 'room') initial.roomId = entity.id;
    // «N» чи кнопка без клітинки: група вибраної пари, а без неї — єдина показана (знайдена пошуком)
    const [onlyShown, ...others] = visible;
    if (!entity) initial.groupId = selected?.group.id ?? (onlyShown?.view === 'group' && others.length === 0 ? onlyShown.id : '');
    setLessonDialog({ lesson: null, initial });
  };

  const openEdit = (lesson: TemplateLessonDto) => {
    if (editable) setLessonDialog({ lesson, initial: formValuesOf(lesson) });
  };

  // без «Ви впевнені?»: видалення з чернетки скасовується зі сповіщення або Ctrl+Z
  const removeLesson = async (lesson: TemplateLessonDto) => {
    // фокус не губиться на зниклій парі: одразу на її слот (сусідню пару чи «Додати»)
    const hadFocus = document.activeElement?.closest(`[data-lesson-id="${lesson.id}"]`) != null || selectedId === lesson.id;
    const entityId = entityIdOf(view, lesson);
    if (hadFocus && entityId) {
      setFocus({ entityId, lessonId: null, skipLessonId: lesson.id, weekday: lesson.weekday, pair: lesson.pair, nonce: Date.now() });
    }
    if (await editing.deleteLesson(lesson)) setSelectedId(null);
  };

  const togglePin = (lesson: TemplateLessonDto) =>
    void editing.updateLesson(lesson, { ...toLessonRequest(lesson), pinned: !lesson.pinned }).catch(() => undefined);

  /** Показати конфлікт у сітці: сутність поточного подання, за потреби — з фільтром на неї. */
  const focusConflict = (conflict: TimetableConflict, choice?: TemplateLessonDto) => {
    const involved = summaries.get(conflict)?.lessons ?? [];
    const inView = (lesson: TemplateLessonDto) => visible.some((entity) => entity.id === entityIdOf(view, lesson));
    const candidates = involved.filter((l) => l.pair === conflict.pair && (conflict.weekday == null || l.weekday === conflict.weekday));
    const atCell = choice ?? candidates.find(inView) ?? candidates[0];
    const anchor = atCell ?? involved.find(inView) ?? involved[0];
    if (!anchor) return;
    returnTarget.current = { conflict, lessonId: choice?.id ?? null };
    const owner = summaries.get(conflict)?.owner;
    let targetView = view;
    let entityId = entityIdOf(view, anchor);
    if (owner) {
      // вікно чи день показуємо в того, чиє воно: вікно викладача в сітці групи — це чужа пара
      targetView = owner.type === 'TEACHER' ? 'teacher' : 'group';
      entityId = owner.id;
    } else if (!entityId) {
      targetView = 'group';
      entityId = anchor.group.id;
    }
    if (targetView !== view) {
      // подання й пошук — однією зміною адреси: дві поспіль затирають одна одну
      const target = catalog.data && buildEntities(targetView, lessons, catalog.data, teacherLabel).find((entity) => entity.id === entityId);
      onViewChange(targetView, { ...EMPTY_FILTERS, query: target?.label ?? '' });
    } else if (!visible.some((entity) => entity.id === entityId)) {
      onFiltersChange({ ...EMPTY_FILTERS, query: entities.find((entity) => entity.id === entityId)?.label ?? '' });
    }
    if (phone) setDay(conflict.weekday ?? anchor.weekday);
    const nextFocus = {
      entityId,
      weekday: conflict.weekday ?? anchor.weekday,
      pair: conflict.pair,
      lessonId: atCell?.id ?? null,
      nonce: Date.now(),
      // пара вже була вибрана — її й так видно за рамкою вибору; друге виділення не нашаровуємо
      highlight: !(atCell && atCell.id === selectedId),
    };
    if (wide) {
      if (atCell) selectLesson(atCell);
      else setSelectedId(null);
      setFocus(nextFocus);
    } else {
      // A modal drawer traps focus and locks scrolling until its closing transition finishes.
      pendingJump.current = nextFocus;
      setConflictJumpLessonId(atCell?.id ?? null);
      setPanelOpen(false);
    }
  };

  useHotkeys([
    // Ctrl+Z / Ctrl+Shift+Z — спільні для панелі (JournalHost): журнал знає, що це правки саме цієї версії
    { keys: 'n', handler: () => openAdd(), description: 'Додати пару', group: 'Базовий розклад', enabled: editable },
    {
      keys: 'e',
      handler: () => selected && openEdit(selected),
      description: 'Змінити вибрану пару (або F2 на парі)',
      group: 'Базовий розклад',
      enabled: editable && selected !== null,
    },
    {
      keys: 'm',
      handler: () => selected && setMoving(selected),
      description: 'Перемістити вибрану пару через діалог',
      group: 'Базовий розклад',
      enabled: editable && selected !== null,
    },
    {
      keys: 'delete',
      handler: () => selected && void removeLesson(selected),
      description: 'Видалити вибрану пару',
      group: 'Базовий розклад',
      enabled: editable && selected !== null,
    },
    { keys: '/', handler: () => searchRef.current?.focus(), description: 'Пошук групи, викладача чи аудиторії', group: 'Базовий розклад' },
  ]);

  // стрілки, Пробіл і F2 обробляє сама сітка — у довідці вони мають бути теж
  useShortcutHints(
    editable
      ? [
          { keys: '←↑→↓', description: 'Перейти до сусідньої пари чи слота', group: 'Базовий розклад' },
          { keys: 'space,enter', description: 'Підхопити пару; стрілки — новий слот; ще раз — поставити', group: 'Базовий розклад' },
          { keys: 'f2', description: 'Змінити пару, на якій фокус', group: 'Базовий розклад' },
        ]
      : [],
  );

  useRegisterCommands([
    ...(editable ? [{ id: 'add-lesson', label: 'Додати пару в чернетку', group: 'Базовий розклад', icon: Plus, shortcut: 'n', perform: () => openAdd() }] : []),
    {
      id: 'show-conflicts',
      label: 'Показати жорсткі конфлікти версії',
      group: 'Базовий розклад',
      perform: () => showConflicts(),
    },
    { id: 'view-teachers', label: 'Сітка за викладачами', group: 'Базовий розклад', perform: () => onViewChange('teacher') },
    { id: 'view-rooms', label: 'Сітка за аудиторіями', group: 'Базовий розклад', perform: () => onViewChange('room') },
  ]);

  // ── стани завантаження

  const loadError = catalog.error ?? lessonsQuery.error ?? windowsQuery.error;
  const loading = catalog.isPending || lessonsQuery.isPending || windowsQuery.isPending;

  const barReturn = !wide && selected !== null && selected.id === conflictJumpLessonId;

  const sidePanel = (
    <>
      {inspecting ? (
        <LessonInspector
          key={selected.id}
          lesson={selected}
          conflicts={conflictsByLesson.get(selected.id) ?? NO_CONFLICTS}
          editable={editable}
          busy={editing.pending}
          onBack={backToIssues}
          onEdit={openEdit}
          onMove={setMoving}
          onTogglePin={togglePin}
          onDelete={(lesson) => void removeLesson(lesson)}
        />
      ) : null}
      <ConflictsPanel
        hard={visibleHard}
        soft={visibleSoft}
        scoped={narrowed}
        loading={conflictsQuery.isPending}
        error={conflictsQuery.error}
        onRetry={() => void conflictsQuery.refetch()}
        tab={conflictTab}
        onTabChange={changeConflictTab}
        onFocusConflict={focusConflict}
        inDrawer={!wide}
        hidden={inspecting}
        className="min-h-64 flex-1"
        state={conflictList}
        onStateChange={setConflictList}
        restore={listRestore}
        onRestored={restoredList}
        onScrollTopChange={(top) => {
          conflictScroll.current = top;
        }}
      />
    </>
  );

  return (
    // плаваюча панель вибраної пари (нижче) закриває низ екрана: пара, до якої дійшли Tab чи стрілками,
    // прокручується над нею (scroll-margin у клітинках сітки), а не під неї
    <div ref={rootRef} className="flex flex-col gap-4" style={wide ? undefined : barReturn ? SELECTION_BAR_SPACE_RETURN : SELECTION_BAR_SPACE}>
      <MetricsBar
        versionId={version.id}
        metrics={metricsQuery.data}
        baseline={baseline}
        hardConflicts={conflictsQuery.data?.hard.length ?? version.hardConflicts}
        softWarnings={conflictsQuery.data?.soft.length ?? version.softWarnings}
        loading={metricsQuery.isPending}
        publishable={editable}
        onShowConflicts={() => showConflicts(conflictsQuery.data?.hard.length === 0 ? 'SOFT' : 'HARD')}
      />

      {readOnlyReason ? (
        // дія «Створити чернетку» — головна кнопка в заголовку; тут лише пояснення, чому сітка не тягається
        <p className="flex max-w-prose items-start gap-2 text-ui text-secondary">
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>{readOnlyReason}</span>
        </p>
      ) : null}

      <ConflictSummaries value={summaries}>
        <div className="grid items-start gap-4 min-[1440px]:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <div ref={toolbarRef} className="-mx-1 border-b border-separator bg-canvas px-1 pt-1 pb-3 lg:sticky lg:top-[var(--sticky-top)] lg:z-20">
              <EditorToolbar
                view={view}
                onViewChange={(next) => {
                  onViewChange(next);
                  setFocus(null);
                }}
                filters={filters}
                onFiltersChange={onFiltersChange}
                departments={departments}
                shown={visible.length}
                total={entities.length}
                searchRef={searchRef}
                editable={editable}
                canUndo={editing.canUndo}
                canRedo={editing.canRedo}
                undoLabel={editing.undoLabel}
                redoLabel={editing.redoLabel}
                onUndo={() => void editing.undo()}
                onRedo={() => void editing.redo()}
                onAdd={() => openAdd()}
                day={phone ? day : null}
                onDayChange={(next) => {
                  setDay(next);
                  setSelectedId(null);
                }}
                compact={phone}
                extraMenu={phoneMenu}
              />
            </div>

            {loadError ? (
              <PageErrorBanner
                error={loadError}
                title="Сітку не завантажено"
                retrying={lessonsQuery.isFetching || windowsQuery.isFetching}
                onRetry={() => {
                  catalog.refetch();
                  if (lessonsQuery.error) void lessonsQuery.refetch();
                  if (windowsQuery.error) void windowsQuery.refetch();
                }}
              />
            ) : [catalog, lessonsQuery, windowsQuery].some(waitsForNetwork) ? (
              <OfflineState description="Сітку розкладу ще не завантажено. Вона зʼявиться сама, щойно відновиться звʼязок." />
            ) : loading ? (
              <LoadingRegion label="Завантажуємо сітку розкладу…">
                <BoardSkeleton />
              </LoadingRegion>
            ) : (
              <>
                {lessons.length === 0 ? (
                  <EmptyState
                    align="start"
                    size="sm"
                    title="У версії ще немає жодної пари."
                    description={editable ? 'Клацніть порожню клітинку групи, щоб додати пару.' : undefined}
                    action={
                      <Link to="/admin/generation" className={buttonClass({ variant: 'ghost', size: 'sm' })}>
                        <Cpu aria-hidden="true" className="size-3.5" />
                        Згенерувати з навантаження
                      </Link>
                    }
                  />
                ) : null}
                {visible.length === 0 ? (
                  <EmptyState
                    size="sm"
                    title={filters.query ? `«${filters.query}» не знайдено.` : 'За фільтром нікого немає.'}
                    description={
                      view === 'group'
                        ? 'Пошук розуміє і латиницю: 4ki1.'
                        : 'Викладачі й аудиторії зʼявляються тут, лише якщо мають пари в цій версії.'
                    }
                    action={
                      <Button size="sm" variant="ghost" onClick={() => onFiltersChange(EMPTY_FILTERS)}>
                        Показати всіх
                      </Button>
                    }
                  />
                ) : (
                  <TimetableBoard
                    versionId={version.id}
                    view={view}
                    entities={visible}
                    lessons={lessons}
                    windows={windows}
                    rooms={roomsById}
                    groupShift={groupShift}
                    editable={editable}
                    conflictsByLesson={conflictsByLesson}
                    selectedLessonId={selectedId}
                    focus={focus}
                    onSelect={selectLesson}
                    onOpen={openEdit}
                    onAdd={openAdd}
                    days={phone ? [day] : undefined}
                    onMove={(lesson, target, room) => void editing.moveLesson(lesson, target, room)}
                    onRejected={(_lesson, _target, conflicts) => editing.reportRejected(conflicts)}
                  />
                )}
              </>
            )}
          </div>

          {wide ? (
            <aside aria-label="Деталі й конфлікти" className="sticky top-[calc(var(--sticky-top)+1rem)] flex max-h-[calc(100dvh-var(--sticky-top)-2rem)] min-h-0 flex-col">
              {sidePanel}
            </aside>
          ) : null}
        </div>

        {!wide ? (
          <Drawer direction="right" open={panelOpen} onOpenChange={setPanelOpen}>
            <DrawerContent
              side="right"
              title={inspecting ? 'Вибрана пара' : 'Конфлікти'}
              className="sm:max-w-sm"
              onCloseAutoFocus={(event) => {
                const jump = pendingJump.current;
                if (!jump) return;
                event.preventDefault();
                pendingJump.current = null;
                setSelectedId(jump.lessonId);
                setPanel('lesson');
                setFocus(jump);
              }}
            >
              <div className="flex h-[65dvh] min-h-0 flex-col sm:h-full">{sidePanel}</div>
            </DrawerContent>
          </Drawer>
        ) : null}
      </ConflictSummaries>

      {!wide && selected ? (
        <div className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-30 flex flex-col gap-1 rounded-panel border border-default bg-raised p-2 shadow-popover sm:start-auto sm:w-[28rem]">
          {barReturn ? (
            <Button size="sm" variant="ghost" className="self-start" onClick={backToIssuesFromBar} iconStart={<ArrowLeft aria-hidden="true" className="size-4" />}>
              До конфліктів
            </Button>
          ) : null}
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              aria-label={`Подробиці пари ${lessonShort(selected)}`}
              onClick={() => { setPanel('lesson'); setPanelOpen(true); }}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-control px-1 text-start text-ui font-semibold text-accent hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span className="min-w-0 truncate">{lessonShort(selected)}</span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
            </button>
            {editable ? (
              <>
                <Button size="sm" className="px-2" onClick={() => openEdit(selected)}>
                  Змінити
                </Button>
                <Button size="sm" className="px-2 max-[380px]:size-11" aria-label="Перемістити" onClick={() => setMoving(selected)}>
                  <Move aria-hidden="true" className="hidden size-4 max-[380px]:block" />
                  <span className="max-[380px]:hidden">Перемістити</span>
                </Button>
              </>
            ) : null}
            <IconButton label="Зняти вибір пари" icon={<X aria-hidden="true" className="size-4" />} onClick={() => setSelectedId(null)} />
          </div>
        </div>
      ) : null}

      {catalog.data ? (
        <LessonDialog
          open={lessonDialog !== null}
          onOpenChange={(open) => !open && setLessonDialog(null)}
          lesson={lessonDialog?.lesson ?? null}
          initial={lessonDialog?.initial ?? EMPTY_LESSON_FORM}
          catalog={catalog.data}
          lessons={lessons}
          windows={windows}
          onSubmit={async (body) => {
            const saved = lessonDialog?.lesson
              ? await editing.updateLesson(lessonDialog.lesson, body)
              : await editing.createLesson(body);
            if (saved) {
              selectLesson(saved);
              if (phone) setDay(saved.weekday);
            }
          }}
        />
      ) : null}
      <MoveDialog
        versionId={version.id}
        lesson={moving}
        onOpenChange={(open) => !open && setMoving(null)}
        rooms={catalog.data?.rooms ?? []}
        lessons={lessons}
        onMove={editing.moveLesson}
      />
    </div>
  );
}
