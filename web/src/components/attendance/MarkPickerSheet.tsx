import { Check, History, UserRound } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GradebookLabelDto, GradebookMarkDto } from '@/api/types';
import { Button, Drawer, DrawerContent, Field, Input, Textarea } from '@/components/ui';
import type { CellPatch, CellValue } from '@/components/gradebook/editing';
import type { GradeScaleRange } from '@/components/gradebook/grid-model';
import {
  gradeButtons,
  gradePatch,
  markPatch,
  parseTypedGrade,
  pickerMarks,
  typedGradeComplete,
} from '@/components/gradebook/phone/phone-model';
import { cn } from '@/lib/cn';
import { MARK_TONE, usableMarks } from './roll-call-model';

/** Клітинка журналу з телефона (lane 2-2): оцінки шкали, позначки, мітка, коментар, історія. */
export interface CellPickerProps {
  /** Що за клітинка: «Чт, 19.11, 3 пара · шкала 1–12». */
  description: string;
  value: CellValue | null;
  scale: GradeScaleRange | null;
  /** Мітки клітинки з довідника журналу (усі: чужі й вимкнені лише показуються, якщо вже стоять). */
  labels: readonly GradebookLabelDto[];
  /**
   * Записати зміну клітинки (null — прибрати клітинку цілком). Оцінка, позначка, очищення й коментар закривають
   * шторку; мітка лишає її відкритою.
   */
  onChange: (patch: CellPatch | null) => void;
  /** Історія клітинки (відкривається замість шторки). */
  onHistory?: (() => void) | undefined;
  /** Усі стовпці цього студента (`?view=student`). */
  onStudent?: (() => void) | undefined;
}

interface CommonProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Кого відмічаємо: «Коваленко Олена». */
  studentName: string;
  marks: readonly GradebookMarkDto[];
}

/** Перекличка (1-2b): лише позначки, вибір одразу ставить значення в чергу. */
interface RollCallProps extends CommonProps {
  /** Що зараз (null — присутній). */
  current: string | null;
  onPick: (markCode: string | null) => void;
  cell?: undefined;
}

/** Журнал на телефоні (2-2): оцінки, позначки, мітка, коментар, історія однієї клітинки. */
interface CellProps extends CommonProps {
  cell: CellPickerProps;
  current?: undefined;
  onPick?: undefined;
}

export type MarkPickerSheetProps = RollCallProps | CellProps;

const ROW = cn(
  'flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-start outline-none transition-colors duration-150',
  'hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
);

const KEY = cn(
  'flex min-h-14 items-center justify-center rounded-control border border-default bg-surface outline-none',
  'transition-[background-color,transform] duration-100 active:scale-[0.98] motion-reduce:active:scale-100 hover-fine:bg-hover',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
  'aria-pressed:border-transparent aria-pressed:bg-accent aria-pressed:text-on-accent',
);

/** Скільки чекати наступну літеру чи цифру, набрані з клавіатури, перш ніж поставити набране. */
const TYPE_PAUSE_MS = 700;

/**
 * Шторка вибору для студента. Без `cell` — перекличка: «Присутній», далі позначки пропуску, далі решта; рядки
 * 48 px, вибір закриває шторку. З `cell` — клітинка журналу: великі клавіші оцінок шкали (5…1, 12…1; 100-бальну
 * набирають числом), позначки, мітка клітинки, коментар і історія. Дотик до оцінки чи позначки записує одразу й
 * закриває шторку: одна оцінка — два дотики. З клавіатури: цифри набирають оцінку, літери — код позначки,
 * стрілки ходять клавішами.
 */
export function MarkPickerSheet(props: MarkPickerSheetProps) {
  const { open, onOpenChange, studentName, marks } = props;
  if (props.cell) {
    const cell = props.cell;
    return (
      <Drawer open={open} onOpenChange={onOpenChange} direction="right">
        <DrawerContent
          side="right"
          title={studentName}
          description={cell.description}
          onOpenAutoFocus={(event) => {
            const content = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
            const target = content?.querySelector<HTMLElement>('[data-picker-key][aria-pressed="true"]') ?? content?.querySelector<HTMLElement>('[data-picker-key]');
            target?.focus();
          }}
        >
          {/* нове відкриття — свіжий стан полів (коментар, набране число) */}
          <CellPicker key={open ? 'open' : 'closed'} cell={cell} marks={marks} close={() => onOpenChange(false)} />
        </DrawerContent>
      </Drawer>
    );
  }
  return <RollCallPicker {...props} />;
}

