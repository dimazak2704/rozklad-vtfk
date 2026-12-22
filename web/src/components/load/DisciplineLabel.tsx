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
  /**
   * На дотику (без миші й підказок) показати повну назву переносом, а не обрізати. Для таблиць, де рядок нікуди
   * не веде (облік годин); у навантаженні дотик відкриває запис, і там повна назва вже є.
   */
  fullOnTouch?: boolean;
  className?: string;
}

/**
 * Дисципліна в таблицях навантаження й обліку: крапка кольору лінії, скорочення, під ним тихим рядком повна назва
 * (коли вона є) та особливості. Обрізаний рядок показує повний текст підказкою — лише коли його справді обрізано.
 */
export function DisciplineLabel({ discipline, extras = [], fullOnTouch = false, className }: DisciplineLabelProps) {
  const note = [...(hasFullName(discipline) ? [discipline.name] : []), ...extras].join(' · ');
  return (
    <span className={cn('flex min-w-0 flex-col', className)}>
      <span className="flex items-center gap-2">
        <span data-line={disciplineLine(discipline)} aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
        <span className="text-cell font-[650]">{discipline.shortName}</span>
      </span>
      {/* w-0 min-w-full: рядок займає ширину клітинки, але не задає її. Інакше таблиця (auto layout) бере повну назву
          за мінімальну ширину колонки, нічого не обрізає і виштовхує «Стан» та дії за правий край на планшеті.
          Під мишею обрізаний рядок показує підказку; на дотику підказки немає, тож з fullOnTouch назва переноситься
          цілком (і колонка бере ширину найдовшого слова, а не всього рядка, — слова не рвуться посередині) */}
      {note ? (
        <TruncatedText
          className={cn(
            'block w-0 min-w-full truncate ps-4 text-caption font-normal text-muted',
            fullOnTouch && 'pointer-coarse:w-auto pointer-coarse:whitespace-normal pointer-coarse:wrap-break-word',
          )}
        >
          {note}
        </TruncatedText>
      ) : null}
    </span>
  );
}
