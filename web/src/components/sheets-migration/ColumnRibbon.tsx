import { Check, CircleDashed, CircleHelp, CornerDownRight, Minus, PencilLine, Search, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SheetsColumnDto, SheetsTargetDto } from '@/api/sheets-migration';
import type { Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, Input, SegmentedControl, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { CELL_FORMS, columnTone, isPlaced, needsLook, rankedTargets, sheetColumnName, targetLabel, TONE_WORD, type ColumnTone } from './wizard-model';

const TONE_ICON: Readonly<Record<ColumnTone, LucideIcon>> = {
  sure: Check,
  check: CircleHelp,
  moved: CornerDownRight,
  missing: CircleDashed,
  skipped: Minus,
  manual: PencilLine,
};

/** Word colour of a tone: the word carries meaning, the colour only repeats it. */
const TONE_TEXT: Readonly<Record<ColumnTone, string>> = {
  sure: 'text-secondary',
  check: 'text-change',
  moved: 'text-secondary',
  missing: 'text-cancel',
  skipped: 'text-muted',
  manual: 'text-primary',
};

/** The chip of the ribbon: the sheet's column header as Sheets draws it, with the tone as a shape. */
const CHIP: Readonly<Record<ColumnTone, string>> = {
  sure: 'border-default bg-surface text-primary',
  check: 'border-change bg-change-subtle text-change',
  moved: 'border-dashed border-control bg-surface text-primary',
  missing: 'border-cancel bg-cancel-subtle text-cancel',
  skipped: 'border-separator bg-sunken text-muted',
  manual: 'border-strong bg-selected text-primary',
};

/** Columns that hold no data the teacher can move: row numbers and averages stay out of the picker. */
const fixed = (column: SheetsColumnDto) => column.kind === 'NUMBER' || column.kind === 'AVERAGE';

interface ColumnRibbonProps {
  columns: readonly SheetsColumnDto[];
  targets: readonly SheetsTargetDto[];
  onTarget: (index: number, targetId: Uuid | null) => void;
  disabled?: boolean;
}

/**
 * «Стовпці»: the ribbon of the sheet's column letters, each with its tone (sure, check, shifted by the timetable,
 * not found, left out), and below it one row per column with where it goes. A tap on a letter or a row opens the
 * picker of gradebook columns.
 */
export function ColumnRibbon({ columns, targets, onTarget, disabled }: ColumnRibbonProps) {
  const [filter, setFilter] = useState<'all' | 'look'>('all');
  const [editing, setEditing] = useState<number | null>(null);
  const targetsById = useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets]);
  const look = columns.filter(needsLook);
  const shown = filter === 'look' ? look : columns;
  const editingColumn = editing === null ? undefined : columns.find((c) => c.index === editing);

  return (
    <div className="flex flex-col gap-4">
      <ol aria-label="Стовпці таблиці" className="flex flex-wrap gap-1.5">
        {columns.map((column) => {
          const tone = columnTone(column);
          const Icon = TONE_ICON[tone];
          const word = TONE_WORD[tone];
          return (
            <li key={column.index}>
              <Tooltip content={`${sheetColumnName(column)}: ${word.toLowerCase()}`}>
                <button
                  type="button"
                  disabled={disabled || fixed(column)}
                  onClick={() => setEditing(column.index)}
                  aria-label={`Стовпець ${sheetColumnName(column)}: ${word.toLowerCase()}`}
                  className={cn(
                    'flex h-12 min-w-11 flex-col items-center justify-center gap-0.5 rounded-tag border px-1.5 pointer-coarse:h-13',
                    'figures text-ui transition-colors duration-150 ease-out',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                    'enabled:hover-fine:border-strong disabled:cursor-default',
                    CHIP[tone],
                  )}
                >
                  <span className="leading-none font-semibold">{column.letter}</span>
                  <Icon aria-hidden="true" className="size-3.5" />
                </button>
              </Tooltip>
            </li>
          );
        })}
      </ol>

      {look.length > 0 ? (
        <SegmentedControl<'all' | 'look'>
          aria-label="Які стовпці показати"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: 'all', label: 'Усі' },
            { value: 'look', label: `Перевірити · ${look.length}` },
          ]}
          className="w-full sm:w-fit"
          stretch
        />
      ) : null}

      <ul aria-label="Куди йде кожен стовпець" className="flex flex-col divide-y divide-separator rounded-panel border border-default bg-surface">
        {shown.map((column) => (
          <ColumnRow key={column.index} column={column} target={column.targetColumnId ? targetsById.get(column.targetColumnId) : undefined} onOpen={() => setEditing(column.index)} disabled={disabled} />
        ))}
      </ul>

      <TargetDialog
        column={editingColumn}
        columns={columns}
        targets={targets}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onSave={(targetId) => {
          if (editingColumn) onTarget(editingColumn.index, targetId);
          setEditing(null);
        }}
      />
    </div>
  );
}