function RollCallPicker({ open, onOpenChange, studentName, current, marks, onPick }: RollCallProps) {
  const options = usableMarks(marks).sort((a, b) => Number(b.absence) - Number(a.absence) || a.position - b.position);
  const pick = (code: string | null) => {
    onOpenChange(false);
    onPick(code);
  };
  const item = (code: string | null, glyph: string, meaning: string, tone: string) => {
    const selected = current === code;
    return (
      <li key={code ?? 'present'}>
        <button type="button" className={ROW} aria-current={selected ? 'true' : undefined} onClick={() => pick(code)}>
          <span aria-hidden="true" className={cn('figures w-10 shrink-0 text-center text-heading font-semibold', tone)}>
            {glyph}
          </span>
          <span className="min-w-0 flex-1 text-ui font-[550] text-primary">{meaning}</span>
          {selected ? <Check aria-hidden="true" className="size-5 shrink-0 text-accent" /> : null}
        </button>
      </li>
    );
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange} direction="right">
      <DrawerContent side="right" title={studentName} description="Оберіть позначку для цієї пари">
        <ul className="flex flex-col gap-0.5" aria-label="Позначки">
          {item(null, '—', 'Присутній', 'text-muted')}
          {options.map((mark) => item(mark.code, mark.code, mark.meaning, MARK_TONE[mark.colorToken ?? 'neutral']))}
        </ul>
      </DrawerContent>
    </Drawer>
  );
}

/** Стрілки ходять клавішами групи (оцінки чи позначки): ліворуч/праворуч — сусідня, вгору/вниз — рядом вище/нижче. */
function moveFocus(event: KeyboardEvent<HTMLElement>, columns: number): void {
  const keys = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-picker-key]')];
  const index = keys.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -index, End: keys.length - 1 - index }[event.key];
  if (step === undefined) return;
  event.preventDefault();
  const next = keys[Math.max(0, Math.min(keys.length - 1, index + step))];
  next?.focus();
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-caption font-[650] text-secondary">{title}</h3>
      {children}
    </section>
  );
}

