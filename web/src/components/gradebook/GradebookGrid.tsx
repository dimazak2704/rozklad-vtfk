import { useVirtualizer } from '@tanstack/react-virtual';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import type {
  ColumnColour,
  GradebookColumnDto,
  GradebookControlPeriodRef,
  GradebookDerivedDto,
  GradebookDto,
  GradebookEntryDto,
  GradebookLabelDto,
  GradebookLessonLogDto,
  GradebookMarkDto,
  GradebookStudentDto,
  GradeScale,
  Uuid,
} from '@/api/types';
import { entriesByKey, entryKey } from '@/api/gradebook';
import { Calculator, Lock } from 'lucide-react';
import { Link } from 'react-router';
import type { FinalFormulaDto, FinalStudentDto } from '@/api/finals';
import { Button, HoverDetails, Popover, PopoverContent, PopoverTrigger } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { STATUS_LABEL } from '@/components/contingent/labels';
import { cn } from '@/lib/cn';
import { isoWeekday, type KyivClock } from '@/lib/date';
import { IS_MAC, keyLabel } from '@/lib/keys';
import { weekdayShort } from '@/lib/labels';
import { CellEditor } from './CellEditor';
import { CellNote } from './CellNote';
import { ColumnDetails } from './ColumnDetails';
import { controlCell, controlCellText, controlPeriodLabel, derivedByKey, periodText, type ControlCell } from './control-period';
import {
  cellBlocker,
  completeInput,
  copyRect,
  inRect,
  markPart,
  markSuggestions,
  parseTsv,
  planClear,
  planFillDown,
  planFillRect,
  planPaste,
  planLabel,
  planValues,
  rectOf,
  rectSize,
  textAt,
  type CellRect,
  type ChangePlan,
  type GridSnapshot,
} from './editing';
import { CommentCorner, LabelBadge } from './GradebookLegend';
import {
  cellAriaLabel,
  cellScope,
  cellText,
  columnColour,
  columnLabel,
  columnTitle,
  gradeScaleOf,
  initialColumn,
  isFutureColumn,
  labelGlyph,
  lessonTopic,
  nextPosition,
  fromOrder,
  originText,
  scaleText,
  SCOPE_TEXT,
  shortDate,
  studentLabelIds,
  studentShort,
  tokenText,
  topicEditable,
  type GradeScaleRange,
  type GridPosition,
} from './grid-model';
import { SUMMARY_KEYS, SUMMARY_TEXT, summaryText, type HighlightRule, type RowStats, type SummaryKey, type SummarySort } from './row-summary';
import { enforceScale } from './scale-plan';
import { anomalyHint, finalAria, finalText } from './finals';
import { FinalExplanation } from './FinalExplanation';
import './column-colours.css';
import './gradebook-live.css';

/** Ширина стовпця й рядка в пікселях: віртуалізатор рахує точно, без вимірювання DOM. */
export const COLUMN_WIDTH = 56;
export const NAME_WIDTH = 240;
/** Планшет (< 1024 px): стовпець студентів вужчий, щоб на екрані лишалось більше пар (3-1b). */
export const TABLET_NAME_WIDTH = 160;
const TABLET_QUERY = '(max-width: 1023.98px)';
/** Закріплена підсумкова семестру (J-03): ліворуч від стовпців підсумку рядка. */
export const FINAL_COLUMN_WIDTH = 64;
const ROW_HEIGHT = 40;
/** Щільний вигляд (J-08): більше рядків на екрані, клітинки ті самі. */
const COMPACT_ROW_HEIGHT = 32;
/** Закріплені праворуч стовпці підсумку (J-08). */
export const SUMMARY_COLUMN_WIDTH = 56;
const DATE_ROW_HEIGHT = 28;
const PAIR_ROW_HEIGHT = 44;
const HEADER_HEIGHT = DATE_ROW_HEIGHT + PAIR_ROW_HEIGHT;
/** Понад стільки стовпців у DOM лише видимі (§7): семестр пар — це 80 і більше. */
export const VIRTUALIZE_AFTER = 60;
/** PageUp/PageDown, коли висоту ще не виміряно. */
const DEFAULT_PAGE_ROWS = 10;
/** Через скільки після наведення на клітинку з коментарем показати нотатку, і скільки тримати палець. */
const NOTE_HOVER_MS = 350;
const LONG_PRESS_MS = 550;
/** Палець зрушив далі — це прокрутка, а не довгий дотик. */
const LONG_PRESS_SLOP_PX = 10;

