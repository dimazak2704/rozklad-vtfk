import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { usePublicGroups } from '@/api/public';
import type { PublicGroupDto } from '@/api/types';
import { paths } from '@/app/routes';
import { ErrorState, Skeleton, Tooltip, TooltipProvider, useErrorCovered } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { GroupTooltipContent } from '../GroupHint';
import { useStalled } from '../useStalled';
import { useRememberedGroup } from './useRememberedGroup';

/** Які курси людина тримає відкритими: `[4]`, `[1, 3]`. Немає запису — відкритий лише курс своєї групи. */
export const OPEN_COURSES_KEY = 'rozklad.home.openCourses';

function readOpenCourses(): number[] | null {
  try {
    const raw = localStorage.getItem(OPEN_COURSES_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is number => Number.isInteger(value)) : null;
  } catch {
    return null;
  }
}

function writeOpenCourses(courses: readonly number[]) {
  try {
    localStorage.setItem(OPEN_COURSES_KEY, JSON.stringify(courses));
  } catch {
    // сховище недоступне — вибір діє до перезавантаження
  }
}

function CourseGrid({ list, ownId }: { list: readonly PublicGroupDto[]; ownId: string | null }) {
  return (
    <TooltipProvider skipDelayDuration={0}>
      <ul className="-mx-2 grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))]">
        {list.map((group) => {
          const own = group.id === ownId;
          return (
            <li key={group.id}>
              {/* мишею — куди веде код і, коли відома, назва спеціальності; на дотик вона є на сторінці групи */}
              {/* ціль 44 px, а код — пігулка 32 px посередині: −2 px ставить підказку за 4 px над кодом */}
              <Tooltip content={<GroupTooltipContent group={group} />} align="start" sideOffset={-2}>
                <Link
                  to={paths.group(group.code)}
                  aria-current={own ? 'true' : undefined}
                  className={cn(
                    'group/code inline-flex h-11 min-w-11 items-center outline-none',
                    'font-display text-cell font-semibold tracking-[0.01em] figures',
                    own ? 'text-accent' : 'text-primary transition-colors duration-150 hover-fine:text-accent focus-visible:text-accent',
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-9 items-center rounded-control px-2 transition-colors',
                      'group-focus-visible/code:outline-2 group-focus-visible/code:outline-offset-0 group-focus-visible/code:outline-focus',
                      // натискання — пігулка на крок темніша; своя група тримає тонування й під мишею
                      own ? 'bg-selected group-active/code:bg-selected-hover' : 'group-hover/code:bg-surface group-active/code:bg-selected',
                    )}
                  >
                    <span className="u-line">{group.code}</span>
                  </span>
                </Link>
              </Tooltip>
            </li>
          );
        })}
      </ul>
    </TooltipProvider>
  );
}

function CourseDisclosure({
  course,
  list,
  ownId,
  open,
  onToggle,
}: {
  course: number;
  list: readonly PublicGroupDto[];
  ownId: string | null;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = useId();
  const count = countLabel(list.length, ['група', 'групи', 'груп']);
  return (
    <li className={cn('rounded-cell', open && 'bg-today-wash')}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${course} курс · ${count}`}
        aria-controls={panelId}
        onClick={onToggle}
        className="group/course flex min-h-12 w-full items-center gap-3 rounded-cell px-3 text-start text-body font-semibold text-primary transition-colors duration-150 hover-fine:bg-selected hover-fine:text-accent active:bg-selected-hover aria-expanded:text-accent sm:gap-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
      >
        <svg aria-hidden="true" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" className="size-6 shrink-0 text-accent">
          <g transform={`translate(0 ${2 * (4 - Math.min(4, course))})`}>
            <path d="M2.5 7 13 2l10.5 5L13 12Z" fill="currentColor" fillOpacity="0.14" />
            {[2, 3, 4].map((level) => level <= course && (
              <path key={level} d="m2.5 7 10.5 5 10.5-5" transform={`translate(0 ${4 * (level - 1)})`} />
            ))}
          </g>
        </svg>
        <span className="flex flex-1 items-center justify-between gap-2">
          {course} курс <span className="text-ui font-medium text-secondary">{count}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-[1.125rem] text-secondary transition-transform duration-200 group-aria-expanded/course:rotate-180" />
      </button>
      <div id={panelId} hidden={!open} className="anim-reveal px-5 pb-3">
        <CourseGrid list={list} ownId={ownId} />
      </div>
    </li>
  );
}

/**
 * «Усі групи» — чотири рядки курсів, а не стіна з 56 кодів. Курс розкривається на місці; відкриті курси
 * запамʼятовуються. Поки людина нічого не відкривала, відкритий лише курс її групи (на першому візиті —
 * жоден: спершу пошук, список — під рукою).
 */
export function GroupsDirectory({ className }: { className?: string }) {
  const groups = usePublicGroups();
  const stall = useStalled([groups]);
  const covered = useErrorCovered();
  const remembered = useRememberedGroup();
  const [stored, setStored] = useState(readOpenCourses);

  if (groups.isError && !groups.data && covered) return null;
  if (groups.isPending && stall) return null;
  let body;
  if (groups.isPending) {
    body = (
      <div className="flex flex-col gap-3" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-5 w-40" />
        ))}
      </div>
    );
  } else if (groups.isLoadingError) {
    body = <ErrorState error={groups.error} size="sm" align="start" onRetry={() => void groups.refetch()} retrying={groups.isFetching} />;
  } else {
    const courses = [...new Set(groups.data.map((g) => g.course))].sort((a, b) => a - b);
    const own = remembered ? (groups.data.find((g) => g.id === remembered.id) ?? null) : null;
    const open = stored ?? (own ? [own.course] : []);
    const toggle = (course: number) => {
      const next = open.includes(course) ? open.filter((c) => c !== course) : [...open, course].sort((a, b) => a - b);
      setStored(next);
      writeOpenCourses(next);
    };
    body = (
      <ul className="flex flex-col gap-1 rounded-panel border border-separator bg-surface p-1.5">
        {courses.map((course) => (
          <CourseDisclosure
            key={course}
            course={course}
            list={groups.data.filter((g) => g.course === course)}
            ownId={own?.id ?? null}
            open={open.includes(course)}
            onToggle={() => toggle(course)}
          />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="groups-heading" className={cn('flex min-w-0 flex-col gap-3', className)}>
      <h2 id="groups-heading" className="font-display text-title font-semibold text-primary">
        Усі групи
      </h2>
      {body}
    </section>
  );
}
