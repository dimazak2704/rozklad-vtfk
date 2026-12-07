import { TruncatedText } from '@/components/ui';
import { cn } from '@/lib/cn';
import { disciplineLine } from '@/lib/discipline-color';
import { hasFullName } from './discipline-name';

interface DisciplineLike {
  id: string;
  shortName: string;
  name: string;
  color: string | null;
}

interface DisciplineLabelProps {
  discipline: DisciplineLike;
  /** Особливості запису після назви: «залік · за підгрупами». */
  extras?: readonly string[];
  className?: string;
}

/**
 * Дисципліна в таблицях навантаження й обліку: крапка кольору лінії, скорочення, під ним тихим рядком повна назва
 * (коли вона є) та особливості. Обрізаний рядок показує повний текст підказкою — лише коли його справді обрізано.
 */
export function DisciplineLabel({ discipline, extras = [], className }: DisciplineLabelProps) {
  const note = [...(hasFullName(discipline) ? [discipline.name] : []), ...extras].join(' · ');
  return (
    <span className={cn('flex min-w-0 flex-col', className)}>
      <span className="flex items-center gap-2">
        <span data-line={disciplineLine(discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
        <span className="text-cell font-[650]">{discipline.shortName}</span>
      </span>
      {note ? <TruncatedText className="block truncate ps-4 text-caption font-normal text-muted">{note}</TruncatedText> : null}
    </span>
  );
}
