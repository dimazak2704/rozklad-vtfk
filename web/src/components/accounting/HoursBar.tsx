import { Popover as RadixPopover } from 'radix-ui';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { AccountingRow } from '@/api/accounting';
import { HOVER_DELAY_MS } from '@/components/ui/Tooltip.helpers';
import { cn } from '@/lib/cn';
import { barScale, barSegments, segmentAt, statusSentence, type BarSegment, type BarSegmentKind } from './model';

interface HoursBarProps {
  row: AccountingRow;
  className?: string;
}

const pct = (value: number, scale: number) => `${Math.max(0, Math.min(100, (value / scale) * 100))}%`;

/** Штрихування «бракує до плану»: тонкі діагоналі приглушеним чорнилом — «тут мало б бути, а немає». */
const HATCH: CSSProperties = {
  backgroundImage: 'repeating-linear-gradient(135deg, var(--text-color-muted) 0 1px, transparent 1px 4px)',
};

/**
 * Вигляд частини смуги. Кожна частина тримає ≥ 3:1 до доріжки сама по собі: вичитане — суцільна заливка кольором
 * межі поля, заплановане — тонкий контур тим самим чорнилом, зайві пари — бурштин. Активна частина замість свого
 * контуру отримує контур основним чорнилом.
 */
function fillClass(segment: Pick<BarSegment, 'kind' | 'emphasis'>, active = false): string {
  const outline = active ? 'ring-1 ring-inset ring-[var(--text-color-primary)]' : 'ring-1 ring-inset ring-[var(--border-color-control)]';
  switch (segment.kind) {
    case 'shortfall':
    case 'plan':
      return active ? outline : '';
    case 'fact':
      return cn('bg-[var(--border-color-strong)]', active && outline);
    case 'planned':
      return outline;
    case 'surplus':
      return segment.emphasis ? cn('bg-[var(--text-decoration-color-change)]', active && outline) : outline;
  }
}

/** Взірець кольору для підказки й легенди — та сама заливка, що на смузі. */
function Swatch({ kind, emphasis = true }: { kind: BarSegmentKind; emphasis?: boolean }) {
  if (kind === 'plan') return <span aria-hidden="true" className="h-3 w-0.5 shrink-0 rounded-full bg-[var(--text-color-primary)]" />;
  return (
    <span
      aria-hidden="true"
      className={cn('h-2 w-4 shrink-0 rounded-[2px]', kind === 'shortfall' ? 'bg-sunken' : fillClass({ kind, emphasis }))}
      style={kind === 'shortfall' && emphasis ? HATCH : undefined}
    />
  );
}

/** Положення частини з проміжком 2 px до сусідньої: так кожна межа читається без контрасту між самими частинами. */
function segmentBox(segment: BarSegment, ranges: readonly BarSegment[], scale: number): CSSProperties {
  const gapStart = segment.from > 0 ? 1 : 0;
  const gapEnd = ranges.some((other) => other !== segment && other.from === segment.to) ? 1 : 0;
  return {
    insetInlineStart: `calc(${pct(segment.from, scale)} + ${gapStart}px)`,
    width: `max(0px, calc(${pct(segment.to - segment.from, scale)} - ${gapStart + gapEnd}px))`,
  };
}

/** Коли закрилась остання підказка смуги: сусідній рядок одразу відкриває свою, без затримки (як у `Tooltip`). */
let lastClosedAt = Number.NEGATIVE_INFINITY;

/**
 * План / факт / прогноз однією смугою в нейтральному чорнилі: суцільна частина — уже вичитано, контур —
 * заплановано далі, риска — план. Колір лише там, де є рішення, і лише коли стан рядка каже те саме: зайві пари —
 * бурштин («Перевищить»), нестача — штрихування («Не вистачить»).
 *
 * Кожна частина пояснює себе: мишею — підказка над частиною під курсором (інші тьмяніють), з клавіатури — фокус на
 * смузі й ←/→ між частинами, на дотик — тап по частині. Повний підсумок — у назві смуги для читача екрана.
 */