function CellPicker({ cell, marks, close }: { cell: CellPickerProps; marks: readonly GradebookMarkDto[]; close: () => void }) {
  const { value, scale, onChange } = cell;
  const grades = gradeButtons(scale);
  const options = pickerMarks(marks);
  // мітка, що вже стоїть, видна й тоді, коли вона чужа чи вимкнена: її можна зняти
  const labels = cell.labels.filter((label) => label.target === 'CELL' && ((label.active && !label.foreign) || label.id === value?.labelId));
  const [comment, setComment] = useState(value?.comment ?? '');
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  const buffer = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);

  const write = (patch: CellPatch | null, keepOpen = false) => {
    if (!keepOpen) close();
    onChange(patch);
  };
  const pickGrade = (grade: number) => write(gradePatch(value, grade, marks));
  const pickMark = (code: string) => write(markPatch(value, code, marks));

  /** Набране з клавіатури: оцінка (цифри) чи код позначки (літери). */
  const commitTyped = (text: string) => {
    buffer.current = '';
    if (/^\d+$/u.test(text)) {
      const parsed = parseTypedGrade(text, scale);
      if (parsed.ok) pickGrade(parsed.grade);
      return;
    }
    const mark = options.find((m) => m.code.toLocaleLowerCase('uk') === text);
    if (mark) pickMark(mark.code);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea') || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    const key = event.key.toLocaleLowerCase('uk');
    const digit = /\d/u.test(key);
    if (!digit && !/\p{L}/u.test(key)) return;
    // цифра після літер (чи навпаки) починає нове набране
    const sameKind = buffer.current === '' || /\d/u.test(buffer.current) === digit;
    const next = sameKind ? buffer.current + key : key;
    event.preventDefault();
    if (timer.current) clearTimeout(timer.current);
    buffer.current = next;
    const done = digit
      ? typedGradeComplete(next, scale)
      : options.some((m) => m.code.toLocaleLowerCase('uk') === next) && !options.some((m) => m.code.toLocaleLowerCase('uk').startsWith(next) && m.code.length > next.length);
    if (done) commitTyped(next);
    else timer.current = setTimeout(() => commitTyped(buffer.current), TYPE_PAUSE_MS);
  };

  const submitTyped = () => {
    const parsed = parseTypedGrade(typed, scale);
    if (!parsed.ok) {
      setTypedError(parsed.error);
      return;
    }
    pickGrade(parsed.grade);
  };

  const hasValue = value !== null && (value.grade !== null || value.markCode !== null);
  const commentChanged = (comment.trim() || null) !== (value?.comment ?? null);

  return (
    <div className="flex flex-col gap-5 pt-1" onKeyDown={onKeyDown}>
      <Section title={scale ? `Оцінка, ${scale.min}–${scale.max}` : 'Оцінка'}>
        {grades ? (
          <div
            role="group"
            aria-label="Оцінки"
            onKeyDown={(event) => moveFocus(event, grades.length > 6 ? 4 : grades.length)}
            className={cn('grid gap-2', grades.length > 6 ? 'grid-cols-4' : 'grid-cols-5')}
          >
            {grades.map((grade) => (
              <button
                key={grade}
                type="button"
                data-picker-key=""
                aria-pressed={value?.grade === grade}
                aria-label={value?.grade === grade ? `${grade}, стоїть зараз: зняти` : String(grade)}
                className={cn(KEY, 'figures text-title')}
                onClick={() => pickGrade(grade)}
              >
                {grade}
              </button>
            ))}
          </div>
        ) : (
          <form
            className="flex items-start gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              submitTyped();
            }}
          >
            <Field label="Оцінка числом" error={typedError ?? undefined} className="min-w-0 flex-1">
              <Input
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                data-picker-key=""
                value={typed}
                placeholder={value?.grade !== null && value?.grade !== undefined ? String(value.grade) : undefined}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setTypedError(null);
                }}
              />
            </Field>
            <Button type="submit" className="mt-6">
              Поставити
            </Button>
          </form>
        )}
      </Section>

      {options.length > 0 ? (
        <Section title="Позначка">
          <div role="group" aria-label="Позначки" onKeyDown={(event) => moveFocus(event, 2)} className="grid grid-cols-2 gap-2">
            {options.map((mark) => {
              const selected = value?.markCode === mark.code;
              return (
                <button
                  key={mark.id}
                  type="button"
                  data-picker-key=""
                  aria-pressed={selected}
                  aria-label={`«${mark.code}», ${mark.meaning}${selected ? ', стоїть зараз: зняти' : ''}`}
                  className={cn(
                    'flex min-h-12 items-center gap-2.5 rounded-control border px-3 text-start outline-none transition-colors duration-150',
                    'hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                    selected ? 'border-accent bg-selected' : 'border-default bg-surface',
                  )}
                  onClick={() => pickMark(mark.code)}
                >
                  <span aria-hidden="true" className={cn('figures w-8 shrink-0 text-center text-heading font-semibold', MARK_TONE[mark.colorToken ?? 'neutral'])}>
                    {mark.code}
                  </span>
                  <span aria-hidden="true" className="min-w-0 flex-1 text-caption text-secondary [overflow-wrap:anywhere]">
                    {mark.meaning}
                  </span>
                  {selected ? <Check aria-hidden="true" className="size-4 shrink-0 text-accent" /> : null}
                </button>
              );
            })}
          </div>
        </Section>
      ) : null}

      {labels.length > 0 ? (
        <Section title="Мітка клітинки">
          <ul className="flex flex-col gap-0.5" aria-label="Мітки клітинки">
            {labels.map((label) => {
              const selected = value?.labelId === label.id;
              return (
                <li key={label.id}>
                  <button
                    type="button"
                    className={ROW}
                    aria-pressed={selected}
                    onClick={() => write({ labelId: selected ? null : label.id }, true)}
                  >
                    <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full bg-current', MARK_TONE[label.colorToken ?? 'neutral'])} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-ui font-[550] text-primary">{label.name}</span>
                      <span className="text-caption text-secondary">{label.meaning}</span>
                    </span>
                    {selected ? <Check aria-hidden="true" className="size-5 shrink-0 text-accent" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          write({ comment: comment.trim() || null });
        }}
      >
        <Field label="Коментар">
          <Textarea value={comment} rows={2} maxLength={500} onChange={(event) => setComment(event.target.value)} />
        </Field>
        {commentChanged ? (
          <div>
            <Button type="submit" variant="secondary" size="sm">
              {comment.trim() ? 'Зберегти коментар' : 'Прибрати коментар'}
            </Button>
          </div>
        ) : null}
      </form>

      <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
        {cell.onStudent ? (
          <Button variant="ghost" size="sm" onClick={() => { close(); cell.onStudent?.(); }}>
            <UserRound aria-hidden="true" className="size-4" />
            Усі оцінки студента
          </Button>
        ) : null}
        {cell.onHistory ? (
          <Button variant="ghost" size="sm" onClick={() => { close(); cell.onHistory?.(); }}>
            <History aria-hidden="true" className="size-4" />
            Історія
          </Button>
        ) : null}
        {hasValue ? (
          <Button variant="ghost" size="sm" className="ms-auto" onClick={() => write({ grade: null, markCode: null })}>
            Очистити
          </Button>
        ) : null}
      </div>
    </div>
  );
}
