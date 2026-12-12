import { CalendarDays } from 'lucide-react';
import type { TimetableVersionDto } from '@/api/types';
import { Button } from '@/components/ui';
import { versionSentence } from '@/components/timetable/model/versions';
import { cn } from '@/lib/cn';
import { OpenOnComputer } from './OpenOnComputer';
import { publishedNote, qualitySentence, summaryFacts } from './timetable-summary';

interface TimetablePhoneSummaryProps {
  version: TimetableVersionDto;
  published: TimetableVersionDto | null;
  /** Жорсткі конфлікти зі свіжого аналізу (той самий запит, що в редакторі), інакше з версії. */
  hardCount: number;
  /** Відкрити сітку по днях для перегляду. */
  onShowGrid: () => void;
}

/**
 * Базовий розклад на телефоні (DEC-18): що це за версія, чи можна її опублікувати і головні числа якості.
 * Редагувати сітку з перетягуванням на 360 px неможливо, тож тут лише читання, а сітку по днях відкривають кнопкою.
 */
export function TimetablePhoneSummary({ version, published, hardCount, onShowGrid }: TimetablePhoneSummaryProps) {
  const quality = qualitySentence(version, hardCount);
  const note = publishedNote(version, published);
  return (
    <section aria-label="Зведення версії" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="text-body font-[650] text-primary">{versionSentence(version)}</p>
        <p className={cn('text-ui', quality.blocking ? 'font-[650] text-cancel' : 'text-secondary')}>{quality.text}</p>
        {note ? <p className="text-ui text-secondary">{note}</p> : null}
      </div>
      <dl className="flex flex-col rounded-panel border border-default bg-surface px-4">
        {summaryFacts(version).map((fact) => (
          <div key={fact.key} className="flex items-baseline justify-between gap-3 border-b border-separator py-2.5 last:border-b-0">
            <dt className="text-ui text-secondary">{fact.label}</dt>
            <dd className="text-ui font-[650] text-primary figures">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <Button variant="secondary" className="self-start" onClick={onShowGrid} iconStart={<CalendarDays aria-hidden="true" className="size-4" />}>
        Переглянути сітку по днях
      </Button>
      <OpenOnComputer>Перетягування пар, конфлікти по клітинках, порівняння версій і публікація — там.</OpenOnComputer>
    </section>
  );
}
