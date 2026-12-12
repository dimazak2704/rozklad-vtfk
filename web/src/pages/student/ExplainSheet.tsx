import type { ExplainSourceDto, StudentExplainDto, StudentMarkDto } from '@/api/student';
import { useStudentExplain } from '@/api/student';
import type { Uuid } from '@/api/types';
import { Dialog, DialogContent, ErrorState, LoadingRegion, Skeleton } from '@/components/ui';
import { formatDateRange, formatShortWeekdayDate } from '@/lib/date';
import { LESSON_KIND_LABEL } from '@/lib/labels';
import { countingSentence, formatNumber, SOURCE_NOTE } from './grades-model';

interface ExplainSheetProps {
  gradebookId: Uuid;
  /** The cell to explain; null — the sheet is closed. */
  columnId: Uuid | null;
  /** Shown as the title while the explanation loads. */
  title: string;
  marks: readonly StudentMarkDto[];
  onClose: () => void;
}

/**
 * «Як вийшла оцінка»: for a КП the grade unfolds into the entries that made it (each with its value), the
 * formula with rounding, the entries that did not count and why, and the teacher's reason for a hand-set value.
 * For a lesson cell, one sentence on how it enters the average. Bottom sheet on phones, dialog on desktop.
 */
export function ExplainSheet({ gradebookId, columnId, title, marks, onClose }: ExplainSheetProps) {
  const query = useStudentExplain(gradebookId, columnId);
  return (
    <Dialog open={columnId !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {columnId !== null ? (
        <DialogContent title={`Як вийшла оцінка · ${title}`} size="md">
          {query.isPending ? (
            <LoadingRegion label="Рахуємо…" className="flex flex-col gap-3">
              <Skeleton className="h-14 w-32" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-24 w-full" />
            </LoadingRegion>
          ) : query.isError ? (
            <ErrorState error={query.error} title="Пояснення не завантажено" onRetry={() => void query.refetch()} retrying={query.isFetching} size="sm" />
          ) : (
            <ExplainBody data={query.data} marks={marks} />
          )}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function sourceLabel(source: ExplainSourceDto): string {
  const when = source.date ? formatShortWeekdayDate(source.date) : 'без дати';
  const what = source.title ?? (source.lessonKind ? LESSON_KIND_LABEL[source.lessonKind].toLowerCase() : null);
  return what ? `${when} · ${what}` : when;
}

function sourceValue(source: ExplainSourceDto, marks: readonly StudentMarkDto[]): string {
  if (source.grade !== null) return String(source.grade);
  const mark = source.markId ? marks.find((m) => m.id === source.markId) : undefined;
  return mark?.code ?? '—';
}

export function ExplainBody({ data, marks }: { data: StudentExplainDto; marks: readonly StudentMarkDto[] }) {
  const breakdown = data.controlPeriod;
  const comment = data.column.cell?.comment;
  if (!breakdown) {
    const shown = data.column.cell?.grade ?? data.mark?.code ?? '—';
    return (
      <div className="flex flex-col gap-3">
        <p className="figures text-display text-primary" data-testid="explain-value">
          {shown}
        </p>
        <p className="text-body text-primary">{countingSentence(data.counting, data.countedValue, data.mark)}</p>
        {comment ? (
          <p className="border-s-2 border-separator ps-3 text-body text-secondary">
            <span className="sr-only">Коментар викладача: </span>«{comment}»
          </p>
        ) : null}
      </div>
    );
  }
  const period = breakdown.startsOn && breakdown.endsOn ? formatDateRange(breakdown.startsOn, breakdown.endsOn) : null;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-end gap-4">
        <p className="figures text-display leading-none text-primary" data-testid="explain-value">
          {formatNumber(breakdown.value, breakdown.decimals)}
        </p>
        <p className="pb-1 text-ui text-secondary">
          {breakdown.title}
          {period ? ` · ${period}` : ''}
        </p>
      </div>

      {breakdown.overridden ? (
        <div className="flex flex-col gap-1">
          <p className="text-body text-primary">Викладач поставив цю оцінку вручну.</p>
          {breakdown.overrideReason ? <p className="text-body text-secondary">Причина: {breakdown.overrideReason}</p> : null}
          {breakdown.computed !== null ? (
            <p className="text-caption text-secondary">За оцінками вийшло б {formatNumber(breakdown.computed, breakdown.decimals)}.</p>
          ) : null}
        </div>
      ) : breakdown.status === 'TOO_FEW_GRADES' ? (
        <p className="text-body text-primary">
          Замало оцінок: потрібно щонайменше {breakdown.minGrades}, є {breakdown.used.length}.
        </p>
      ) : breakdown.status === 'NO_GRADES' ? (
        <p className="text-body text-primary">У цьому періоді ще немає оцінок.</p>
      ) : null}

      {breakdown.formula ? (
        <p className="figures rounded-control bg-sunken px-3 py-2 text-ui text-primary [overflow-wrap:anywhere]" data-testid="explain-formula">
          {breakdown.formula}
        </p>
      ) : null}
      {breakdown.formula ? <p className="-mt-3 text-caption text-secondary">{roundingNote(breakdown.rounding, breakdown.decimals)}</p> : null}

      {breakdown.used.length > 0 ? (
        <SourceList title={`Враховано (${breakdown.used.length})`} sources={breakdown.used} marks={marks} counted />
      ) : null}
      {breakdown.skipped.length > 0 ? <SourceList title="Не вплинули" sources={breakdown.skipped} marks={marks} /> : null}
      {breakdown.excluded.length > 0 ? <SourceList title="Не входять у цей період" sources={breakdown.excluded} marks={marks} /> : null}
    </div>
  );
}

function roundingNote(rounding: 'HALF_UP' | 'FLOOR' | 'CEIL', decimals: number): string {
  const to = decimals === 0 ? 'до цілого' : `до ${decimals} знаків`;
  if (rounding === 'FLOOR') return `Округлення вниз ${to}.`;
  if (rounding === 'CEIL') return `Округлення вгору ${to}.`;
  return `Округлення ${to}: від ,50 — вгору.`;
}

function SourceList({ title, sources, marks, counted = false }: { title: string; sources: readonly ExplainSourceDto[]; marks: readonly StudentMarkDto[]; counted?: boolean }) {
  return (
    <section className="flex flex-col gap-1" aria-label={title}>
      <h3 className="text-ui font-semibold text-primary">{title}</h3>
      <ul className="flex flex-col">
        {sources.map((source, index) => (
          <li
            key={source.columnId}
            className="flex motion-safe:animate-[fade-in_200ms_var(--ease-out)_both] min-h-11 items-center gap-3 border-b border-separator py-2 last:border-b-0"
            style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
          >
            <span className="min-w-0 flex-1 text-ui text-primary first-letter:uppercase">{sourceLabel(source)}</span>
            {!counted && source.note ? <span className="shrink-0 text-caption text-secondary">{SOURCE_NOTE[source.note]}</span> : null}
            <span className={`figures w-8 shrink-0 text-end text-cell ${counted ? 'text-primary' : 'text-secondary line-through decoration-1'}`}>
              {counted && source.value !== null && source.grade === null ? formatNumber(source.value) : sourceValue(source, marks)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
