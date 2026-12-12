/**
 * Один журнал на сторінці «Стан журналів»: група й дисципліна, смужка годин, далі кожна проблема реченням і однією
 * дією поруч. Порожні пари — список дат, кожна з «Відмітити» (моя пара → перекличка саме цієї пари) або
 * «Відкрити» (чужа пара → стовпець у журналі). Від 768 px назва ліворуч, решта праворуч; на телефоні — стовпчиком.
 */
import { useState } from 'react';
import { Link } from 'react-router';
import type { JournalHealthIssue, JournalHealthRowDto, JournalHealthScope } from '@/api/journal-health';
import { Badge, Button, buttonClass } from '@/components/ui';
import { cn } from '@/lib/cn';
import { HealthBar } from './HealthBar';
import { barLabel, gradebookHref, healthBar, issueText, orphanLabel, pairLabel, progressLine, roleLabel, rollCallHref } from './model';

/** Скільки порожніх пар видно одразу; решта — за «Показати ще». */
const PAIRS_AT_ONCE = 3;

export interface HealthRowProps {
  row: JournalHealthRowDto;
  scope: JournalHealthScope;
  hoursPerPair: number;
  semesterId: string;
  onSync?: (gradebookId: string) => void;
  onCreateGradebooks?: (semesterId: string) => void;
  /** Id журналу, який зараз синхронізується, або `'create'` під час «Створити журнали». */
  busy?: string | null;
}

