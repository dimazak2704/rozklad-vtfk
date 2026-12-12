import { Eye, Lock } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import {
  downloadGradebookCsv,
  downloadGradebookExport,
  downloadGroupExport,
  entriesByKey,
  entryKey,
  useCreateStudentLabel,
  useDeleteGradebookColumn,
  useDeleteStudentLabel,
  useGradebook,
  useGradebookLive,
} from '@/api/gradebook';
import { useFinals } from '@/api/finals';
import { useCurrentUser } from '@/auth/useCurrentUser';
import type { GradebookColumnDto, GradebookDto, Uuid } from '@/api/types';
import { CellHistoryDrawer } from '@/components/gradebook/CellHistoryDrawer';
import { ColumnColourDialog } from '@/components/gradebook/ColumnColourDialog';
import { ColumnDialog } from '@/components/gradebook/ColumnDialog';
import { controlPeriodSpans, parseRange, rangeColumns } from '@/components/gradebook/control-period';
import { ControlPeriodDialog } from '@/components/gradebook/ControlPeriodDialog';
import { ControlPeriodRange } from '@/components/gradebook/ControlPeriodRange';
import { cellsCount, cellValueOf, planField, planLabel, rectSize, type GridSnapshot } from '@/components/gradebook/editing';
import { CommentDialog, ConflictDialog, PastePreviewDialog, ReasonDialog, RejectedPanel } from '@/components/gradebook/GradebookDialogs';
import { GradebookColumnList } from '@/components/gradebook/GradebookColumnList';
import { CloseFinalsDialog, FinalsSheet, ReopenFinalsDialog } from '@/components/gradebook/FinalsDialogs';
import { TabletCellPicker, type TappedCell } from '@/components/gradebook/TabletCellPicker';
import { LessonLogPanel } from '@/components/gradebook/topics/LessonLogPanel';
import {
  GradebookGrid,
  type GridColumnActions,
  type GridFinals,
  type GridReveal,
  type GridSelection,
  type GridSummary,
  type GridWriteRequest,
} from '@/components/gradebook/GradebookGrid';
import { GradebookLegend, type HighlightLegendItem } from '@/components/gradebook/GradebookLegend';
import { useGradebookView } from '@/components/gradebook/gradebook-view';
import { GridViewBar } from '@/components/gradebook/GridViewBar';
import {
  HIGHLIGHT_TEXT,
  highlightRules,
  nextSort,
  parseSort,
  passedLessonHours,
  searchStudents,
  sortParam,
  sortStudents,
  statsByStudent,
  type HighlightRule,
  type RowStats,
  type SummaryKey,
} from '@/components/gradebook/row-summary';
import { GradebookReadActions, GradebookToolbar } from '@/components/gradebook/GradebookToolbar';
import { GradeScaleDialog } from '@/components/gradebook/GradeScaleDialog';
import {
  cellCaption,
  cellScope,
  cellText,
  columnLabel,
  columnTitle,
  gradeScaleOf,
  gridColumns,
  gridStudents,
  initialColumn,
  isFutureColumn,
  isReadOnlyRole,
  legendOf,
  parseSubgroupFilter,
  roleLabel,
  roleTone,
  scaleText,
  studentShort,
  topicEditable,
  UNSATISFACTORY_MAX,
} from '@/components/gradebook/grid-model';
import { GroupGradebooksDrawer } from '@/components/gradebook/GroupGradebooksDrawer';
import { LabelMenu } from '@/components/gradebook/LabelMenu';
import { LessonTopicDialog } from '@/components/gradebook/LessonTopicDialog';
import { useGradebookWriter } from '@/components/gradebook/useGradebookWriter';
import { Badge, EmptyState, LoadingRegion, notify, PageErrorScope, PageHeader, SegmentedControl, Skeleton, type MoreMenuItem } from '@/components/ui';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNow } from '@/hooks/useNow';
import { formatInstant } from '@/lib/date';
import { formatTeacherName } from '@/lib/teacher-name';
import { confirm } from '@/stores/confirm';

/**
 * Телефон: список одного стовпця замість стиснутої таблиці (DESIGN §13) — і телефон боком (915×412): там сітці
 * не вистачає висоти (3-1b).
 */
const NARROW_QUERY = '(max-width: 767.98px), (max-height: 500px) and (pointer: coarse)';
/** Палець: дотик до клітинки сітки відкриває шторку вибору оцінки (планшет, сенсорний ноутбук). */
const COARSE_QUERY = '(any-pointer: coarse)';

const ROLE_NOTE: Partial<Record<GradebookDto['gradebook']['role'], string>> = {
  CURATOR: 'Ви куратор групи: журнал лише для перегляду.',
  SUBSTITUTE: 'Тут лише пари, на яких ви замінювали.',
  VIEWER: 'Журнал іншої дисципліни вашої групи: лише для перегляду. Оцінки тут ставить викладач дисципліни.',
};