const posAttr = (position: GridPosition) => `${position.row}:${position.col}`;
const NO_LABELS: readonly Uuid[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const NO_DERIVED: ReadonlyMap<string, GradebookDerivedDto> = new Map();
const NO_MARKED: ReadonlySet<Uuid> = new Set();
const NO_RULES: readonly HighlightRule[] = [];

/** Прокрутка, за якої стовпець `col` видно біля правого краю (з одним стовпцем запасу). */
const startOffset = (clientWidth: number, col: number, rightEdge: number, nameWidth: number) =>
  clientWidth > 0 ? Math.max(0, nameWidth + (col + 2) * COLUMN_WIDTH + rightEdge - clientWidth) : 0;

interface Dictionaries {
  marks: ReadonlyMap<Uuid, GradebookMarkDto>;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
}

/** Стовпець, як його малює сітка: де стоїть, чи починає день, чи пара попереду. */
interface PlacedColumn {
  index: number;
  left: number;
  column: GradebookColumnDto;
  dayStart: boolean;
  future: boolean;
  /** Колір стовпця (заливка), null — без кольору. */
  colour: ColumnColour | null;
}

/** Що сітка просить записати: зміни одним пакетом з підписом кроку скасування. */
export interface GridWriteRequest extends ChangePlan {
  label: string;
  source: 'GRID' | 'PASTE';
}

/** Вибрана клітинка й виділення (для панелі дій над сіткою). */
export interface GridSelection {
  row: GradebookStudentDto | undefined;
  column: GradebookColumnDto | undefined;
  /** Виділений прямокутник у позиціях сітки (рядки студентів з 1); null — фокус у шапці. */
  rect: CellRect | null;
}

/** Редагування: без нього сітка лише для читання (куратор, крок W3). */
export interface GridEditing {
  /** Клітинки, що ще записуються (значення вже видно). */
  pendingKeys: ReadonlySet<string>;
  /** Клітинки, які сервер не прийняв у останній дії. */
  failedKeys: ReadonlySet<string>;
  /** Записати план; план з `problems` сторінка спершу показує людині. */
  onWrite: (request: GridWriteRequest) => void;
  /** Shift+F2 — коментар до клітинки у фокусі. */
  onComment?: () => void;
  /**
   * Дотик пальцем до клітинки (планшет, 3-1b): сторінка відкриває шторку вибору оцінки замість поля. Немає —
   * дотик лише вибирає клітинку, як клік.
   */
  onTap?: (row: GradebookStudentDto, column: GradebookColumnDto) => void;
}

/** Дії зі стовпцем з картки шапки: тема пари (D-F3) і колір стовпця. Немає дії — кнопки в картці немає. */
export interface GridColumnActions {
  onTopic?: (column: GradebookColumnDto) => void;
  onColour?: (column: GradebookColumnDto) => void;
  /** Розрахунок КП (J-01): зі шапки — studentId null, з клітинки (Enter, подвійний клік) — студент клітинки. */
  onControlPeriod?: (column: GradebookColumnDto, studentId: Uuid | null) => void;
}

/** Клітинки, які щойно змінив хтось інший (жива зміна, J-06): блимають один раз; `at` — коли прийшла зміна. */
export interface GridFlash {
  keys: ReadonlySet<string>;
  at: number;
}

/** Підсумки рядків (J-08): закріплені стовпці праворуч із сортуванням і підсвіткою за правилами. */
export interface GridSummary {
  stats: ReadonlyMap<Uuid, RowStats>;
  sort: SummarySort | null;
  onSort: (key: SummaryKey) => void;
  /** Правила, за якими підсвічено рядок (перше дає тло); немає — рядок звичайний. */
  rules: ReadonlyMap<Uuid, readonly HighlightRule[]>;
}

/** Підсумкова семестру (J-03, lane 3-1b): закріплений стовпець праворуч, пояснення в поповері. */
export interface GridFinals {
  byStudent: ReadonlyMap<Uuid, FinalStudentDto>;
  formula: FinalFormulaDto;
  scale: GradeScale;
  /** Відомість закрито: замок у шапці. */
  closed: boolean;
  /** Розклад семестрової студента для пресета EXAM («КП1 4, КП2 5»). */
  semesterOf?: (studentId: Uuid) => string;
  /** Куди веде «Змінити формулу» (є лише в того, хто може її змінити). */
  formulaHref?: string | undefined;
}

/** Студент, до якого прокрутити й чий рядок зробити активним; новий `token` — новий запит (пошук, `?student=`). */
export interface GridReveal {
  studentId: Uuid;
  token: number;
}

export type GridDensity = 'comfortable' | 'compact';

export interface GradebookGridProps {
  gradebook: GradebookDto;
  /** Стовпці й студенти вже відфільтровані за підгрупою (grid-model). */
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  /** Підпис сітки для читача екрана: «Журнал СТП, 4КІ1». */
  label: string;
  editing?: GridEditing;
  columnActions?: GridColumnActions;
  onSelectionChange?: (selection: GridSelection) => void;
  /** Щойно змінені кимось іншим клітинки: блимають (`useGradebookLive().flash`). */
  flash?: GridFlash | null;
  /** Остання чужа зміна (`useGradebookLive().last`): відкритий редактор її клітинки попереджає. */
  remote?: GridFlash | null;
  summary?: GridSummary;
  finals?: GridFinals | undefined;
  density?: GridDensity;
  /** Рядки, знайдені пошуком чи відкриті за `?student=`: підсвічені. */
  marked?: ReadonlySet<Uuid>;
  reveal?: GridReveal | null;
}

interface EditorState {
  row: number;
  col: number;
  text: string;
  /** `enter` — почали друкувати: стрілки записують і рухають; `edit` (F2, Enter) — стрілки рухають курсор. */
  mode: 'enter' | 'edit';
  highlighted: number;
  error: string | null;
  /** Виділення, з якого почали редагувати: Ctrl+Enter заповнює його. */
  fill: CellRect | null;
  /** Коли відкрили: чужа зміна цієї клітинки пізніше — попередження в редакторі. */
  since: number;
}

const EDITOR_WIDTH = 120;
const isPrintable = (event: KeyboardEvent) => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;

/**
 * Сітка журналу лише для читання (PHASE-1-JOURNAL §7, крок W3): ARIA grid з липкими стовпцем студентів і
 * двома рядками шапки (дата, пара), одна клітинка у фокусі (стрілки, Home/End, Ctrl+Home/End, PageUp/PageDown).
 * Рядок 0 — шапка пар: Enter відкриває картку пари. Понад 60 стовпців у DOM лише видимі (`@tanstack/react-virtual`),
 * клітинка у фокусі — завжди. Під сіткою — рядок про вибрану клітинку: хто, що, коментар, хто змінив.
 */
export function GradebookGrid({
  gradebook,
  columns,
  students,
  clock,
  label,
  editing,
  columnActions,
  onSelectionChange,
  flash = null,
  remote = null,
  summary,
  finals,
  density = 'comfortable',
  marked = NO_MARKED,
  reveal = null,
}: GradebookGridProps) {
  // useVirtualizer повертає функції, які компілятор React не може безпечно мемоізувати: компонент без нього
  'use no memo';
  const scrollRef = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  const scrolledToStart = useRef(false);
  const virtualize = columns.length > VIRTUALIZE_AFTER;
  const rowHeight = density === 'compact' ? COMPACT_ROW_HEIGHT : ROW_HEIGHT;
  const finalWidth = finals ? FINAL_COLUMN_WIDTH : 0;
  // закріплене праворуч: підсумкова й підсумок рядка одним блоком
  const summaryWidth = (summary ? SUMMARY_KEYS.length * SUMMARY_COLUMN_WIDTH : 0) + finalWidth;
  const nameWidth = useMediaQuery(TABLET_QUERY) ? TABLET_NAME_WIDTH : NAME_WIDTH;
  // годинник тикає щокілька секунд: сітка перемальовується, лише коли змінилась хвилина
  const today = clock.date;
  const minutes = clock.minutes;

  const dictionaries = useMemo<Dictionaries>(
    () => ({ marks: new Map(gradebook.marks.map((m) => [m.id, m])), labels: new Map(gradebook.labels.map((l) => [l.id, l])) }),
    [gradebook.marks, gradebook.labels],
  );
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const logs = useMemo(() => new Map(gradebook.log.map((log) => [log.columnId, log])), [gradebook.log]);
  const derived = useMemo(() => (gradebook.derived ? derivedByKey(gradebook.derived) : NO_DERIVED), [gradebook.derived]);
  const periodRefs = useMemo(() => new Map((gradebook.controlPeriods ?? []).map((ref) => [ref.columnId, ref])), [gradebook.controlPeriods]);
  const onControlPeriod = columnActions?.onControlPeriod;
  const placed = useMemo<PlacedColumn[]>(
    () =>
      columns.map((column, index) => ({
        index,
        left: nameWidth + index * COLUMN_WIDTH,
        column,
        dayStart: index > 0 && columns[index - 1]?.date !== column.date,
        future: isFutureColumn(column, { date: today, minutes }),
        colour: columnColour(column),
      })),
    [columns, today, minutes, nameWidth],
  );
  const labelsByStudent = useMemo(() => {
    const map = new Map<Uuid, Uuid[]>();
    for (const row of students) {
      const ids = studentLabelIds(gradebook, row.student.id, today);
      if (ids.length > 0) map.set(row.student.id, ids);
    }
    return map;
  }, [gradebook, students, today]);

  const [active, setActive] = useState<GridPosition>(() => ({ row: students.length > 0 ? 1 : 0, col: initialColumn(columns, clock) }));
  // фільтр підгрупи зменшив сітку: фокус лишається в її межах
  const current: GridPosition = {
    row: Math.min(active.row, students.length),
    col: Math.min(active.col, Math.max(0, columns.length - 1)),
  };
  /** Другий кут виділення (Shift+стрілки, протягування мишею); null — виділено лише клітинку у фокусі. */
  const [anchor, setAnchor] = useState<GridPosition | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  /** Пояснення під сіткою: чому не почали редагувати клітинку. */
  const [notice, setNotice] = useState<string | null>(null);
  const dragging = useRef(false);
  const closingEditor = useRef(false);

  // ── нотатка з коментарем (як у Sheets): наведення, фокус на клітинці або довгий дотик ──
  const noteId = useId();
  /** Клітинка під мишею, до якої вже показано нотатку. */
  const [hoverNote, setHoverNote] = useState<GridPosition | null>(null);
  /** Нотатка, відкрита довгим дотиком: тримається, доки її не закриють. */
  const [touchNote, setTouchNote] = useState<GridPosition | null>(null);
  /** Нотатку фокуса закрили Esc: не показувати її знову, поки фокус на тій самій клітинці. */
  const [dismissedNote, setDismissedNote] = useState<string | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const press = useRef<{ timer: number | undefined; x: number; y: number; fired: boolean; moved: boolean }>({ timer: undefined, x: 0, y: 0, fired: false, moved: false });
  useEffect(
    () => () => {
      window.clearTimeout(hoverTimer.current);
      window.clearTimeout(press.current.timer);
    },
    [],
  );
  /** Клітинка студента з коментарем на цій позиції (у межах підгрупи), інакше undefined. */
  const commentAt = (position: GridPosition): GradebookEntryDto | undefined => {
    const row = position.row > 0 ? students[position.row - 1] : undefined;
    const column = columns[position.col];
    if (!row || !column || cellScope(row, column) !== 'ok') return undefined;
    const entry = entries.get(entryKey(column.id, row.student.id));
    return entry?.comment ? entry : undefined;
  };

  const rect: CellRect | null =
    current.row === 0
      ? null
      : rectOf({
          anchor: anchor ? { row: Math.max(1, Math.min(anchor.row, students.length)), col: Math.min(anchor.col, Math.max(0, columns.length - 1)) } : current,
          focus: current,
        });
  const snapshot = useMemo<GridSnapshot>(() => ({ columns, students, entries, marks: dictionaries.marks }), [columns, students, entries, dictionaries.marks]);
  const scale = useMemo<GradeScaleRange | null>(
    () => gradeScaleOf({ scale: gradebook.scale, gradebook: gradebook.gradebook }),
    [gradebook.scale, gradebook.gradebook],
  );
  const marksList = useMemo(() => [...dictionaries.marks.values()], [dictionaries.marks]);

  // панель дій над сіткою знає, що вибрано
  const rectKey = rect ? `${rect.top}:${rect.left}:${rect.bottom}:${rect.right}` : '';
  const selectedRow = current.row > 0 ? students[current.row - 1] : undefined;
  const selectedColumn = columns[current.col];
  useEffect(() => {
    if (!onSelectionChange) return;
    const [top, left, bottom, right] = rectKey.split(':').map(Number);
    onSelectionChange({
      row: selectedRow,
      column: selectedColumn,
      rect: rectKey ? { top: top as number, left: left as number, bottom: bottom as number, right: right as number } : null,
    });
  }, [rectKey, selectedRow, selectedColumn, onSelectionChange]);

  // спершу видно останню пару, що вже почалася: туди викладач і дивиться
  const [startCol] = useState(() => initialColumn(columns, clock));

  // компонент уже поза компілятором ('use no memo' вище), тож попередження про бібліотеку тут нічого не змінює
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    // без віртуалізації віртуалізатор вимкнено: інакше він при підключенні прокручує сітку до 0
    enabled: virtualize,
    count: virtualize ? columns.length : 0,
    horizontal: true,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => COLUMN_WIDTH,
    paddingStart: nameWidth,
    overscan: 6,
  });
  const virtualItems = virtualizer.getVirtualItems();
  // клітинка у фокусі в DOM завжди, навіть якщо прокрутили далеко: інакше Tab не знайде, куди повернутись.
  // Додається лише тоді, коли її немає у видимому діапазоні, щоб рух фокусу не перемальовував усі рядки
  const pinned = virtualize && !virtualItems.some((item) => item.index === current.col) ? current.col : -1;
  const visible = useMemo(() => {
    if (!virtualize) return placed;
    const indexes = virtualItems.map((item) => item.index);
    if (pinned >= 0) indexes.push(pinned);
    return indexes
      .sort((a, b) => a - b)
      .flatMap((index) => {
        const item = placed[index];
        return item ? [item] : [];
      });
  }, [virtualize, virtualItems, placed, pinned]);

  // прокрутка до стартового стовпця лише при відкритті: у наступному кадрі, коли віртуалізатор уже підключився
  // (при підключенні він ставить свою позицію) і сітка має ширину (сторінку можуть показати не в першому кадрі)
  useEffect(() => {
    let frame = 0;
    let attempts = 0;
    const apply = () => {
      const element = scrollRef.current;
      if (scrolledToStart.current || !element) return;
      if (element.clientWidth === 0) {
        attempts += 1;
        if (attempts < 60) frame = requestAnimationFrame(apply);
        return;
      }
      scrolledToStart.current = true;
      const offset = startOffset(element.clientWidth, startCol, summaryWidth, nameWidth);
      // віртуалізатор тримає власну позицію прокрутки: з ним — через нього
      if (virtualize) virtualizer.scrollToOffset(offset);
      else element.scrollLeft = offset;
    };
    frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [startCol, virtualize, virtualizer, summaryWidth, nameWidth]);

  // пошук і `?student=`: рядок студента стає активним і прокручується в середину, фокус лишається, де був
  const revealToken = reveal?.token ?? 0;
  const revealId = reveal?.studentId ?? null;
  useEffect(() => {
    if (!revealId) return;
    const index = students.findIndex((row) => row.student.id === revealId);
    const element = scrollRef.current;
    if (index < 0 || !element) return;
    setAnchor(null);
    setActive((previous) => ({ row: index + 1, col: previous.col }));
    const top = HEADER_HEIGHT + index * rowHeight;
    element.scrollTop = Math.max(0, top - Math.max(HEADER_HEIGHT, (element.clientHeight - rowHeight) / 2));
    // рядок і стовпці підсумку не змінюються: лише токен запиту
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken, revealId]);

  useLayoutEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    scrollRef.current?.querySelector<HTMLElement>(`[data-pos="${posAttr(current)}"]`)?.focus();
  });

  const pageRows = () => {
    const height = scrollRef.current?.clientHeight ?? 0;
    return height > HEADER_HEIGHT ? Math.max(1, Math.floor((height - HEADER_HEIGHT) / rowHeight) - 1) : DEFAULT_PAGE_ROWS;
  };

  const moveTo = (next: GridPosition, extend = false) => {
    if (extend) setAnchor((previous) => previous ?? current);
    else setAnchor(null);
    setDismissedNote(null);
    focusPending.current = true;
    setActive(next);
  };

  const write = (raw: ChangePlan, label: string, source: 'GRID' | 'PASTE') => {
    // оцінка поза шкалою журналу не йде на сервер: вона серед перешкод у попередньому перегляді
    const plan = enforceScale(raw, snapshot, scale);
    if (!editing || (plan.changes.length === 0 && plan.problems.length === 0)) return;
    editing.onWrite({ ...plan, label, source });
  };

  const startEditing = (text: string, mode: EditorState['mode'], at: GridPosition = current) => {
    if (!editing || at.row === 0) return;
    const row = students[at.row - 1];
    const column = columns[at.col];
    if (!row || !column) return;
    const blocker = cellBlocker(row, column);
    if (blocker) {
      setNotice(blocker);
      return;
    }
    setNotice(null);
    // виділення лишається: Ctrl+Enter запише набране в усі його клітинки
    setEditor({ row: at.row, col: at.col, text, mode, highlighted: 0, error: null, fill: rect && rectSize(rect) > 1 ? rect : null, since: Date.now() });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // клавіші з картки пари (вона в порталі, але подія спливає крізь React) і з редактора сітку не рухають;
    // ⌘ на Mac — як Ctrl деінде (⌘D заповнює, як у Sheets), а клавіша Win на Windows сітку не стосується
    if (!target.dataset.pos || (event.metaKey && !IS_MAC)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape' && (shownNote !== null || touchNote !== null)) {
      event.preventDefault();
      setHoverNote(null);
      setTouchNote(null);
      setDismissedNote(posAttr(current));
      return;
    }
    const onCell = current.row > 0;
    // клітинка КП: Enter чи F2 відкриває розрахунок студента (і для перегляду), а не редактор
    const kpColumn = onCell ? columns[current.col] : undefined;
    const kpRow = onCell ? students[current.row - 1] : undefined;
    if (kpColumn?.kind === 'CONTROL_PERIOD' && kpRow && onControlPeriod && !mod && !event.altKey && (event.key === 'Enter' || (event.key === 'F2' && !event.shiftKey))) {
      event.preventDefault();
      onControlPeriod(kpColumn, kpRow.student.id);
      return;
    }
    if (editing && onCell && !event.altKey) {
      if (isPrintable(event)) {
        event.preventDefault();
        startEditing(event.key, 'enter');
        return;
      }
      if (!mod && (event.key === 'Enter' || (event.key === 'F2' && !event.shiftKey))) {
        event.preventDefault();
        startEditing(textAt(snapshot, current.row, current.col), 'edit');
        return;
      }
      if (event.key === 'F2' && event.shiftKey) {
        event.preventDefault();
        editing.onComment?.();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !mod && rect) {
        event.preventDefault();
        const plan = planClear(snapshot, rect);
        write(plan, planLabel('Очищено', plan.changes.length), 'GRID');
        return;
      }
      if (mod && (event.code === 'KeyD' || event.key.toLowerCase() === 'd') && rect) {
        event.preventDefault();
        const plan = planFillDown(snapshot, rect);
        write(plan, planLabel('Заповнено вниз', plan.changes.length), 'GRID');
        return;
      }
    }
    if (event.key === 'Escape' && anchor) {
      event.preventDefault();
      setAnchor(null);
      return;
    }
    if (event.altKey) return;
    const next = nextPosition(current, event.key, { rows: students.length, cols: columns.length, page: pageRows() }, mod);
    if (!next) return;
    event.preventDefault();
    setNotice(null);
    // Shift+стрілки виділяють лише клітинки студентів: шапку не захоплюють
    moveTo(next, event.shiftKey && onCell && next.row > 0);
  };

  const closeEditor = (move: GridPosition | null) => {
    closingEditor.current = true;
    setEditor(null);
    setAnchor(null);
    focusPending.current = true;
    setActive((previous) => move ?? { ...previous });
    queueMicrotask(() => {
      closingEditor.current = false;
    });
  };

  /**
   * Записати текст редактора; помилка лишає редактор відкритим і повертається (null — записано). `fill` — у все
   * виділення (Ctrl+Enter). `complete` — дописати виділену підказку позначки (Enter, Tab, стрілки; не клік повз).
   */
  const commitEditor = (move: GridPosition | null, fill: CellRect | null = null, complete = true): string | null => {
    if (!editor) return null;
    const suggestions = complete ? markSuggestions(editor.text, marksList) : [];
    const picked = suggestions[Math.min(editor.highlighted, suggestions.length - 1)];
    // «55» у 5-бальному: Enter, Tab і стрілки ставлять підказану оцінку (поза шкалою записати й так не можна)
    const likely = complete && !picked ? anomalyHint(editor.text, scale) : null;
    const text = picked ? completeInput(editor.text, picked) : likely !== null ? String(likely) : editor.text;
    const plan = enforceScale(fill ? planFillRect(snapshot, fill, text) : planValues(snapshot, [{ row: editor.row, col: editor.col, text }]), snapshot, scale);
    const own = plan.problems.find((problem) => problem.row === editor.row && problem.col === editor.col);
    if (own) {
      setEditor({ ...editor, text, error: own.reason });
      return own.reason;
    }
    const row = students[editor.row - 1];
    const column = columns[editor.col];
    const label = fill
      ? planLabel('Заповнено', plan.changes.length)
      : row && column
        ? `${row.student.shortName}, ${columnLabel(column)}: ${text.trim() || 'очищено'}`
        : 'Змінено клітинку';
    write(plan, label, 'GRID');
    closeEditor(move);
    return null;
  };

  const onEditorKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!editor) return;
    event.stopPropagation();
    const suggestions = markSuggestions(editor.text, marksList);
    const bounds = { rows: students.length, cols: columns.length, page: pageRows() };
    const at = { row: editor.row, col: editor.col };
    const clampRow = (row: number) => Math.max(1, Math.min(students.length, row));
    const clampCol = (col: number) => Math.max(0, Math.min(columns.length - 1, col));
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        closeEditor(null);
        return;
      case 'Enter':
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) {
          commitEditor(null, editor.fill);
          return;
        }
        commitEditor({ row: clampRow(at.row + (event.shiftKey ? -1 : 1)), col: at.col });
        return;
      case 'Tab':
        event.preventDefault();
        commitEditor({ row: at.row, col: clampCol(at.col + (event.shiftKey ? -1 : 1)) });
        return;
      case 'F2':
        event.preventDefault();
        setEditor({ ...editor, mode: editor.mode === 'enter' ? 'edit' : 'enter' });
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        // як у таблицях: «н ↓» записує й іде вниз, коли набране — уже позначка (точний збіг чи одна підказка);
        // список підказок гортається, лише коли вибір ще неоднозначний
        const typed = markPart(editor.text)?.toLocaleLowerCase('uk');
        const settled = suggestions.length === 1 || suggestions[0]?.code.toLocaleLowerCase('uk') === typed;
        if (suggestions.length > 0 && !(editor.mode === 'enter' && settled && editor.highlighted === 0)) {
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : -1;
          setEditor({ ...editor, highlighted: (editor.highlighted + step + suggestions.length) % suggestions.length });
          return;
        }
        if (editor.mode === 'enter') {
          event.preventDefault();
          const next = nextPosition(at, event.key, bounds) ?? at;
          commitEditor({ row: clampRow(next.row), col: next.col });
        }
        return;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
        if (editor.mode === 'enter') {
          event.preventDefault();
          commitEditor(nextPosition(at, event.key, bounds) ?? at);
        }
        return;
      default:
    }
  };

  // протягування мишею: натиснули на клітинці — кут виділення, повели — другий кут
  const positionOf = (element: EventTarget | null): GridPosition | null => {
    const cell = element instanceof Element ? element.closest<HTMLElement>('[role="gridcell"][data-pos]') : null;
    if (!cell) return null;
    const [row, col] = (cell.dataset.pos ?? '').split(':').map(Number);
    return row === undefined || col === undefined || Number.isNaN(row) || Number.isNaN(col) ? null : { row, col };
  };
  const onMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || editor) return;
    const position = positionOf(event.target);
    if (!position) return;
    setNotice(null);
    if (event.shiftKey && current.row > 0) {
      event.preventDefault();
      setAnchor((previous) => previous ?? current);
      focusPending.current = true;
      setActive(position);
      return;
    }
    setAnchor(position);
    dragging.current = true;
  };
  const onMouseOver = (event: ReactMouseEvent<HTMLDivElement>) => {
    trackHoverNote(positionOf(event.target));
    if (!dragging.current) return;
    if ((event.buttons & 1) === 0) {
      dragging.current = false;
      return;
    }
    const position = positionOf(event.target);
    if (!position || (position.row === current.row && position.col === current.col)) return;
    focusPending.current = true;
    setActive(position);
  };
  /** Клітинка з коментарем під мишею: нотатка через мить; з іншої клітинки — ховається. */
  const trackHoverNote = (position: GridPosition | null) => {
    const commented = position && commentAt(position) ? position : null;
    if (commented && hoverNote && commented.row === hoverNote.row && commented.col === hoverNote.col) return;
    window.clearTimeout(hoverTimer.current);
    if (hoverNote) setHoverNote(null);
    if (!commented || dragging.current) return;
    hoverTimer.current = window.setTimeout(() => setHoverNote(commented), NOTE_HOVER_MS);
  };
  const onMouseLeave = () => {
    window.clearTimeout(hoverTimer.current);
    setHoverNote(null);
  };

  // довгий дотик на планшеті (Shift+F2 там немає): нотатка закріплюється з кнопкою «Змінити коментар»
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    window.clearTimeout(press.current.timer);
    const position = positionOf(event.target);
    if (touchNote && (!position || position.row !== touchNote.row || position.col !== touchNote.col)) setTouchNote(null);
    press.current = { timer: undefined, x: event.clientX, y: event.clientY, fired: false, moved: false };
    if (!position || !commentAt(position)) return;
    press.current.timer = window.setTimeout(() => {
      press.current.fired = true;
      setTouchNote(position);
      focusPending.current = true;
      setAnchor(null);
      setActive(position);
    }, LONG_PRESS_MS);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > LONG_PRESS_SLOP_PX) {
      press.current.moved = true;
      window.clearTimeout(press.current.timer);
      press.current.timer = undefined;
    }
  };
  // дотик без руху й без довгого натискання (планшет): шторка вибору оцінки, КП — його розрахунок
  const onTap = editing?.onTap;
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const tap = event.pointerType === 'touch' && !press.current.fired && !press.current.moved;
    onPointerEnd();
    if (!tap || !onTap || editor) return;
    const position = positionOf(event.target);
    if (!position || position.row === 0) return;
    const row = students[position.row - 1];
    const column = columns[position.col];
    if (!row || !column) return;
    if (column.kind === 'CONTROL_PERIOD') {
      onControlPeriod?.(column, row.student.id);
      return;
    }
    const blocker = cellBlocker(row, column);
    if (blocker) {
      setNotice(blocker);
      return;
    }
    setNotice(null);
    onTap(row, column);
  };
  const onPointerEnd = () => {
    window.clearTimeout(press.current.timer);
    press.current.timer = undefined;
  };
  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    // Android відкриває меню на довгий дотик: після нотатки воно не потрібне
    if (press.current.fired) event.preventDefault();
  };

  // подвійний клік — редагувати клітинку, як у таблицях (курсор у кінці тексту)
  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (editor) return;
    const position = positionOf(event.target);
    if (!position || position.row === 0) return;
    const column = columns[position.col];
    const row = students[position.row - 1];
    if (column?.kind === 'CONTROL_PERIOD' && row && onControlPeriod) {
      event.preventDefault();
      onControlPeriod(column, row.student.id);
      return;
    }
    if (!editing) return;
    event.preventDefault();
    setAnchor(null);
    setActive(position);
    startEditing(textAt(snapshot, position.row, position.col), 'edit', position);
  };

  useEffect(() => {
    const stop = () => {
      dragging.current = false;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);

  // буфер обміну: подія йде на документ (фокус на клітинці, а не в полі), тож слухаємо там, поки фокус у сітці
  const latest = useRef({ snapshot, rect, editor, write });
  useLayoutEffect(() => {
    latest.current = { snapshot, rect, editor, write };
  });
  const editable = Boolean(editing);
  useEffect(() => {
    const inGrid = () => {
      const cell = document.activeElement;
      return cell instanceof HTMLElement && cell.getAttribute('role') === 'gridcell' && scrollRef.current?.contains(cell) === true;
    };
    const copy = (event: ClipboardEvent, cut: boolean) => {
      const { rect: range, snapshot: grid, editor: open, write: save } = latest.current;
      if (open || !range || !inGrid() || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', copyRect(grid, range));
      if (cut && editable) {
        const plan = planClear(grid, range);
        save(plan, planLabel('Вирізано', plan.changes.length), 'GRID');
      }
    };
    const onCopy = (event: ClipboardEvent) => copy(event, false);
    const onCut = (event: ClipboardEvent) => copy(event, true);
    const onPaste = (event: ClipboardEvent) => {
      const { rect: range, snapshot: grid, editor: open, write: save } = latest.current;
      if (open || !range || !editable || !inGrid() || !event.clipboardData) return;
      event.preventDefault();
      const plan = planPaste(grid, range, parseTsv(event.clipboardData.getData('text/plain')));
      save(plan, planLabel('Вставлено', plan.changes.length), 'PASTE');
      // вставлене стає виділенням, як у таблицях
      setAnchor({ row: plan.rect.top, col: plan.rect.left });
      focusPending.current = true;
      setActive({ row: plan.rect.bottom, col: plan.rect.right });
    };
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, [editable]);

  const onCellFocus = useCallback((position: GridPosition) => {
    setActive((previous) => (previous.row === position.row && previous.col === position.col ? previous : position));
  }, []);

  const activeColumn = columns[current.col];
  const activeRow = current.row > 0 ? students[current.row - 1] : undefined;
  const multi = rect !== null && rectSize(rect) > 1;
  const editorRow = editor ? students[editor.row - 1] : undefined;
  const editorColumn = editor ? columns[editor.col] : undefined;
  // клітинку, поки редактор відкритий, змінив хтось інший: сказати, що там тепер (Enter — записати своє)
  const editorKey = editorRow && editorColumn ? entryKey(editorColumn.id, editorRow.student.id) : '';
  const editorConflict =
    editor && remote && remote.at >= editor.since && remote.keys.has(editorKey)
      ? `${entries.get(editorKey)?.updatedBy ? `${entries.get(editorKey)?.updatedBy as string} щойно змінив` : 'Щойно змінено'}: тепер «${textAt(snapshot, editor.row, editor.col) || 'порожньо'}». Enter — записати своє, Esc — лишити.`
      : null;
  const totalWidth = nameWidth + columns.length * COLUMN_WIDTH + summaryWidth;
  const editorAnomaly = editor ? anomalyHint(editor.text, scale) : null;
  const finalIndex = columns.length + 2;
  const summaryIndex = finalIndex + (finals ? 1 : 0);

  // нотатка: закріплена дотиком, під мишею, або на клітинці у фокусі (клавіатура), поки редактор закрито
  const focusNote =
    gridFocused && current.row > 0 && !multi && dismissedNote !== posAttr(current) && commentAt(current) ? current : null;
  const shownNote = editor ? null : (touchNote ?? hoverNote ?? focusNote);
  const noteEntry = shownNote ? commentAt(shownNote) : undefined;
  const noteRow = shownNote ? students[shownNote.row - 1] : undefined;
  const noteColumn = shownNote ? columns[shownNote.col] : undefined;
  const notePos = shownNote ? posAttr(shownNote) : '';
  const noteViewport = useCallback(() => scrollRef.current, []);
  const noteAnchor = useCallback(() => (notePos ? (scrollRef.current?.querySelector<HTMLElement>(`[data-pos="${notePos}"]`) ?? null) : null), [notePos]);
  // змінити можна лише коментар клітинки у фокусі (Shift+F2 і діалог працюють з виділенням)
  const noteOnCurrent = shownNote !== null && shownNote.row === current.row && shownNote.col === current.col;
  const noteEditable = Boolean(editing?.onComment && noteOnCurrent && noteRow && noteColumn && cellBlocker(noteRow, noteColumn) === null);

  // рамка активної клітинки й виділення поверх сітки: видно завжди, не лише з клавіатури (як у таблицях)
  const frame = current.row > 0 && activeColumn && !editor ? { left: nameWidth + current.col * COLUMN_WIDTH, top: HEADER_HEIGHT + (current.row - 1) * rowHeight } : null;

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={scrollRef}
        role="grid"
        aria-label={label}
        aria-readonly={editing && columns.some((column) => column.writable) ? undefined : 'true'}
        aria-multiselectable={editing ? 'true' : undefined}
        aria-rowcount={students.length + 2}
        aria-colcount={columns.length + 1 + (finals ? 1 : 0) + (summary ? SUMMARY_KEYS.length : 0)}
        data-readonly={editing ? undefined : 'true'}
        data-density={density}
        onKeyDown={onKeyDown}
        onMouseDown={onMouseDown}
        onMouseOver={onMouseOver}
        onMouseLeave={onMouseLeave}
        onDoubleClick={onDoubleClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerEnd}
        onContextMenu={onContextMenu}
        onFocus={() => setGridFocused(true)}
        onBlur={(event) => {
          if (!scrollRef.current?.contains(event.relatedTarget)) setGridFocused(false);
        }}
        className="gb-grid-height relative min-h-64 overflow-auto overscroll-x-contain rounded-panel border border-default bg-surface"
        style={{ scrollPaddingTop: HEADER_HEIGHT, scrollPaddingLeft: nameWidth, scrollPaddingRight: summaryWidth }}
      >
        <div className="relative" style={{ width: totalWidth }}>
          <div role="rowgroup" className="sticky top-0 z-20 bg-surface">
            <div role="row" aria-rowindex={1} className="relative flex" style={{ height: DATE_ROW_HEIGHT }}>
              <div role="columnheader" aria-colindex={1} className="sticky left-0 z-10 shrink-0 bg-surface" style={{ width: nameWidth }}>
                <span className="sr-only">Дата</span>
              </div>
              {visible.map((item, position) => (
                <DateHeader key={item.column.id} item={item} labelled={position === 0 || item.dayStart} />
              ))}
              {summary || finals ? (
                <div
                  aria-hidden="true"
                  className={cn('sticky right-0 z-10 ms-auto flex shrink-0 items-end bg-surface pb-0.5 text-meta text-secondary', finals ? 'border-s-2 border-strong' : 'border-s border-separator')}
                  style={{ width: summaryWidth }}
                >
                  {finals ? (
                    <span className="flex justify-center" style={{ width: finalWidth }}>
                      Семестр
                    </span>
                  ) : null}
                  {summary ? <span className="flex-1 text-center">Підсумок</span> : null}
                </div>
              ) : null}
            </div>
            <div role="row" aria-rowindex={2} className="relative flex border-b border-default" style={{ height: PAIR_ROW_HEIGHT }}>
              <div
                role="columnheader"
                aria-colindex={1}
                className="sticky left-0 z-10 flex shrink-0 items-end border-e border-separator bg-surface px-3 pb-2 text-caption font-[650] text-secondary"
                style={{ width: nameWidth }}
              >
                Студент
              </div>
              {visible.map((item) => (
                <PairHeader
                  key={item.column.id}
                  item={item}
                  periodRef={periodRefs.get(item.column.id)}
                  onControlPeriod={onControlPeriod}
                  log={logs.get(item.column.id)}
                  labels={dictionaries.labels}
                  active={current.row === 0 && current.col === item.index}
                  highlighted={current.col === item.index}
                  onFocus={onCellFocus}
                  onTopic={columnActions?.onTopic && topicEditable(item.column) ? columnActions.onTopic : undefined}
                  onColour={columnActions?.onColour}
                />
              ))}
              {summary || finals ? (
                <PinnedRight finals={Boolean(finals)}>
                  {finals ? <FinalHeader index={finalIndex} closed={finals.closed} /> : null}
                  {summary ? <SummaryHeaders firstIndex={summaryIndex} sort={summary.sort} onSort={summary.onSort} /> : null}
                </PinnedRight>
              ) : null}
            </div>
          </div>
          <div role="rowgroup">
            {students.map((row, index) => (
              <StudentRow
                key={row.student.id}
                row={row}
                rowNumber={index + 1}
                visible={visible}
                entries={entries}
                derived={derived}
                flash={flash}
                dictionaries={dictionaries}
                studentLabels={labelsByStudent.get(row.student.id) ?? NO_LABELS}
                activeCol={current.row === index + 1 ? current.col : -1}
                selectedFrom={multi && rect && inRect(rect, index + 1, rect.left) ? rect.left : -1}
                selectedTo={multi && rect && inRect(rect, index + 1, rect.left) ? rect.right : -1}
                pendingKeys={editing?.pendingKeys ?? NO_KEYS}
                failedKeys={editing?.failedKeys ?? NO_KEYS}
                editable={Boolean(editing)}
                onFocus={onCellFocus}
                height={rowHeight}
                stats={summary ? summary.stats.get(row.student.id) : undefined}
                summaryIndex={summaryIndex}
                finals={finals}
                final={finals?.byStudent.get(row.student.id)}
                finalIndex={finalIndex}
                nameWidth={nameWidth}
                rules={summary?.rules.get(row.student.id) ?? NO_RULES}
                marked={marked.has(row.student.id)}
              />
            ))}
          </div>
          {frame && multi && rect ? (
            <div
              aria-hidden="true"
              data-testid="selection-range"
              className="pointer-events-none absolute z-[5] border border-accent"
              style={{
                left: nameWidth + rect.left * COLUMN_WIDTH,
                top: HEADER_HEIGHT + (rect.top - 1) * rowHeight,
                width: (rect.right - rect.left + 1) * COLUMN_WIDTH,
                height: (rect.bottom - rect.top + 1) * rowHeight,
              }}
            />
          ) : null}
          {frame ? (
            <div
              aria-hidden="true"
              data-testid="active-cell-frame"
              className={cn('pointer-events-none absolute z-[5] rounded-[3px] border-2', editing ? 'border-accent' : 'border-strong')}
              style={{ left: frame.left, top: frame.top, width: COLUMN_WIDTH, height: rowHeight }}
            />
          ) : null}
          {editor && editorRow && editorColumn ? (
            <CellEditor
              label={`${studentShort(editorRow.student)}, ${columnLabel(editorColumn)}`}
              value={editor.text}
              onChange={(text) => setEditor({ ...editor, text, highlighted: 0, error: null })}
              onKeyDown={onEditorKeyDown}
              onBlur={() => {
                if (closingEditor.current) return;
                // вікно втратило фокус (Alt+Tab): недописане не записуємо, редактор чекає повернення
                if (!document.hasFocus()) return;
                // клік повз редактор записує набране як є (без дописування підказки); помилку видно під сіткою
                const problem = commitEditor(null, null, false);
                if (problem !== null) {
                  setNotice(`Не записано «${editor.text.trim()}»: ${problem}`);
                  closeEditor(null);
                }
              }}
              suggestions={markSuggestions(editor.text, marksList)}
              highlighted={editor.highlighted}
              onPick={(mark) => setEditor({ ...editor, text: completeInput(editor.text, mark), highlighted: 0, error: null })}
              error={editor.error}
              hint={scale ? `Оцінка ${scaleText(scale)} або позначка` : null}
              anomaly={
                editorAnomaly !== null
                  ? { suggestion: editorAnomaly, onAccept: () => setEditor({ ...editor, text: String(editorAnomaly), highlighted: 0, error: null }) }
                  : null
              }
              conflict={editorConflict}
              style={{
                left: nameWidth + editor.col * COLUMN_WIDTH,
                top: HEADER_HEIGHT + (editor.row - 1) * rowHeight,
                width: Math.max(COLUMN_WIDTH, EDITOR_WIDTH),
                height: rowHeight,
              }}
            />
          ) : null}
        </div>
      </div>
      <ActiveCellLine
        row={activeRow}
        column={activeColumn}
        entries={entries}
        derived={derived}
        periodRef={activeColumn ? periodRefs.get(activeColumn.id) : undefined}
        dictionaries={dictionaries}
        log={activeColumn ? logs.get(activeColumn.id) : undefined}
        editable={Boolean(editing)}
        selected={multi && rect ? rectSize(rect) : 0}
        notice={notice}
      />
      {shownNote && noteEntry && noteRow && noteColumn ? (
        <CellNote
          key={notePos}
          id={noteId}
          getAnchor={noteAnchor}
          getViewport={noteViewport}
          entry={noteEntry}
          cell={`${studentShort(noteRow.student)}, ${columnLabel(noteColumn)}`}
          today={today}
          pinned={touchNote !== null}
          onEdit={
            noteEditable
              ? () => {
                  setTouchNote(null);
                  setHoverNote(null);
                  editing?.onComment?.();
                }
              : null
          }
          onClose={() => setTouchNote(null)}
        />
      ) : null}
    </div>
  );
}

const DateHeader = memo(function DateHeader({ item, labelled }: { item: PlacedColumn; labelled: boolean }) {
  const { column } = item;
  return (
    <div
      role="columnheader"
      aria-colindex={item.index + 2}
      data-colour={item.colour ?? undefined}
      className={cn(
        'absolute top-0 bottom-0 flex items-end justify-center pb-0.5 text-meta figures whitespace-nowrap',
        item.dayStart && 'border-s border-separator',
        item.colour && 'gb-tint-head',
        item.future ? 'text-muted' : 'text-secondary',
      )}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      {item.colour ? <span aria-hidden="true" className="gb-tint-mark absolute inset-x-0 top-0 h-[3px]" /> : null}
      {labelled ? (
        <span title={`${weekdayShort(isoWeekday(column.date))}, ${shortDate(column.date)}`}>{shortDate(column.date)}</span>
      ) : (
        <span className="sr-only">{shortDate(column.date)}</span>
      )}
    </div>
  );
});

interface PairHeaderProps {
  item: PlacedColumn;
  /** КП з календаря (номер, межі); лише для CONTROL_PERIOD. */
  periodRef?: GradebookControlPeriodRef | undefined;
  onControlPeriod?: ((column: GradebookColumnDto, studentId: Uuid | null) => void) | undefined;
  log: GradebookLessonLogDto | undefined;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
  active: boolean;
  highlighted: boolean;
  onFocus: (position: GridPosition) => void;
  onTopic?: ((column: GradebookColumnDto) => void) | undefined;
  onColour?: ((column: GradebookColumnDto) => void) | undefined;
}

/** Шапка стовпця: номер пари (чи назва власного стовпця); картка з деталями — наведенням або Enter. */
const PairHeader = memo(function PairHeader({ item, periodRef, onControlPeriod, log, labels, active, highlighted, onFocus, onTopic, onColour }: PairHeaderProps) {
  const { column, future, colour } = item;
  const kp = column.kind === 'CONTROL_PERIOD';
  const kpLabel = kp ? controlPeriodLabel(column, periodRef) : null;
  const topic = lessonTopic(log);
  const orphaned = column.state === 'ORPHANED';
  const changed = fromOrder(column) && !orphaned;
  const label = column.labelId ? labels.get(column.labelId) : undefined;
  const position = { row: 0, col: item.index };
  const states = [orphaned ? 'пари вже немає' : null, future ? 'пара ще попереду' : null, changed ? originText(column)?.toLowerCase() : null]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      role="columnheader"
      aria-colindex={item.index + 2}
      data-colour={colour ?? undefined}
      data-kind={kp ? 'control-period' : undefined}
      className={cn('absolute top-0 bottom-0 p-0.5', kp ? 'border-s-2 border-strong' : item.dayStart && 'border-s border-separator', colour ? 'gb-tint-head' : kp && 'bg-sunken')}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      <HoverDetails
        label={kpLabel ?? columnTitle(column)}
        content={
          kp ? (
            <ControlPeriodHeaderDetails column={column} periodRef={periodRef} onOpen={onControlPeriod ? () => onControlPeriod(column, null) : undefined} />
          ) : (
          <ColumnDetails
            column={column}
            future={future}
            log={log}
            labels={labels}
            onEditTopic={onTopic ? () => onTopic(column) : undefined}
            onEditColour={onColour ? () => onColour(column) : undefined}
          />
          )
        }
      >
        <button
          type="button"
          data-pos={posAttr(position)}
          data-topic={topic ? 'true' : undefined}
          tabIndex={active ? 0 : -1}
          aria-label={
            kpLabel
              ? `${kpLabel}${periodRef ? `, ${periodText(periodRef.startsOn, periodRef.endsOn)}` : ''}: середнє оцінок періоду`
              : `${columnLabel(column)}${states ? `: ${states}` : ''}${topic ? `; тема: ${topic}` : ''}`
          }
          onFocus={() => onFocus(position)}
          className={cn(
            'relative flex size-full flex-col items-center justify-center rounded-[6px] leading-none outline-none',
            'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
            orphaned && 'hatch text-secondary',
            changed && 'bg-change-subtle text-change',
            // вибраний стовпець — як підсвічена літера стовпця в таблицях: тло вибраного й акцентна риска знизу
            !orphaned && !changed && (highlighted ? (colour ? 'font-[700]' : 'bg-selected') : !colour && 'hover-fine:bg-hover'),
            future ? 'text-muted' : !changed && !orphaned && (highlighted ? 'text-accent' : 'text-primary'),
          )}
        >
          {colour ? <span aria-hidden="true" className="gb-tint-mark absolute inset-x-0 top-0 h-[3px] rounded-t-[6px]" /> : null}
          {label ? (
            <span aria-hidden="true" className={cn('absolute inset-x-2 top-1 h-0.5 rounded-full bg-current', tokenText(label.colorToken))} />
          ) : null}
          {highlighted ? <span aria-hidden="true" data-testid="column-highlight" className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-accent" /> : null}
          {kpLabel ? (
            <>
              <span className="text-ui font-[750]">{kpLabel}</span>
            </>
          ) : column.kind === 'LESSON' ? (
            <>
              <span className="text-ui font-[650] figures">{column.pair}</span>
              {column.subgroupNumber > 0 ? <span className="mt-0.5 text-meta">пг{column.subgroupNumber}</span> : null}
            </>
          ) : (
            <span className="max-w-full truncate px-0.5 text-meta font-[700]">{column.shortTitle ?? column.title}</span>
          )}
        </button>
      </HoverDetails>
    </div>
  );
});

interface StudentRowProps {
  row: GradebookStudentDto;
  rowNumber: number;
  visible: readonly PlacedColumn[];
  entries: ReadonlyMap<string, GradebookEntryDto>;
  derived: ReadonlyMap<string, GradebookDerivedDto>;
  flash: GridFlash | null;
  dictionaries: Dictionaries;
  studentLabels: readonly Uuid[];
  /** Стовпець клітинки у фокусі, якщо вона в цьому рядку; інакше -1 (рядок не перемальовується). */
  activeCol: number;
  /** Виділені стовпці рядка (від, до), якщо рядок у виділенні з кількох клітинок; інакше -1. */
  selectedFrom: number;
  selectedTo: number;
  pendingKeys: ReadonlySet<string>;
  failedKeys: ReadonlySet<string>;
  editable: boolean;
  onFocus: (position: GridPosition) => void;
  height: number;
  /** Підсумок рядка; undefined — стовпців підсумку немає. */
  stats: RowStats | undefined;
  /** `aria-colindex` першого стовпця підсумку. */
  summaryIndex: number;
  rules: readonly HighlightRule[];
  /** Знайдений пошуком чи відкритий за `?student=`. */
  marked: boolean;
  /** Підсумкова (закріплена праворуч); `finals` немає — стовпця немає. */
  finals: GridFinals | undefined;
  final: FinalStudentDto | undefined;
  finalIndex: number;
  nameWidth: number;
}

/** Тло назви рядка за першим правилом підсвітки (J-08). */
const RULE_BACKGROUND: Readonly<Record<HighlightRule, string>> = { risk: 'bg-danger-subtle', absences: 'bg-change-subtle' };

const StudentRow = memo(function StudentRow({
  row,
  rowNumber,
  visible,
  entries,
  derived,
  flash,
  dictionaries,
  studentLabels,
  activeCol,
  selectedFrom,
  selectedTo,
  pendingKeys,
  failedKeys,
  editable,
  onFocus,
  height,
  stats,
  summaryIndex,
  rules,
  marked,
  finals,
  final,
  finalIndex,
  nameWidth,
}: StudentRowProps) {
  const { student } = row;
  const rule = rules[0];
  return (
    <div
      role="row"
      aria-rowindex={rowNumber + 2}
      data-student={student.id}
      data-marked={marked || undefined}
      data-rule={rule}
      className="relative flex"
      style={{ height }}
    >
      <div
        role="rowheader"
        aria-colindex={1}
        className={cn(
          'sticky left-0 z-10 flex shrink-0 items-center gap-2 border-e border-b border-separator px-3',
          // рядок клітинки у фокусі підсвічений, як номер рядка в таблицях; далі — знайдений і правило підсвітки
          activeCol >= 0 ? 'bg-selected' : marked ? 'bg-accent-subtle' : rule ? RULE_BACKGROUND[rule] : 'bg-surface',
        )}
        data-active-row={activeCol >= 0 || undefined}
        style={{ width: nameWidth }}
      >
        {activeCol >= 0 || marked ? <span aria-hidden="true" className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-accent" /> : null}
        <span className={cn('w-5 shrink-0 text-end text-caption figures', activeCol >= 0 ? 'font-[700] text-accent' : 'text-muted')}>{row.position}</span>
        <span className="min-w-0 truncate text-ui text-primary" title={student.fullName}>
          {student.shortName}
        </span>
        {studentLabels.map((labelId) => {
          const label = dictionaries.labels.get(labelId);
          return label ? <LabelBadge key={labelId} label={label} title={`${label.name} — ${label.meaning}`} /> : null;
        })}
        {row.status !== 'STUDYING' ? <span className="ms-auto shrink-0 text-meta text-muted">{STATUS_LABEL[row.status].toLowerCase()}</span> : null}
      </div>
      {visible.map((item) => {
        const key = entryKey(item.column.id, student.id);
        const entry = entries.get(key);
        return (
          <GridCell
            key={item.column.id}
            item={item}
            row={row}
            rowNumber={rowNumber}
            entry={entry}
            kp={item.column.kind === 'CONTROL_PERIOD' ? controlCell(entry, derived.get(key)) : undefined}
            flashAt={flash?.keys.has(key) ? flash.at : 0}
            dictionaries={dictionaries}
            active={activeCol === item.index}
            selected={selectedFrom >= 0 && item.index >= selectedFrom && item.index <= selectedTo}
            pending={pendingKeys.has(key)}
            failed={failedKeys.has(key)}
            editable={editable}
            onFocus={onFocus}
          />
        );
      })}
      {stats || finals ? (
        <PinnedRight finals={Boolean(finals)}>
          {finals ? <FinalCell finals={finals} final={final} index={finalIndex} studentName={student.shortName} active={activeCol >= 0} /> : null}
          {stats ? <SummaryCells stats={stats} firstIndex={summaryIndex} rules={rules} /> : null}
        </PinnedRight>
      ) : null}
    </div>
  );
});

/** Закріплене праворуч: підсумкова (якщо є) і підсумок рядка одним липким блоком. */
function PinnedRight({ finals, children }: { finals: boolean; children: ReactNode }) {
  return (
    <div className={cn('sticky right-0 z-10 ms-auto flex shrink-0 bg-surface', finals ? 'border-s-2 border-strong' : 'border-s border-default')} data-pinned="right">
      {children}
    </div>
  );
}

/** Шапка підсумкової: «Підс.»; закрита відомість — замок. */
function FinalHeader({ index, closed }: { index: number; closed: boolean }) {
  return (
    <div
      role="columnheader"
      aria-colindex={index}
      aria-label={closed ? 'Підсумкова за семестр, відомість закрито' : 'Підсумкова за семестр'}
      data-final="header"
      className="flex flex-col items-center justify-center gap-0.5 bg-sunken text-meta leading-tight font-[700] text-primary"
      style={{ width: FINAL_COLUMN_WIDTH }}
      title={closed ? 'Підсумкова за семестр. Відомість закрито.' : 'Підсумкова за семестр'}
    >
      <span>Підс.</span>
      {closed ? <Lock aria-hidden="true" className="size-3.5 text-secondary" /> : <span aria-hidden="true">&nbsp;</span>}
    </div>
  );
}

/**
 * Клітинка підсумкової: число (борг — червоним), «зар»/«нз», «н/а». Кнопка відкриває пояснення (wow-момент
 * 3-1b); у Tab-порядку лише кнопка рядка клітинки у фокусі (Tab з клітинки — до підсумкової цього студента).
 */
const FinalCell = memo(function FinalCell({
  finals,
  final,
  index,
  studentName,
  active,
}: {
  finals: GridFinals;
  final: FinalStudentDto | undefined;
  index: number;
  studentName: string;
  active: boolean;
}) {
  const text = finalText(final);
  return (
    <div role="gridcell" aria-colindex={index} aria-readonly="true" data-final="cell" className="flex items-center justify-center border-b border-separator bg-sunken p-0.5" style={{ width: FINAL_COLUMN_WIDTH }}>
      {final ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              tabIndex={active ? 0 : -1}
              aria-label={`${studentName}, ${finalAria(final).toLowerCase()}: як вийшла`}
              aria-haspopup="dialog"
              className={cn(
                'flex size-full items-center justify-center rounded-[6px] text-cell figures outline-none',
                'hover-fine:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus data-[state=open]:bg-selected',
                final.status === 'INCOMPLETE' ? 'text-muted' : final.debt ? 'font-[750] text-danger' : 'font-[750] text-primary',
              )}
            >
              {text}
            </button>
          </PopoverTrigger>
          <PopoverContent width="md" side="left" align="center" title={`${studentName}: підсумкова за семестр`} aria-label={`${studentName}: як вийшла підсумкова`}>
            <FinalExplanation student={final} formula={finals.formula} scale={finals.scale} semester={finals.semesterOf?.(final.studentId)} closed={finals.closed} />
            {finals.formulaHref ? (
              <Link to={finals.formulaHref} className="mt-3 inline-flex text-caption font-[650] text-accent underline-offset-2 hover-fine:underline">
                Змінити формулу
              </Link>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : (
        <span className="text-muted" aria-label="Підсумкова: немає">
          —
        </span>
      )}
    </div>
  );
});

/** Що підсвічує правило в клітинці підсумку: жирне число кольору правила (не лише колір рядка). */
const RULE_CELL: Readonly<Partial<Record<SummaryKey, { rule: HighlightRule; className: string }>>> = {
  average: { rule: 'risk', className: 'font-[750] text-danger' },
  absences: { rule: 'absences', className: 'font-[750] text-change' },
};

/** Клітинки підсумку рядка: закріплені праворуч, лише для читання. */
function SummaryCells({ stats, firstIndex, rules }: { stats: RowStats; firstIndex: number; rules: readonly HighlightRule[] }) {
  return (
    <div className="flex" data-summary="row">
      {SUMMARY_KEYS.map((key, offset) => {
        const flagged = RULE_CELL[key] && rules.includes(RULE_CELL[key].rule) ? RULE_CELL[key].className : null;
        const text = summaryText(stats, key);
        const excused = key === 'absences' && stats.excusedHours > 0 ? `, з них з поважної причини ${stats.excusedHours}` : '';
        return (
          <div
            key={key}
            role="gridcell"
            aria-colindex={firstIndex + offset}
            aria-readonly="true"
            aria-label={`${SUMMARY_TEXT[key].full}: ${text === '—' ? 'немає' : text}${excused}`}
            data-summary={key}
            title={excused ? `${SUMMARY_TEXT[key].full}: ${text}${excused}` : undefined}
            className={cn('flex items-center justify-center border-b border-separator text-ui figures', flagged ?? (text === '—' ? 'text-muted' : 'text-primary'))}
            style={{ width: SUMMARY_COLUMN_WIDTH }}
          >
            {text}
            {excused ? <span aria-hidden="true" className="ms-0.5 text-meta text-muted">*</span> : null}
          </div>
        );
      })}
    </div>
  );
}

const SORT_ARIA: Readonly<Record<SummarySort['direction'], 'ascending' | 'descending'>> = { asc: 'ascending', desc: 'descending' };

/** Заголовки підсумку: кнопка сортує (перший напрямок → протилежний → порядок списку). */
function SummaryHeaders({ firstIndex, sort, onSort }: { firstIndex: number; sort: SummarySort | null; onSort: (key: SummaryKey) => void }) {
  return (
    <div className="flex" data-summary="header">
      {SUMMARY_KEYS.map((key, offset) => {
        const sorted = sort?.key === key ? sort.direction : null;
        return (
          <div
            key={key}
            role="columnheader"
            aria-colindex={firstIndex + offset}
            aria-sort={sorted ? SORT_ARIA[sorted] : undefined}
            aria-label={SUMMARY_TEXT[key].full}
            className="p-0.5"
            style={{ width: SUMMARY_COLUMN_WIDTH }}
          >
            <button
              type="button"
              title={`${SUMMARY_TEXT[key].full}: сортувати`}
              aria-label={`${SUMMARY_TEXT[key].full}${sorted ? (sorted === 'asc' ? ', за зростанням' : ', за спаданням') : ''}: сортувати`}
              onClick={() => onSort(key)}
              className={cn(
                'flex size-full flex-col items-center justify-center rounded-[6px] text-meta leading-tight font-[650] outline-none',
                'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                sorted ? 'bg-selected text-accent' : 'text-secondary hover-fine:bg-hover',
              )}
            >
              <span className="text-center">{SUMMARY_TEXT[key].short}</span>
              <span aria-hidden="true" className="text-meta">
                {sorted === 'asc' ? '↑' : sorted === 'desc' ? '↓' : '\u00a0'}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

interface GridCellProps {
  item: PlacedColumn;
  row: GradebookStudentDto;
  rowNumber: number;
  entry: GradebookEntryDto | undefined;
  /** Клітинка стовпця КП: значення розрахунку чи своє (лише CONTROL_PERIOD). */
  kp?: ControlCell | undefined;
  /** Мітка часу чужої зміни цієї клітинки (0 — не блимати). */
  flashAt: number;
  dictionaries: Dictionaries;
  active: boolean;
  selected: boolean;
  pending: boolean;
  failed: boolean;
  editable: boolean;
  onFocus: (position: GridPosition) => void;
}

function GridCell({ item, row, rowNumber, entry, kp, flashAt, dictionaries, active, selected, pending, failed, editable, onFocus }: GridCellProps) {
  const { column, future } = item;
  const scope = cellScope(row, column);
  const position = { row: rowNumber, col: item.index };
  const mark = entry?.markId ? dictionaries.marks.get(entry.markId) : undefined;
  const label = entry?.labelId ? dictionaries.labels.get(entry.labelId) : undefined;
  const outside = scope !== 'ok';
  return (
    <div
      role="gridcell"
      aria-colindex={item.index + 2}
      data-pos={posAttr(position)}
      data-scope={scope}
      data-colour={item.colour ?? undefined}
      data-pending={pending || undefined}
      tabIndex={active ? 0 : -1}
      aria-selected={editable ? selected || active : undefined}
      aria-readonly={editable && (outside || !column.writable) ? true : undefined}
      aria-invalid={failed || undefined}
      aria-label={kp ? kpAriaLabel(row, column, kp, scope) : cellAriaLabel({ student: row.student, column, entry, scope, future, marks: dictionaries.marks, labels: dictionaries.labels })}
      data-kind={kp ? 'control-period' : undefined}
      data-flash={flashAt > 0 || undefined}
      onFocus={() => onFocus(position)}
      className={cn(
        'absolute top-0 bottom-0 flex items-center justify-center gap-1 border-b border-separator text-ui outline-none',
        kp ? 'border-s-2 border-s-[var(--border-color-strong)]' : item.dayStart && 'border-s',
        // заливка стовпця — лише на звичайній клітинці: вибране, сіре й штрихування важливіші (column-colours.css)
        outside ? 'bg-sunken' : column.state === 'ORPHANED' ? 'hatch' : selected ? 'bg-selected' : item.colour ? 'gb-tint-cell' : 'hover-fine:bg-hover',
        // рамку активної клітинки малює сітка поверх (видно завжди, не лише з клавіатури); тут — лише відмова
        failed && 'outline-2 -outline-offset-2 outline-danger',
      )}
      title={label ? `${label.name} — ${label.meaning}` : undefined}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      {flashAt > 0 ? <span key={flashAt} aria-hidden="true" data-testid="cell-flash" className="gb-flash" /> : null}
      {!outside && kp ? (
        <>
          <span className={cn('font-[700] figures', kp.tooFew ? 'text-muted' : 'text-primary')}>{controlCellText(kp)}</span>
          {kp.overridden ? <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--border-color-change)]" /> : null}
        </>
      ) : !outside && entry ? (
        <>
          {entry.grade !== null ? <span className={cn('font-[600] figures', pending ? 'text-secondary' : 'text-primary')}>{entry.grade}</span> : null}
          {mark ? <span className={cn('font-[700]', tokenText(mark.colorToken))}>{mark.code}</span> : null}
          {label ? (
            <>
              <span aria-hidden="true" className={cn('absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-current', tokenText(label.colorToken))} />
              {/* літера мітки — друга ознака, крім кольору (WCAG 1.4.1); та сама в легенді */}
              <span aria-hidden="true" className={cn('absolute top-0.5 left-1 text-meta font-[700] leading-none', tokenText(label.colorToken))}>
                {labelGlyph(label)}
              </span>
            </>
          ) : null}
          {entry.comment ? <CommentCorner shared={Boolean(entry.commentPublic)} /> : null}
        </>
      ) : null}
    </div>
  );
}

interface ActiveCellLineProps {
  row: GradebookStudentDto | undefined;
  column: GradebookColumnDto | undefined;
  entries: ReadonlyMap<string, GradebookEntryDto>;
  derived: ReadonlyMap<string, GradebookDerivedDto>;
  periodRef: GradebookControlPeriodRef | undefined;
  dictionaries: Dictionaries;
  log: GradebookLessonLogDto | undefined;
  /** Сітка дає писати: рядок підказує, що набране піде у вибрану клітинку. */
  editable: boolean;
  /** Скільки клітинок виділено (0 — лише клітинка у фокусі). */
  selected: number;
  notice: string | null;
}

/**
 * Рядок під сіткою: вибрана клітинка словами — що стоїть, мітка, коментар, хто змінив; чому не редагується;
 * тема пари стовпця (D-F3) і що зробить набір з клавіатури.
 */
function ActiveCellLine({ row, column, entries, derived, periodRef, dictionaries, log, editable, selected, notice }: ActiveCellLineProps) {
  if (!column) return null;
  if (notice) {
    return (
      <p role="status" className="min-h-5 text-caption text-danger">
        {notice}
      </p>
    );
  }
  if (selected > 1) {
    return (
      <p className="min-h-5 text-caption text-secondary">
        {planLabel('Виділено', selected)} · {keyLabel('mod')}+C копіює, {keyLabel('mod')}+V вставляє, {keyLabel('mod')}+D заповнює вниз, Delete очищує
      </p>
    );
  }
  if (column.kind === 'CONTROL_PERIOD') {
    const label = controlPeriodLabel(column, periodRef);
    if (!row) {
      return (
        <p className="min-h-5 text-caption text-secondary">
          <span className="font-[650] text-primary">{label}</span>
          {periodRef ? ` · ${periodText(periodRef.startsOn, periodRef.endsOn)}` : null} · середнє оцінок періоду · Enter — деталі
        </p>
      );
    }
    const key = entryKey(column.id, row.student.id);
    const kp = controlCell(entries.get(key), derived.get(key));
    const text = controlCellText(kp);
    const what = kp.overridden
      ? `своє значення ${text}${kp.reason ? `: ${kp.reason}` : ''}`
      : kp.tooFew
        ? 'н/а — замало оцінок'
        : text
          ? `${text} за розрахунком`
          : 'оцінок у періоді немає';
    return (
      <p className="min-h-5 text-caption text-secondary">
        <span className="font-[650] text-primary">{row.student.shortName}</span> · {label} — {what}
        <span className="text-muted"> · Enter чи подвійний клік — як вийшло</span>
      </p>
    );
  }
  const topic = lessonTopic(log);
  if (!row) {
    return (
      <p className="min-h-5 text-caption text-secondary">
        <span className="font-[650] text-primary">{columnTitle(column)}</span>
        {column.kind === 'LESSON' ? (topic ? ` · Тема: ${topic}` : ' · тему не вказано') : null}
        {' · '}Enter — деталі стовпця
      </p>
    );
  }
  const scope = cellScope(row, column);
  const entry = entries.get(entryKey(column.id, row.student.id));
  const parts: string[] = [];
  if (scope !== 'ok') parts.push(SCOPE_TEXT[scope]);
  else if (!entry) parts.push('порожньо');
  else {
    const text = cellText(entry, dictionaries.marks);
    const mark = entry.markId ? dictionaries.marks.get(entry.markId) : undefined;
    parts.push(mark ? `${text} (${mark.meaning.toLowerCase()})` : text);
    const label = entry.labelId ? dictionaries.labels.get(entry.labelId) : undefined;
    if (label) parts.push(`${label.name}: ${label.meaning.toLowerCase()}`);
    if (entry.comment) parts.push(`${entry.commentPublic ? 'коментар для студента' : 'коментар'}: ${entry.comment}`);
    if (entry.updatedBy) parts.push(`змінено: ${entry.updatedBy}`);
  }
  if (topic) parts.push(`тема: ${topic}`);
  const typing = editable && scope === 'ok' && column.writable;
  return (
    <p className="min-h-5 text-caption text-secondary">
      <span className="font-[650] text-primary">{row.student.shortName}</span> · {columnLabel(column)} — {parts.join(' · ')}
      {typing ? <span className="text-muted"> · друкуйте, щоб записати сюди; Enter, F2 чи подвійний клік — змінити</span> : null}
    </p>
  );
}

/** Підпис клітинки КП для читача екрана: «Студент01 І., КП1: 4 за розрахунком». */
function kpAriaLabel(row: GradebookStudentDto, column: GradebookColumnDto, kp: ControlCell, scope: string): string {
  const who = studentShort(row.student);
  const label = column.shortTitle ?? 'КП';
  if (scope !== 'ok') return `${who}, ${label}: ${SCOPE_TEXT[scope as keyof typeof SCOPE_TEXT]}`;
  const text = controlCellText(kp);
  const value = kp.overridden ? `своє значення ${text}` : kp.tooFew ? 'н/а, замало оцінок' : text ? `${text} за розрахунком` : 'порожньо';
  return `${who}, ${label}: ${value}`;
}

interface ControlPeriodHeaderDetailsProps {
  column: GradebookColumnDto;
  periodRef: GradebookControlPeriodRef | undefined;
  onOpen?: (() => void) | undefined;
}

/** Картка шапки стовпця КП: період, що це за значення і вхід до розрахунку. */
function ControlPeriodHeaderDetails({ column, periodRef, onOpen }: ControlPeriodHeaderDetailsProps) {
  return (
    <div className="flex flex-col gap-1.5 text-caption">
      <p className="text-ui font-[650] text-primary">
        {controlPeriodLabel(column, periodRef)}
        {periodRef ? `: ${periodRef.periodTitle}` : ''}
      </p>
      {periodRef ? <p className="text-secondary figures">{periodText(periodRef.startsOn, periodRef.endsOn)}</p> : null}
      <p className="text-secondary">Середнє оцінок періоду, рахується саме. Своє значення ставлять з причиною.</p>
      {periodRef?.detached ? <p className="text-primary">Періоду вже немає в календарі: стовпець лише для перегляду.</p> : null}
      {onOpen ? (
        <div className="mt-1">
          <Button size="sm" variant="secondary" onClick={onOpen}>
            <Calculator aria-hidden="true" className="size-4" />
            Як рахується
          </Button>
        </div>
      ) : null}
    </div>
  );
}