export function HealthRow({ row, scope, hoursPerPair, semesterId, onSync, onCreateGradebooks, busy }: HealthRowProps) {
  const bar = healthBar(row, hoursPerPair);
  const role = roleLabel(row);
  const headingId = `health-${row.gradebookId ?? `${row.group.id}-${row.discipline.id}`}`;
  const title = (
    <span className="min-w-0">
      <span className="block text-cell text-primary figures">{row.group.code}</span>
      <span className="block text-caption text-secondary">{row.discipline.name}</span>
    </span>
  );

  return (
    <li aria-labelledby={headingId} className="grid gap-x-8 gap-y-3 border-b border-separator py-5 md:grid-cols-[minmax(11rem,15rem)_minmax(0,1fr)]">
      <div className="flex items-start justify-between gap-3 md:flex-col md:justify-start md:gap-1.5">
        <h3 id={headingId} className="min-w-0 font-[inherit]">
          {row.gradebookId ? (
            <Link to={gradebookHref(scope, row.gradebookId)} className="group block rounded-control focus-visible:outline-2 focus-visible:outline-offset-2">
              <span className="block text-cell text-primary figures group-hover:underline group-hover:underline-offset-4">{row.group.code}</span>
              <span className="block text-caption text-secondary">{row.discipline.name}</span>
            </Link>
          ) : (
            title
          )}
        </h3>
        {role ? <Badge tone="neutral">{role}</Badge> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-2">
          <p className="text-ui text-primary figures">{progressLine(row)}</p>
          {bar ? <HealthBar bar={bar} label={barLabel(row, hoursPerPair)} /> : null}
        </div>
        {row.issues.length === 0 ? (
          <p className="text-caption text-muted">Усе гаразд: проведені пари відмічені.</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={`Що виправити: ${row.group.code}, ${row.discipline.shortName ?? row.discipline.name}`}>
            {row.issues.map((issue) => (
              <IssueItem
                key={issue}
                issue={issue}
                row={row}
                scope={scope}
                semesterId={semesterId}
                onSync={onSync}
                onCreateGradebooks={onCreateGradebooks}
                busy={busy}
              />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

interface IssueItemProps extends Omit<HealthRowProps, 'hoursPerPair'> {
  issue: JournalHealthIssue;
}

function IssueItem({ issue, row, scope, semesterId, onSync, onCreateGradebooks, busy }: IssueItemProps) {
  const action = issueAction({ issue, row, scope, semesterId, onSync, onCreateGradebooks, busy });
  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <p className="flex min-w-0 gap-2 text-ui text-secondary">
          <span aria-hidden="true" className={cn('mt-[0.4rem] size-1.5 shrink-0 rounded-full', issue === 'EMPTY_PAIRS' || issue === 'OUT_OF_SYNC' || issue === 'NO_GRADEBOOK' ? 'bg-[var(--fill-change)]' : 'bg-[var(--fill-muted)]')} />
          <span>{issueText(row, issue)}</span>
        </p>
        {action ? <div className="shrink-0 ps-3.5 sm:ps-0">{action}</div> : null}
      </div>
      {issue === 'EMPTY_PAIRS' ? <EmptyPairs row={row} scope={scope} /> : null}
      {issue === 'ORPHANED_COLUMNS' && row.journal.orphans.length > 1 ? (
        <ul className="flex flex-col gap-1 ps-3.5 text-caption text-secondary">
          {row.journal.orphans.slice(0, PAIRS_AT_ONCE).map((orphan) => (
            <li key={orphan.columnId}>
              {row.gradebookId ? (
                <Link className="underline-offset-4 hover:underline" to={gradebookHref(scope, row.gradebookId, orphan.columnId)}>
                  {orphanLabel(orphan)}
                </Link>
              ) : (
                orphanLabel(orphan)
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Одна дія проблеми, якщо вона є для цієї ролі; інакше — нічого (речення саме каже, до кого звернутися). */
function issueAction({ issue, row, scope, semesterId, onSync, onCreateGradebooks, busy }: IssueItemProps) {
  const link = (to: string, label: string, accessible?: string) => (
    <Link to={to} className={buttonClass({ variant: 'ghost', size: 'sm', className: '-ms-3 sm:ms-0' })} aria-label={accessible}>
      {label}
    </Link>
  );
  const subject = `${row.group.code}, ${row.discipline.shortName ?? row.discipline.name}`;
  switch (issue) {
    case 'ORPHANED_COLUMNS':
      return row.gradebookId ? link(gradebookHref(scope, row.gradebookId, row.journal.orphans[0]?.columnId), 'Відкрити стовпець', `Відкрити стовпець без пари: ${subject}`) : null;
    case 'OUT_OF_SYNC':
      if (scope !== 'admin' || !row.gradebookId || !onSync) return <span className="text-caption text-muted">Повідомте диспетчера</span>;
      return (
        <Button variant="ghost" size="sm" className="-ms-3 sm:ms-0" loading={busy === row.gradebookId} onClick={() => onSync(row.gradebookId!)} aria-label={`Синхронізувати з розкладом: ${subject}`}>
          Синхронізувати
        </Button>
      );
    case 'TOPIC_LAG':
      return row.gradebookId ? link(`/me/journal/${row.gradebookId}/plan`, 'План тем', `План тем: ${subject}`) : null;
    case 'BEHIND_PLAN':
      return scope === 'admin' ? link(`/admin/accounting?group=${encodeURIComponent(row.group.id)}`, 'Облік годин', `Облік годин групи ${row.group.code}`) : null;
    case 'NO_GRADEBOOK':
      return scope === 'admin' && onCreateGradebooks ? (
        <Button variant="ghost" size="sm" className="-ms-3 sm:ms-0" loading={busy === 'create'} onClick={() => onCreateGradebooks(semesterId)} aria-label={`Створити журнали семестру (зокрема ${subject})`}>
          Створити журнали
        </Button>
      ) : null;
    case 'EMPTY_PAIRS':
      return null;
  }
}

/** Порожні пари: найновіші першими, кожна зі своєю дією. */
function EmptyPairs({ row, scope }: { row: JournalHealthRowDto; scope: JournalHealthScope }) {
  const [expanded, setExpanded] = useState(false);
  const pairs = row.journal.emptyPairs;
  const shown = expanded ? pairs : pairs.slice(0, PAIRS_AT_ONCE);
  const hidden = row.journal.emptyCount - shown.length;
  const subject = `${row.group.code}, ${row.discipline.shortName ?? row.discipline.name}`;
  return (
    <div className="flex flex-col gap-1 ps-3.5">
      <ul className="flex flex-col">
        {shown.map((pair) => {
          const label = pairLabel(pair);
          const canMark = scope === 'me' && pair.mine;
          return (
            <li key={pair.columnId} className="flex min-h-11 items-center justify-between gap-3 border-t border-separator first:border-t-0 sm:min-h-9">
              <span className="text-ui text-primary figures">{label}</span>
              {canMark ? (
                <Link to={rollCallHref(pair)} className={buttonClass({ variant: 'secondary', size: 'sm' })} aria-label={`Відмітити присутність: ${label}, ${subject}`}>
                  Відмітити
                </Link>
              ) : row.gradebookId ? (
                <Link to={gradebookHref(scope, row.gradebookId, pair.columnId)} className={buttonClass({ variant: 'ghost', size: 'sm' })} aria-label={`Відкрити в журналі: ${label}, ${subject}`}>
                  Відкрити
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && !expanded && pairs.length > shown.length ? (
        <Button variant="link" size="sm" className="self-start" onClick={() => setExpanded(true)}>
          {`Показати ще ${Math.min(hidden, pairs.length - shown.length)}`}
        </Button>
      ) : null}
      {expanded && row.journal.emptyCount > pairs.length ? (
        <p className="text-caption text-muted">{`Показано останні ${pairs.length}; решта — у журналі.`}</p>
      ) : null}
    </div>
  );
}
