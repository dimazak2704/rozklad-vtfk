import type { CuratorOverviewDto } from '@/api/curator';
import { cn } from '@/lib/cn';
import { factsOf } from './model';

/**
 * Чотири факти про групу (2×2 на телефоні, у рядок на широкому екрані): кожен — число з іменником і одне речення,
 * а нуль сказано словами. Червоним лише факт про пороги, коли хтось перейшов другий.
 */
export function OverviewFacts({ data }: { data: CuratorOverviewDto }) {
  return (
    <ul aria-label="Коротко про групу" className="grid grid-cols-2 gap-x-4 gap-y-6 lg:grid-cols-4">
      {factsOf(data).map((fact) => (
        <li key={fact.id} data-fact={fact.id} className="flex min-w-0 flex-col gap-1 border-t border-separator pt-3">
          <p className={cn('flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-primary', fact.tone === 'danger' && 'text-danger')}>
            {fact.figure ? <span className="figures text-[2rem] leading-none font-semibold sm:text-[2.5rem]">{fact.figure}</span> : null}
            <span className={cn('text-pretty', fact.figure ? 'text-ui font-semibold' : 'text-heading font-semibold')}>{fact.noun}</span>
          </p>
          <p className="text-caption text-secondary text-pretty">{fact.caption}</p>
        </li>
      ))}
    </ul>
  );
}