export function HoursBar({ row, className }: HoursBarProps) {
  const segments = useMemo(() => barSegments(row), [row]);
  const scale = barScale(row);
  const tipId = useId();
  const track = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const current = active === null ? undefined : segments[active];

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const openNow = (index: number) => {
    clearTimer();
    setActive(index);
    setOpen(true);
  };
  const hide = () => {
    clearTimer();
    if (open) lastClosedAt = Date.now();
    setOpen(false);
    setActive(null);
  };
  /** Миша: між частинами однієї смуги — одразу; на нову смугу — з затримкою, якщо щойно не було іншої підказки. */
  const point = (index: number) => {
    setActive(index);
    if (open) return;
    if (Date.now() - lastClosedAt < HOVER_DELAY_MS) openNow(index);
    else if (!timer.current) timer.current = setTimeout(() => setOpen(true), HOVER_DELAY_MS);
  };

  const indexAt = (clientX: number): number | null => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const rtl = track.current ? getComputedStyle(track.current).direction === 'rtl' : false;
    const share = (rtl ? rect.right - clientX : clientX - rect.left) / rect.width;
    // риска 2 px, тож ловимо її в смузі ±5 px
    return segmentAt(segments, share * scale, (5 / rect.width) * scale);
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'mouse') return;
    const index = indexAt(event.clientX);
    if (index !== null && index !== active) point(index);
    else if (index !== null && !open && !timer.current) point(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = segments.length - 1;
    const from = active ?? -1;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(last, from + 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(0, from - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape' && open) {
      event.stopPropagation();
      hide();
      return;
    }
    if (next === null) return;
    event.preventDefault();
    openNow(next);
  };

  const summary = `План ${row.plan} год, вичитано ${row.fact}, ще заплановано ${row.remaining}, прогноз ${row.forecast}. ${statusSentence(row)}.`;
  const ranges = segments.filter((s) => s.kind !== 'plan');
  const dimmed = current !== undefined;
  const anchorAt = current ? (current.from + current.to) / 2 : 0;

  return (
    <RadixPopover.Root open={open && current !== undefined} onOpenChange={(next) => (next ? undefined : hide())}>
      <button
        type="button"
        aria-label={summary}
        aria-describedby={open && current ? tipId : undefined}
        data-active={current?.kind}
        className={cn(
          'relative block w-full min-w-40 cursor-default rounded-tag py-2 text-start',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          className,
        )}
        onPointerMove={onPointerMove}
        onPointerLeave={(event) => event.pointerType === 'mouse' && hide()}
        onPointerDown={(event) => {
          lastPointer.current = event.pointerType;
        }}
        onClick={(event) => {
          // миша вже показала частину наведенням; дотик і перо — тап по частині; Enter і пробіл — показати чи сховати
          const pointer = lastPointer.current;
          lastPointer.current = null;
          if (pointer === 'mouse') return;
          if (event.detail === 0) {
            if (open) hide();
            else openNow(active ?? 0);
            return;
          }
          openNow(indexAt(event.clientX) ?? 0);
        }}
        onKeyUp={(event) => {
          // прийшли на смугу клавішею Tab (її відпускання вже тут): одразу показуємо першу частину — так видно, що
          // смугу можна гортати стрілками. Фокус кліком мишею чи скриптом підказки не відкриває.
          if (event.key === 'Tab' && !open) openNow(0);
        }}
        onBlur={hide}
        onKeyDown={onKeyDown}
      >
        <span ref={track} aria-hidden="true" className="relative block h-2 w-full overflow-hidden rounded-full bg-sunken">
          {ranges.map((segment) => (
            <span
              key={segment.kind}
              data-segment={segment.kind}
              data-emphasis={segment.emphasis || undefined}
              className={cn(
                'absolute inset-y-0 transition-opacity duration-150 motion-reduce:transition-none',
                segment.from <= 0 && 'rounded-s-full',
                fillClass(segment, current?.kind === segment.kind),
                dimmed && current?.kind !== segment.kind && 'opacity-60',
                current?.kind === segment.kind && 'z-[1]',
              )}
              style={{
                ...segmentBox(segment, ranges, scale),
                ...(segment.kind === 'shortfall' && segment.emphasis ? HATCH : null),
              }}
            />
          ))}
        </span>
        {/* риска плану: над доріжкою, не обрізана нею */}
        <span
          aria-hidden="true"
          data-segment="plan"
          className={cn(
            'absolute top-1.5 h-3 -translate-x-1/2 rounded-full bg-[var(--text-color-primary)] rtl:translate-x-1/2',
            current?.kind === 'plan' ? 'w-1' : 'w-0.5',
          )}
          style={{ insetInlineStart: pct(row.plan, scale) }}
        />
        {/* одна підказка на смугу: її якір їде до середини частини під курсором */}
        <RadixPopover.Anchor asChild>
          <span aria-hidden="true" className="pointer-events-none absolute top-2 h-2 w-0" style={{ insetInlineStart: pct(anchorAt, scale) }} />
        </RadixPopover.Anchor>
      </button>
      <RadixPopover.Portal>
        <RadixPopover.Content
          id={tipId}
          role="tooltip"
          side="top"
          align="center"
          sideOffset={8}
          collisionPadding={8}
          updatePositionStrategy="always"
          data-pass-through
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="anim-tooltip z-50 flex max-w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-0.5 rounded-control bg-raised px-2.5 py-1.5 text-meta text-secondary shadow-lift"
        >
          {current ? (
            <>
              <span className="flex items-center gap-2 font-semibold text-primary">
                <Swatch kind={current.kind} emphasis={current.emphasis} />
                <span>
                  {current.label} — <span className="figures">{current.hours}</span>&nbsp;год
                </span>
              </span>
              <span>{current.hint}</span>
            </>
          ) : null}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

const LEGEND: ReadonlyArray<{ kind: BarSegmentKind; label: string }> = [
  { kind: 'plan', label: 'план' },
  { kind: 'fact', label: 'вичитано' },
  { kind: 'planned', label: 'заплановано далі' },
  { kind: 'shortfall', label: 'бракує до плану' },
  { kind: 'surplus', label: 'понад план' },
];

/** Один рядок пояснення над таблицею: ті самі взірці, що на смузі «Хід» і в її підказках. */
export function HoursBarLegend({ className }: { className?: string }) {
  return (
    <ul aria-label="Позначки смуги «Хід»" className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted', className)}>
      {LEGEND.map((item) => (
        <li key={item.kind} className="inline-flex items-center gap-1.5">
          <Swatch kind={item.kind} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