const NO_SELECTION: GridSelection = { row: undefined, column: undefined, rect: null };

/** Вивантаження з меню «Ще дії» (J-07): журнал у трьох форматах, уся група в Excel і CSV. */
type ExportKind = 'xlsx' | 'group' | 'docx' | 'pdf' | 'csv';

const EXPORT_TEXT: Record<ExportKind, { label: string; busy: string }> = {
  xlsx: { label: 'Excel (.xlsx)', busy: 'Готуємо Excel…' },
  group: { label: 'Уся група в Excel — для Google Таблиць', busy: 'Готуємо Excel групи…' },
  docx: { label: 'Word', busy: 'Готуємо Word…' },
  pdf: { label: 'PDF для архіву', busy: 'Готуємо PDF…' },
  csv: { label: 'Завантажити CSV', busy: 'Завантажуємо CSV…' },
};

/**
 * Після діалогу коментаря (Shift+F2 не має кнопки-тригера) фокус повертається на клітинку у фокусі сітки, а не
 * на <body>: викладач продовжує стрілками з того самого місця, і нотатка з коментарем одразу видна.
 */
function refocusGrid(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="grid"] [role="gridcell"][tabindex="0"]')?.focus({ preventScroll: true }));
}

/** Журнал групи з дисципліни: сітка «студенти × пари» на широкому екрані, список стовпця — на телефоні. */
export default function GradebookPage() {
  const { gradebookId } = useParams();
  const query = useGradebook(gradebookId);
  const [params, setParams] = useSearchParams();
  const narrow = useMediaQuery(NARROW_QUERY);
  const coarse = useMediaQuery(COARSE_QUERY);
  const { clock } = useNow();
  const currentUser = useCurrentUser();
  const writer = useGradebookWriter(gradebookId, query.data);
  const data = writer.view;
  const summary = data?.gradebook;
  const role = summary?.role;
  // підсумкові й стан відомості (3-1a/3-1b): не вдалось прочитати — сітка працює без стовпця підсумкової
  const finalsQuery = useFinals(gradebookId, Boolean(query.data));
  const finals = finalsQuery.data;
  const closed = Boolean(finals?.state.closed);
  const editor = role === 'OWNER' || role === 'ADMIN';
  // відкриває закриту відомість лише адміністратор (DEC-23); власник, що й адміністратор, теж
  const canReopen = closed && (role === 'ADMIN' || currentUser.isAdmin);
  // куратор і викладач групи з іншої дисципліни (D-F2) лише дивляться; писати — власник, заміна, адміністратор;
  // закриту відомість не змінює ніхто, поки адміністратор її не відкриє
  const canWrite = Boolean(role && !isReadOnlyRole(role)) && !closed;
  // панель інструментів сітки (скасувати, коментар, мітка) — лише на широкому екрані; телефон ставить оцінки
  // через аркуш стовпця (writer у GradebookColumnList), куратор і VIEWER лишаються лише з переглядом
  const canEdit = canWrite && !narrow;
  const live = useGradebookLive(gradebookId);
  const scale = data ? gradeScaleOf(data) : null;
  const canEditColumns = role === 'OWNER' || role === 'ADMIN';

  const filter = parseSubgroupFilter(params.get('sub'), summary?.split ? summary.subgroups : []);
  const spans = useMemo(() => (data ? controlPeriodSpans(data.columns, data.controlPeriods) : []), [data]);
  const span = parseRange(params.get('range'), spans);
  const columns = useMemo(() => (data ? rangeColumns(gridColumns(data.columns, filter), span) : []), [data, filter, span]);
  const listed = useMemo(() => (data ? gridStudents(data.students, filter) : []), [data, filter]);
  // ── підсумки рядків (J-08): за стовпцями на екрані, сортування — у адресі (?sort=absences-desc) ──
  const unsatisfactoryMax = UNSATISFACTORY_MAX[scale?.scale ?? 'FIVE'];
  const entryMap = useMemo(() => (data ? entriesByKey(data.entries) : new Map<string, never>()), [data]);
  const stats = useMemo(
    () => (data ? statsByStudent(listed, columns, entryMap, data.marks, data.hoursPerPair, unsatisfactoryMax) : new Map<Uuid, RowStats>()),
    [data, listed, columns, entryMap, unsatisfactoryMax],
  );
  const sort = parseSort(params.get('sort'));
  const sortKey = sortParam(sort);
  // рядки сітки й знімок для запису — в одному порядку: виділення рахується за позицією рядка
  const students = useMemo(() => sortStudents(listed, stats, parseSort(sortKey)), [listed, stats, sortKey]);
  const passedHours = useMemo(() => (data ? passedLessonHours(columns, clock.date, data.hoursPerPair) : 0), [data, columns, clock.date]);
  const rules = useMemo(() => {
    const map = new Map<Uuid, HighlightRule[]>();
    for (const row of listed) {
      const found = highlightRules(stats.get(row.student.id), unsatisfactoryMax, passedHours);
      if (found.length > 0) map.set(row.student.id, found);
    }
    return map;
  }, [listed, stats, unsatisfactoryMax, passedHours]);
  const highlights = useMemo<HighlightLegendItem[]>(() => {
    const present = new Set([...rules.values()].flat());
    const threshold = scale?.scale === 'FIVE' || !scale ? '3,00' : String(unsatisfactoryMax + 1);
    return (['risk', 'absences'] as const)
      .filter((rule) => present.has(rule))
      .map((rule) => ({ key: rule, swatch: HIGHLIGHT_TEXT[rule].swatch, sample: HIGHLIGHT_TEXT[rule].sample, text: HIGHLIGHT_TEXT[rule].text(threshold) }));
  }, [rules, scale, unsatisfactoryMax]);
  const density = useGradebookView((state) => state.density);
  const setDensity = useGradebookView((state) => state.setDensity);

  // ── пошук (Ctrl+F) і `?student=` (посилання з картки куратора чи кабінету): рядок підсвічено й прокручено ──
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState<{ query: string; index: number; token: number }>({ query: '', index: 0, token: 0 });
  const matches = useMemo(() => searchStudents(students, search.query), [students, search.query]);
  const linkedStudent = params.get('student');
  const linked = linkedStudent && students.some((row) => row.student.id === linkedStudent) ? linkedStudent : null;
  const marked = useMemo(() => new Set<Uuid>(matches.length > 0 ? matches : linked ? [linked] : []), [matches, linked]);
  const matchIndex = matches.length > 0 ? Math.min(search.index, matches.length - 1) : 0;
  const revealed = matches[matchIndex] ?? (search.query.trim() === '' ? linked : null);
  const reveal = useMemo<GridReveal | null>(() => (revealed ? { studentId: revealed, token: search.token } : null), [revealed, search.token]);
  const onSort = useCallback(
    (key: SummaryKey) => setParams((previous) => {
      const next = new URLSearchParams(previous);
      const value = sortParam(nextSort(parseSort(previous.get('sort')), key));
      if (value === null) next.delete('sort');
      else next.set('sort', value);
      return next;
    }, { replace: true }),
    [setParams],
  );
  const summaryProps = useMemo<GridSummary>(() => ({ stats, sort: parseSort(sortKey), onSort, rules }), [stats, sortKey, onSort, rules]);
  const legend = useMemo(() => (data ? legendOf(data, columns, students) : { marks: [], labels: [] }), [data, columns, students]);
  const shows = useMemo(
    () => ({
      orphaned: columns.some((c) => c.state === 'ORPHANED'),
      future: columns.some((c) => isFutureColumn(c, clock)),
      changed: columns.some((c) => c.lesson?.origin === 'CHANGE' && c.state !== 'ORPHANED'),
      outside: columns.some((c) => students.some((s) => cellScope(s, c) !== 'ok')),
      comments: Boolean(data?.entries.some((e) => e.comment)),
      publicComments: Boolean(data?.entries.some((e) => e.comment && e.commentPublic)),
      controlPeriods: columns.some((c) => c.kind === 'CONTROL_PERIOD'),
    }),
    [columns, students, data, clock],
  );
  const snapshot = useMemo<GridSnapshot | null>(
    () => (data ? { columns, students, entries: entriesByKey(data.entries), marks: new Map(data.marks.map((m) => [m.id, m])) } : null),
    [data, columns, students],
  );

  const [selection, setSelection] = useState<GridSelection>(NO_SELECTION);
  const [preview, setPreview] = useState<GridWriteRequest | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [historyCell, setHistoryCell] = useState<{ columnId: Uuid; studentId: Uuid } | null>(null);
  const [columnDialog, setColumnDialog] = useState<{ column: GradebookColumnDto | null } | null>(null);
  /** Відкриті діалоги стовпця за id: стовпець і запис про пару беруться з живого журналу (свіжа версія після 409). */
  const [topicFor, setTopicFor] = useState<{ columnId: Uuid; reason: string | null } | null>(null);
  const [colourFor, setColourFor] = useState<{ columnId: Uuid; reason: string | null } | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [finalsDialog, setFinalsDialog] = useState<'close' | 'reopen' | 'list' | null>(null);
  const [tapped, setTapped] = useState<TappedCell | null>(null);
  /** Розрахунок КП: стовпець і студент, чий розклад показати першим (null — відкрили зі стовпця). */
  const [controlPeriod, setControlPeriod] = useState<{ columnId: Uuid; studentId: Uuid | null } | null>(null);
  /** Що зараз вивантажується (пункт меню показує «Готуємо…» і не натискається вдруге). */
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const deleteColumn = useDeleteGradebookColumn(gradebookId ?? '');
  const createStudentLabel = useCreateStudentLabel(gradebookId ?? '');
  const deleteStudentLabel = useDeleteStudentLabel(gradebookId ?? '');

  const setParam = (name: string, value: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === null) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );

  const selectedIndex = (() => {
    const fromUrl = columns.findIndex((c) => c.id === params.get('col'));
    return fromUrl >= 0 ? fromUrl : initialColumn(columns, clock);
  })();

  const closeSearch = () => {
    setSearch((previous) => ({ query: '', index: 0, token: previous.token + 1 }));
    refocusGrid();
  };

  const { write } = writer;
  const onWrite = useCallback(
    (request: GridWriteRequest) => {
      if (request.problems.length > 0) setPreview(request);
      else void write(request.changes, { label: request.label, source: request.source });
    },
    [write],
  );

  const undo = () => writer.undo((label) => notify.info(`Скасовано: ${label}`, { id: 'gradebook-undo', duration: 3000 }));
  const redo = () => writer.redo((label) => notify.info(`Повернуто: ${label}`, { id: 'gradebook-undo', duration: 3000 }));
  useHotkeys([
    { keys: 'mod+z', handler: () => (writer.canUndo ? void undo() : false), description: 'Скасувати останню зміну журналу', group: 'Журнал', enabled: canEdit },
    {
      keys: 'mod+y',
      handler: () => (writer.canRedo ? void redo() : false),
      description: 'Повернути скасовану зміну',
      helpKeys: 'mod+y,mod+shift+z',
      group: 'Журнал',
      enabled: canEdit,
    },
    { keys: 'mod+shift+z', handler: () => (writer.canRedo ? void redo() : false), enabled: canEdit },
    {
      keys: 'mod+f',
      handler: () => {
        searchRef.current?.focus();
        searchRef.current?.select();
      },
      description: 'Знайти студента в журналі',
      group: 'Журнал',
      enabled: !narrow && Boolean(data),
    },
  ]);

  // ── те, що вибрано в сітці ──
  const rect = selection.rect;
  const activeRow = selection.row;
  const activeColumn = selection.column;
  const cellTarget =
    rect && snapshot && activeRow && activeColumn
      ? rectSize(rect) > 1
        ? cellsCount(rectSize(rect))
        : `${studentShort(activeRow.student)}, ${activeColumn.date.slice(8, 10)}.${activeColumn.date.slice(5, 7)}`
      : null;
  const activeEntry = activeRow && activeColumn && snapshot ? snapshot.entries.get(entryKey(activeColumn.id, activeRow.student.id)) : undefined;
  const cellsLabelled = Boolean(
    rect &&
      snapshot &&
      students.slice(rect.top - 1, rect.bottom).some((row) => columns.slice(rect.left, rect.right + 1).some((c) => snapshot.entries.get(entryKey(c.id, row.student.id))?.labelId)),
  );
  const assigned = useMemo(() => {
    const map = new Map<Uuid, Uuid>();
    if (!data || !activeRow) return map;
    for (const label of data.studentLabels) {
      if (label.studentId === activeRow.student.id && label.validTo === null) map.set(label.labelId, label.id);
    }
    return map;
  }, [data, activeRow]);

  const writeField = (patch: { comment?: string | null; commentPublic?: boolean; labelId?: Uuid | null }, verb: string) => {
    if (!snapshot || !rect) return;
    const plan = planField(snapshot, rect, patch);
    if (plan.changes.length === 0 && plan.problems.length === 0) return;
    onWrite({ ...plan, label: planLabel(verb, plan.changes.length), source: 'GRID' });
  };

  const onStudentLabel = (labelId: Uuid, assignmentId: Uuid | null) => {
    if (!activeRow || !data) return;
    const row = activeRow;
    const label = data.labels.find((l) => l.id === labelId);
    writer.withReason((reason) => {
      void (async () => {
        try {
          if (assignmentId) {
            const current = data.studentLabels.find((l) => l.id === assignmentId);
            await deleteStudentLabel.mutateAsync({ id: assignmentId, version: current?.version ?? 0, reason });
            notify.success(`Мітку «${label?.name ?? ''}» знято: ${row.student.shortName}`);
          } else {
            await createStudentLabel.mutateAsync({ studentId: row.student.id, labelId, reason });
            notify.success(`${row.student.shortName}: мітка «${label?.name ?? ''}»`);
          }
        } catch (error) {
          notify.error(error, 'Мітку не змінено');
        }
      })();
    });
  };

  const onDeleteColumn = (column: GradebookColumnDto) => writer.withReason((reason) => void confirmDeleteColumn(column, reason));

  const confirmDeleteColumn = async (column: GradebookColumnDto, reason: string | null) => {
    const withEntries = column.entryCount > 0;
    await confirm({
      title: 'Видалити стовпець?',
      description: withEntries
        ? `У стовпці заповнено ${cellsCount(column.entryCount)}: їх буде видалено разом зі стовпцем. Історія видалення лишиться в аудиті.`
        : 'Стовпець порожній.',
      objectName: columnTitle(column),
      tone: 'danger',
      confirmLabel: withEntries ? 'Видалити разом з оцінками' : 'Видалити',
      onConfirm: async () => {
        await deleteColumn.mutateAsync({ columnId: column.id, version: column.version, withEntries, reason });
        notify.success(`Стовпець «${columnTitle(column)}» видалено`);
      },
    });
  };

  const onExport = async (kind: ExportKind) => {
    if (!data || exporting) return;
    const { group, discipline, semesterId, id } = data.gradebook;
    const name = `${group.code} ${discipline.shortName}`;
    setExporting(kind);
    try {
      if (kind === 'csv') await downloadGradebookCsv(id, `${name}.csv`);
      else if (kind === 'group') await downloadGroupExport(group.id, semesterId, `${group.code} журнал.xlsx`);
      else await downloadGradebookExport(id, kind, `${name}.${kind}`);
    } catch (error) {
      notify.error(error, `${EXPORT_TEXT[kind].label}: файл не завантажено`);
    } finally {
      setExporting(null);
    }
  };
  const exportItem = (kind: ExportKind, separatorBefore = false): MoreMenuItem => ({
    label: exporting === kind ? EXPORT_TEXT[kind].busy : EXPORT_TEXT[kind].label,
    onSelect: () => void onExport(kind),
    disabled: exporting !== null,
    separatorBefore,
  });

  const { withReason } = writer;
  const openTopic = useCallback((column: GradebookColumnDto) => withReason((reason) => setTopicFor({ columnId: column.id, reason })), [withReason]);
  const openColour = useCallback((column: GradebookColumnDto) => withReason((reason) => setColourFor({ columnId: column.id, reason })), [withReason]);
  const openControlPeriod = useCallback((column: GradebookColumnDto, studentId: Uuid | null) => setControlPeriod({ columnId: column.id, studentId }), []);
  const columnActions = useMemo<GridColumnActions>(
    () => ({ onTopic: canEdit ? openTopic : undefined, onColour: canEdit && canEditColumns ? openColour : undefined, onControlPeriod: openControlPeriod }),
    [canEdit, canEditColumns, openTopic, openColour, openControlPeriod],
  );

  const customColumn = activeColumn && activeColumn.kind !== 'LESSON' ? activeColumn : null;
  const deletable = activeColumn && (activeColumn.kind !== 'LESSON' || activeColumn.state === 'ORPHANED') ? activeColumn : null;
  const more: MoreMenuItem[] = [
    ...(canEditColumns && canEdit
      ? [
          { label: 'Додати стовпець', onSelect: () => writer.withReason(() => setColumnDialog({ column: null })) },
          ...(customColumn
            ? [{ label: `Змінити «${customColumn.shortTitle ?? customColumn.title ?? ''}»`, onSelect: () => writer.withReason(() => setColumnDialog({ column: customColumn })) }]
            : []),
          ...(activeColumn ? [{ label: 'Колір стовпця…', onSelect: () => openColour(activeColumn) }] : []),
          ...(deletable ? [{ label: 'Видалити стовпець…', tone: 'danger' as const, onSelect: () => onDeleteColumn(deletable) }] : []),
        ]
      : []),
    ...(canEdit && activeColumn && topicEditable(activeColumn) ? [{ label: 'Тема пари…', onSelect: () => openTopic(activeColumn) }] : []),
    ...(activeColumn?.kind === 'CONTROL_PERIOD' ? [{ label: 'Як рахується КП…', onSelect: () => openControlPeriod(activeColumn, activeRow?.student.id ?? null) }] : []),
    ...(data?.scale && !closed && (role === 'OWNER' || role === 'ADMIN') ? [{ label: 'Шкала оцінок…', onSelect: () => setScaleOpen(true) }] : []),
    ...(finals && narrow ? [{ label: 'Підсумкові', onSelect: () => setFinalsDialog('list'), separatorBefore: true }] : []),
    ...(finals && editor && summary ? [{ label: 'Формула підсумкової', to: `/me/journal/settings?gradebook=${summary.id}`, separatorBefore: !narrow }] : []),
    ...(finals && editor && !closed ? [{ label: 'Закрити відомість…', onSelect: () => setFinalsDialog('close') }] : []),
    ...(finals && canReopen ? [{ label: 'Відкрити відомість…', onSelect: () => setFinalsDialog('reopen') }] : []),
    ...(summary
      ? [
          { label: 'Теми пар', onSelect: () => setTopicsOpen(true), separatorBefore: true },
          { label: 'План тем', to: `/me/journal/${summary.id}/plan` },
          { label: 'Інші журнали групи', onSelect: () => setGroupOpen(true) },
          ...(editor && !closed ? [{ label: 'Перенести з Google Sheets', to: `/me/journal/${summary.id}/migrate` }] : []),
          { label: 'Google Classroom', to: role === 'OWNER' ? '/me/classroom' : `/me/classroom?group=${summary.group.id}` },
        ]
      : []),
    exportItem('xlsx', true),
    exportItem('group'),
    exportItem('docx'),
    exportItem('pdf'),
    exportItem('csv'),
    { label: 'Друк (A4, альбомна)', href: gradebookId ? `/me/journal/${gradebookId}/print${filter > 0 ? `?sub=${filter}` : ''}` : undefined },
    { label: 'Налаштування журналу', to: '/me/journal/settings' },
  ];

  const teachers = summary?.teachers.map((t) => formatTeacherName(t, 'grid')).join(', ');
  const note = summary ? ROLE_NOTE[summary.role] : undefined;
  const closedAt = finals?.state.closedAt;
  const lockNote = closed
    ? `Відомість закрито${closedAt ? ` ${formatInstant(closedAt)}` : ''}${finals?.state.closedBy ? ` (${finals.state.closedBy})` : ''}: оцінки лише для перегляду.${canReopen ? '' : ' Відкрити її знову може адміністратор.'}`
    : null;
  const gridFinals = useMemo<GridFinals | undefined>(() => {
    if (!finals || !gradebookId) return undefined;
    return {
      byStudent: new Map(finals.finals.map((s) => [s.studentId, s])),
      formula: finals.state.formula,
      closed: finals.state.closed,
      formulaHref: editor && !finals.state.closed ? `/me/journal/settings?gradebook=${gradebookId}` : undefined,
    };
  }, [finals, editor, gradebookId]);
  const writableSelection = Boolean(rect && activeColumn && activeRow && activeColumn.kind !== 'CONTROL_PERIOD');
  const range = <ControlPeriodRange spans={spans} value={span?.id ?? null} onChange={(id) => setParam('range', id)} />;
  const view = narrow ? undefined : (
    <GridViewBar
      query={search.query}
      onQueryChange={(query) => setSearch((previous) => ({ query, index: 0, token: previous.token + 1 }))}
      matches={matches.length}
      current={matchIndex}
      onStep={(step) =>
        setSearch((previous) => ({ ...previous, index: (matchIndex + step + matches.length) % matches.length, token: previous.token + 1 }))
      }
      onClose={closeSearch}
      inputRef={searchRef}
      density={density}
      onDensityChange={setDensity}
    />
  );
  const editing = useMemo(
    () => ({
      pendingKeys: writer.pendingKeys,
      failedKeys: writer.failedKeys,
      onWrite,
      onComment: () => setCommentOpen(true),
      onTap: coarse ? (row: GradebookDto['students'][number], column: GradebookColumnDto) => setTapped({ columnId: column.id, studentId: row.student.id, open: true }) : undefined,
    }),
    [writer.pendingKeys, writer.failedKeys, onWrite, coarse],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={summary ? summary.discipline.name : 'Журнал'}
        size="headline"
        meta={
          summary ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-[650] text-primary">{summary.group.code}</span>
              {teachers ? <span>· {teachers}</span> : null}
              {scale ? <span title="Шкала оцінок цього журналу">· шкала {scaleText(scale)}</span> : null}
              <Badge tone={roleTone(summary.role)} size="sm">
                {roleLabel(summary.role)}
              </Badge>
              {closed ? (
                <Badge tone="neutral" size="sm" icon={<Lock aria-hidden="true" className="size-3" />}>
                  Відомість закрито
                </Badge>
              ) : null}
            </span>
          ) : undefined
        }
        controls={
          summary?.split && summary.subgroups.length > 0 ? (
            <SegmentedControl
              aria-label="Підгрупа"
              size="sm"
              value={String(filter)}
              onValueChange={(value) => setParam('sub', value === '0' ? null : value)}
              options={[
                { value: '0', label: 'Уся група' },
                ...summary.subgroups.map((n) => ({ value: String(n), label: `Підгрупа ${n}` })),
              ]}
            />
          ) : undefined
        }
      />

      <PageErrorScope queries={[query]}>
        {query.isError ? null : !data || !snapshot ? (
          <LoadingRegion label="Завантажуємо журнал…">
            <Skeleton className="h-[28rem] w-full rounded-panel" />
          </LoadingRegion>
        ) : students.length === 0 ? (
          <EmptyState
            title={filter > 0 ? `У підгрупі ${filter} немає студентів.` : 'У журналі ще немає студентів.'}
            description="Список групи веде диспетчер у розділі «Студенти»."
          />
        ) : columns.length === 0 ? (
          <EmptyState title="У журналі ще немає стовпців." description="Стовпці зʼявляються з пар групи, щойно розклад опубліковано." />
        ) : (
          <div className="flex flex-col gap-4">
            {note ? (
              <p className="flex items-start gap-2 text-caption text-secondary">
                {isReadOnlyRole(summary?.role) ? <Eye aria-hidden="true" className="mt-px size-4 shrink-0" /> : null}
                {note}
              </p>
            ) : null}
            {lockNote ? (
              <p className="flex items-start gap-2 text-caption text-secondary" data-testid="finals-lock-note">
                <Lock aria-hidden="true" className="mt-px size-4 shrink-0" />
                {lockNote}
              </p>
            ) : null}
            {canEdit ? (
              <GradebookToolbar
                undoLabel={writer.undoLabel}
                redoLabel={writer.redoLabel}
                onUndo={() => void undo()}
                onRedo={() => void redo()}
                onComment={writableSelection ? () => setCommentOpen(true) : null}
                onHistory={activeRow && activeColumn ? () => setHistoryCell({ columnId: activeColumn.id, studentId: activeRow.student.id }) : null}
                labels={
                  <LabelMenu
                    labels={data.labels}
                    cellTarget={cellTarget}
                    cellsLabelled={cellsLabelled}
                    student={activeRow ? { name: activeRow.student.shortName, assigned } : null}
                    onCellLabel={(labelId) => writeField({ labelId }, labelId ? 'Позначено' : 'Знято мітку з')}
                    onStudentLabel={(labelId, assignment) => onStudentLabel(labelId, assignment)}
                  />
                }
                more={more}
                status={writer.pendingKeys.size > 0 ? 'Зберігаємо…' : null}
                range={range}
                view={view}
              />
            ) : (
              <GradebookReadActions more={more} range={range} view={view} />
            )}
            {writer.rejected ? <RejectedPanel gradebook={data} rejected={writer.rejected} onDismiss={writer.dismissRejected} /> : null}
            {narrow ? (
              <GradebookColumnList
                gradebook={data}
                columns={columns}
                students={students}
                clock={clock}
                index={selectedIndex}
                onIndexChange={(index) => setParam('col', columns[index]?.id ?? null)}
                onEditTopic={canWrite ? openTopic : undefined}
                onControlPeriod={openControlPeriod}
                writer={canWrite ? writer : undefined}
              />
            ) : (
              <GradebookGrid
                key={`${data.gradebook.id}:${filter}`}
                gradebook={data}
                columns={columns}
                students={students}
                clock={clock}
                label={`Журнал: ${data.gradebook.discipline.shortName}, ${data.gradebook.group.code}`}
                editing={canEdit ? editing : undefined}
                columnActions={columnActions}
                onSelectionChange={setSelection}
                flash={live.flash}
                remote={live.last}
                summary={summaryProps}
                finals={gridFinals}
                density={density}
                marked={marked}
                reveal={reveal}
              />
            )}
            <GradebookLegend legend={legend} shows={shows} highlights={narrow ? [] : highlights} />
          </div>
        )}
      </PageErrorScope>

      {data ? (
        <>
          <ConflictDialog gradebook={data} failed={writer.conflict} today={clock.date} onResolve={(keepMine) => void writer.resolveConflict(keepMine)} />
          <PastePreviewDialog
            open={preview !== null}
            label={preview?.label ?? ''}
            problems={preview?.problems ?? []}
            writable={preview?.changes.length ?? 0}
            onCancel={() => setPreview(null)}
            onWriteRest={() => {
              const request = preview;
              setPreview(null);
              if (request) void writer.write(request.changes, { label: request.label, source: request.source });
            }}
          />
          <CommentDialog
            key={commentOpen ? `comment:${activeEntry?.id ?? ''}` : 'comment'}
            open={commentOpen}
            target={rect && rectSize(rect) > 1 ? planLabel('Виділено', rectSize(rect)) : activeRow && activeColumn ? cellCaption(data, activeColumn.id, activeRow.student.id) : ''}
            initial={rect && rectSize(rect) === 1 ? (cellValueOf(activeEntry, snapshot?.marks ?? new Map())?.comment ?? '') : ''}
            initialPublic={Boolean(rect && rectSize(rect) === 1 && activeEntry?.commentPublic && activeEntry.comment)}
            draft={
              rect && rectSize(rect) === 1 && activeRow && activeColumn && summary && canWrite
                ? {
                    groupId: summary.group.id,
                    studentId: activeRow.student.id,
                    discipline: summary.discipline.name,
                    // лише факти клітинки, без імені: імʼя ядро підставить у готовий текст саме
                    context: [columnLabel(activeColumn), cellText(activeEntry, snapshot?.marks ?? new Map())].filter(Boolean).join(', '),
                  }
                : undefined
            }
            onClose={() => {
              setCommentOpen(false);
              refocusGrid();
            }}
            onSave={(comment, commentPublic) => {
              setCommentOpen(false);
              writeField({ comment, commentPublic }, comment ? (commentPublic ? 'Коментар для студента до' : 'Коментар до') : 'Прибрано коментар з');
              refocusGrid();
            }}
          />
          <CellHistoryDrawer
            gradebook={data}
            cell={historyCell}
            today={clock.date}
            writable={Boolean(canEdit && historyCell && data.columns.find((c) => c.id === historyCell.columnId)?.writable)}
            reason={writer.reason}
            onClose={() => setHistoryCell(null)}
          />
          {columnDialog ? (
            <ColumnDialog
              gradebook={data}
              column={columnDialog.column}
              defaultDate={activeColumn?.date ?? clock.date}
              reason={writer.reason}
              open
              onOpenChange={(open) => (open ? undefined : setColumnDialog(null))}
              onSaved={(column) => notify.success(columnDialog.column ? `Стовпець «${column.title ?? ''}» змінено` : `Додано стовпець «${column.title ?? ''}»`)}
            />
          ) : null}
          {topicFor && data.columns.some((c) => c.id === topicFor.columnId) ? (
            <LessonTopicDialog
              gradebookId={data.gradebook.id}
              column={data.columns.find((c) => c.id === topicFor.columnId) as GradebookColumnDto}
              log={data.log.find((l) => l.columnId === topicFor.columnId)}
              reason={topicFor.reason}
              onClose={() => setTopicFor(null)}
            />
          ) : null}
          {colourFor && data.columns.some((c) => c.id === colourFor.columnId) ? (
            <ColumnColourDialog
              gradebookId={data.gradebook.id}
              column={data.columns.find((c) => c.id === colourFor.columnId) as GradebookColumnDto}
              columns={data.columns}
              reason={colourFor.reason}
              onClose={() => setColourFor(null)}
            />
          ) : null}
          {controlPeriod && data.columns.some((c) => c.id === controlPeriod.columnId) ? (
            <ControlPeriodDialog
              gradebook={data}
              columnId={controlPeriod.columnId}
              studentId={controlPeriod.studentId}
              withReason={writer.withReason}
              onClose={() => setControlPeriod(null)}
            />
          ) : null}
          {scaleOpen && data.scale ? (
            <GradeScaleDialog gradebookId={data.gradebook.id} scale={data.scale} withReason={writer.withReason} onClose={() => setScaleOpen(false)} />
          ) : null}
          {finals && gradebookId && finalsDialog === 'close' ? (
            <CloseFinalsDialog gradebookId={gradebookId} finals={finals} needsReason={data.writeNeedsReason} onClose={() => setFinalsDialog(null)} />
          ) : null}
          {finals && gradebookId && finalsDialog === 'reopen' ? <ReopenFinalsDialog gradebookId={gradebookId} finals={finals} onClose={() => setFinalsDialog(null)} /> : null}
          {finals && finalsDialog === 'list' ? <FinalsSheet finals={finals} students={students} onClose={() => setFinalsDialog(null)} /> : null}
          {canEdit && coarse ? (
            <TabletCellPicker
              gradebook={data}
              columns={columns}
              students={students}
              cell={tapped}
              onClose={() => setTapped((current) => (current ? { ...current, open: false } : null))}
              writer={writer}
              onHistory={(cell) => {
                setTapped(null);
                setHistoryCell(cell);
              }}
            />
          ) : null}
          <LessonLogPanel gradebook={data} open={topicsOpen} onOpenChange={setTopicsOpen} withReason={writer.withReason} />
          <GroupGradebooksDrawer
            open={groupOpen}
            onOpenChange={setGroupOpen}
            group={data.gradebook.group}
            semesterId={data.gradebook.semesterId}
            currentId={data.gradebook.id}
          />
          <ReasonDialog key={writer.reasonRequested ? 'reason-open' : 'reason'} open={writer.reasonRequested} onSubmit={(text) => void writer.provideReason(text)} />
        </>
      ) : null}
    </div>
  );
}