function ColumnRow({ column, target, onOpen, disabled }: { column: SheetsColumnDto; target: SheetsTargetDto | undefined; onOpen: () => void; disabled?: boolean }) {
  const tone = columnTone(column);
  const Icon = TONE_ICON[tone];
  const placed = isPlaced(column);
  const destination = placed && target ? targetLabel(target) : tone === 'skipped' ? 'Не переносимо' : 'Пару не вибрано';
  const caption = column.note ?? (column.filled > 0 ? `У таблиці ${countLabel(column.filled, CELL_FORMS)}` : 'Порожній стовпець');
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="figures shrink-0 text-ui text-muted">{column.letter}</span>
          <span className="truncate text-cell text-primary" title={column.header}>
            {column.header || 'Без заголовка'}
          </span>
        </span>
        <span className="text-caption text-pretty text-secondary">{caption}</span>
      </span>
      <span className="flex shrink-0 flex-col items-start gap-0.5 sm:w-56 sm:items-end">
        <span className={cn('text-ui font-[650]', placed ? 'text-primary' : 'text-muted')}>{destination}</span>
        <span className={cn('inline-flex items-center gap-1 text-meta', TONE_TEXT[tone])}>
          <Icon aria-hidden="true" className="size-3.5" />
          {TONE_WORD[tone]}
        </span>
      </span>
    </>
  );
  const shape = cn('flex w-full flex-col gap-2 px-4 py-3 text-start sm:flex-row sm:items-center sm:gap-4', tone === 'moved' && 'outline-1 -outline-offset-4 outline-dashed outline-[var(--border-color-control)] rounded-popover');
  if (fixed(column)) {
    return (
      <li data-column={column.letter} className={shape}>
        {body}
      </li>
    );
  }
  return (
    <li data-column={column.letter}>
      <button
        type="button"
        onClick={onOpen}
        disabled={disabled}
        aria-label={`${sheetColumnName(column)} → ${destination}. ${TONE_WORD[tone]}. Змінити`}
        className={cn(shape, 'min-h-14 transition-colors duration-150 ease-out hover-fine:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus first:rounded-t-panel last:rounded-b-panel')}
      >
        {body}
      </button>
    </li>
  );
}

interface TargetDialogProps {
  column: SheetsColumnDto | undefined;
  columns: readonly SheetsColumnDto[];
  targets: readonly SheetsTargetDto[];
  onOpenChange: (open: boolean) => void;
  onSave: (targetId: Uuid | null) => void;
}

const SKIP = '__skip__';

/** Picker of the gradebook column for one sheet column: nearest lessons first, search, «Не переносити». */
function TargetDialog({ column, columns, targets, onOpenChange, onSave }: TargetDialogProps) {
  return (
    <Dialog open={column !== undefined} onOpenChange={onOpenChange}>
      {column ? <TargetDialogBody key={column.index} column={column} columns={columns} targets={targets} onCancel={() => onOpenChange(false)} onSave={onSave} /> : null}
    </Dialog>
  );
}

function TargetDialogBody({ column, columns, targets, onCancel, onSave }: Omit<TargetDialogProps, 'column' | 'onOpenChange'> & { column: SheetsColumnDto; onCancel: () => void }) {
  // a placed column starts on its target; a skipped or unresolved one on «Не переносити»
  const [choice, setChoice] = useState<string>(isPlaced(column) && column.targetColumnId ? column.targetColumnId : SKIP);
  const [query, setQuery] = useState('');
  const holders = useMemo(() => {
    const map = new Map<Uuid, string>();
    for (const c of columns) if (c.index !== column.index && isPlaced(c) && c.targetColumnId) map.set(c.targetColumnId, c.letter);
    return map;
  }, [columns, column.index]);
  const ranked = useMemo(() => rankedTargets(targets, column), [targets, column]);
  const needle = query.trim().toLowerCase();
  const options = needle ? ranked.filter((t) => targetLabel(t).toLowerCase().includes(needle)) : ranked;
  const suggested = column.status === 'SKIPPED' && column.targetColumnId ? column.targetColumnId : null;

  return (
    <DialogContent
      title={`Стовпець ${column.letter}${column.header ? ` «${column.header}»` : ''}`}
      description={column.note ?? (column.filled > 0 ? `У таблиці ${countLabel(column.filled, CELL_FORMS)}. Виберіть, куди їх перенести.` : 'Стовпець порожній.')}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Скасувати
          </Button>
          <Button variant="primary" onClick={() => onSave(choice === SKIP ? null : choice)}>
            Готово
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-col gap-3">
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Дата, напр. 24.09, або назва"
          aria-label="Знайти стовпець журналу"
          iconStart={<Search aria-hidden="true" className="size-4" />}
          autoComplete="off"
        />
        <fieldset className="flex min-h-0 flex-col">
          <legend className="sr-only">Стовпець журналу</legend>
          <div className="-mx-1 flex max-h-[min(22rem,48dvh)] flex-col overflow-y-auto px-1">
            <TargetOption value={SKIP} checked={choice === SKIP} onChange={setChoice} label="Не переносити цей стовпець" caption="Значення з нього в журнал не потраплять." />
            {options.map((target) => {
              const holder = holders.get(target.id);
              const caption = [
                target.id === suggested ? 'Пропонуємо' : null,
                holder ? `Зараз тут стовпець ${holder} — його не перенесемо` : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return <TargetOption key={target.id} value={target.id} checked={choice === target.id} onChange={setChoice} label={targetLabel(target)} caption={caption || undefined} />;
            })}
            {options.length === 0 ? <p className="px-3 py-4 text-ui text-secondary">Такого стовпця в журналі немає.</p> : null}
          </div>
        </fieldset>
      </div>
    </DialogContent>
  );
}

function TargetOption({ value, checked, onChange, label, caption }: { value: string; checked: boolean; onChange: (value: string) => void; label: string; caption?: string }) {
  return (
    <label
      className={cn(
        'flex min-h-12 cursor-pointer items-center gap-3 rounded-popover px-3 py-2 transition-colors duration-150',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-focus',
        checked ? 'bg-selected' : 'hover-fine:bg-hover',
      )}
    >
      <input type="radio" name="sheets-target" value={value} checked={checked} onChange={() => onChange(value)} className="size-4 shrink-0 accent-[var(--background-color-accent)]" />
      <span className="flex min-w-0 flex-col">
        <span className="text-ui font-[600] text-primary">{label}</span>
        {caption ? <span className="text-caption text-secondary">{caption}</span> : null}
      </span>
    </label>
  );
}
