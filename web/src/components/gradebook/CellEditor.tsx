import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import type { GradebookMarkDto } from '@/api/types';
import { cn } from '@/lib/cn';
import { tokenText } from './grid-model';

export interface CellEditorProps {
  /** Підпис для читача екрана: «Студент01 І., 01.09 пара 1». */
  label: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  suggestions: readonly GradebookMarkDto[];
  highlighted: number;
  onPick: (mark: GradebookMarkDto) => void;
  error: string | null;
  /** Що можна ввести за шкалою журналу: «Оцінка 1–12 або позначка». Видно, поки немає підказок і помилки. */
  hint?: string | null;
  /**
   * Клітинку, поки поле відкрите, змінив хтось інший (жива зміна, J-06): що там тепер. Видно над підказкою;
   * Enter запише набране поверх, Esc лишить чуже.
   */
  conflict?: string | null;
  /**
   * Мабуть, інша оцінка (J-13): «55» у 5-бальному — «5?». Enter, Tab і стрілки ставлять підказку; кнопка — теж.
   * Видно замість підказки шкали.
   */
  anomaly?: { suggestion: number; onAccept: () => void } | null;
  /** Де стоїть поле: над клітинкою, ширше за неї. Курсор при відкритті — у кінці тексту. */
  style: { left: number; top: number; width: number; height: number };
}

/**
 * Редактор клітинки поверх сітки: поле з підказками позначок (ARIA combobox). Клавіші обробляє сітка
 * (Enter, Tab, Esc, стрілки); тут — лише поле, список і помилка під ним.
 */
export function CellEditor({
  label,
  value,
  onChange,
  onKeyDown,
  onBlur,
  suggestions,
  highlighted,
  onPick,
  error,
  hint = null,
  conflict = null,
  anomaly = null,
  style,
}: CellEditorProps) {
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const errorId = useId();
  const hintId = useId();
  const conflictId = useId();
  const anomalyId = useId();
  const open = suggestions.length > 0;
  const active = open ? suggestions[Math.min(highlighted, suggestions.length - 1)] : undefined;

  useEffect(() => {
    const element = input.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }, []);

  return (
    <div className="absolute z-30" style={{ left: style.left, top: style.top, width: style.width }}>
      <input
        ref={input}
        role="combobox"
        aria-label={`${label}: оцінка й позначка`}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={active ? `${listId}-${active.id}` : undefined}
        aria-autocomplete="list"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : conflict ? conflictId : anomaly && !open ? anomalyId : hint && !open ? hintId : undefined}
        data-editing="true"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className={cn(
          // поле у фокусі з блимаючою акцентною кареткою (base.css: caret-color): видно, що набране йде сюди
          'block w-full rounded-[4px] border-2 bg-raised px-1.5 text-center text-ui font-[600] text-primary shadow-popover outline-none figures',
          error ? 'border-danger' : conflict || anomaly ? 'border-change' : 'border-accent',
        )}
        style={{ height: style.height }}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Позначки"
          className="absolute top-full left-0 mt-1 max-h-56 min-w-56 overflow-auto rounded-popover border border-default bg-raised p-1 shadow-popover"
        >
          {suggestions.map((mark) => (
            <li
              key={mark.id}
              id={`${listId}-${mark.id}`}
              role="option"
              aria-selected={mark === active}
              // mousedown, а не click: інакше поле втратить фокус і закриється раніше
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(mark);
              }}
              className={cn('flex cursor-default items-baseline gap-2 rounded-control px-2 py-1.5 text-ui', mark === active && 'bg-hover')}
            >
              <span className={cn('min-w-6 font-[700]', tokenText(mark.colorToken))}>{mark.code}</span>
              <span className="text-secondary">{mark.meaning}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {conflict && !error ? (
        <p
          id={conflictId}
          role="status"
          className="absolute bottom-full left-0 mb-1 w-64 rounded-control border border-change bg-raised px-2 py-1.5 text-caption text-primary shadow-popover"
        >
          {conflict}
        </p>
      ) : null}
      {anomaly && !open && !error ? (
        <div
          id={anomalyId}
          role="status"
          data-testid="anomaly-hint"
          className="absolute top-full left-0 mt-1 flex w-max max-w-72 items-center gap-2 rounded-control border border-change bg-raised py-1 ps-2 pe-1 text-caption text-primary shadow-popover"
        >
          <span>
            Мабуть, <span className="figures font-[700]">{anomaly.suggestion}</span>? Enter — поставити.
          </span>
          <button
            type="button"
            tabIndex={-1}
            // mousedown, а не click: інакше поле втратить фокус і запише набране раніше
            onMouseDown={(event) => {
              event.preventDefault();
              anomaly.onAccept();
            }}
            className="rounded-[6px] px-2 py-0.5 font-[650] text-accent hover-fine:bg-hover"
          >
            Поставити {anomaly.suggestion}
          </button>
        </div>
      ) : null}
      {hint && !anomaly && !open && !error ? (
        <p id={hintId} className="absolute top-full left-0 mt-1 w-max max-w-64 rounded-control border border-default bg-raised px-2 py-1 text-caption text-secondary shadow-popover">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="absolute top-full left-0 mt-1 w-64 rounded-control border border-danger bg-raised px-2 py-1.5 text-caption text-danger shadow-popover">
          {error}
        </p>
      ) : null}
    </div>
  );
}
