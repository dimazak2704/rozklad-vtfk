import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { isApiError } from '@/api/errors';
import { useCreateGradebooks, useJournalHealth, useSyncGradebook, type JournalHealthDto, type JournalHealthScope } from '@/api/journal-health';
import { NOT_LINKED_TO_TEACHER } from '@/api/timesheet';
import { HealthLegend } from '@/components/journal-health/HealthBar';
import { HealthRow } from '@/components/journal-health/HealthRow';
import { summary, visibleRows } from '@/components/journal-health/model';
import { Button, EmptyState, notify, PageErrorScope, PageHeader, SegmentedControl, Skeleton } from '@/components/ui';
import { formatDayMonth } from '@/lib/date';

type Show = 'issues' | 'all';

/**
 * «Стан журналів» (J-10): звірка «план → розклад → журнал» за семестр. Угорі — одне речення, скільки журналів
 * потребують уваги; нижче — журнали зі смужкою годин і кожна проблема з однією дією. Типово видно лише журнали з
 * проблемами (`?show=all` — усі). Викладач бачить свої журнали (`/me/journal/health`), диспетчер — увесь коледж
 * (`/admin/journal-health`) і може синхронізувати журнал з розкладом чи створити журнали з навантаження.
 */
export default function JournalHealthPage() {
  return <JournalHealth scope="me" />;
}

export function AdminJournalHealthPage() {
  return <JournalHealth scope="admin" />;
}

function JournalHealth({ scope }: { scope: JournalHealthScope }) {
  const [params, setParams] = useSearchParams();
  const show: Show = params.get('show') === 'all' ? 'all' : 'issues';
  const semesterId = params.get('semesterId');
  const health = useJournalHealth(scope, semesterId);
  const notLinked = isApiError(health.error) && health.error.code === NOT_LINKED_TO_TEACHER;

  const setShow = (next: Show) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (next === 'all') copy.set('show', 'all');
        else copy.delete('show');
        return copy;
      },
      { replace: true },
    );

  const filter = (
    <SegmentedControl<Show>
      aria-label="Які журнали показати"
      size="sm"
      value={show}
      onValueChange={setShow}
      options={[
        { value: 'issues', label: 'Потребують уваги' },
        { value: 'all', label: 'Усі' },
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Стан журналів" size="headline" controls={notLinked ? undefined : filter} />
      {notLinked ? (
        <EmptyState
          title="Обліковий запис ще не повʼязаний з викладачем."
          description="Стан журналів рахується з ваших пар. Попросіть диспетчера привʼязати обліковий запис."
        />
      ) : (
        <PageErrorScope queries={[health]}>
          {health.isPending ? <HealthSkeleton /> : health.data ? <HealthBody key={show} dto={health.data} scope={scope} show={show} onShowAll={() => setShow('all')} /> : null}
        </PageErrorScope>
      )}
    </div>
  );
}

function HealthSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Звіряємо журнали з розкладом">
      <Skeleton className="h-8 w-72 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      {[0, 1, 2].map((key) => (
        <div key={key} className="flex flex-col gap-3 border-b border-separator py-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-2.5 w-full rounded-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ))}
    </div>
  );
}

interface HealthBodyProps {
  dto: JournalHealthDto;
  scope: JournalHealthScope;
  show: Show;
  onShowAll: () => void;
}

/**
 * Скільки журналів малюємо одразу; решта — за «Показати ще». У диспетчера коледжу їх сотні (на стенді 623), і
 * сторінка з усіма рядками важила б десятки тисяч вузлів і понад 150 000 px висоти.
 */
const ROWS_AT_ONCE = 40;

function HealthBody({ dto, scope, show, onShowAll }: HealthBodyProps) {
  const sync = useSyncGradebook();
  const create = useCreateGradebooks();
  const { title, detail } = summary(dto);
  const rows = visibleRows(dto, show);
  // батько дає `key={show}`, тож перемикач «Потребують уваги / Усі» знову починає з першої порції
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const shown = rows.slice(0, limit);
  const more = Math.min(ROWS_AT_ONCE, rows.length - shown.length);
  const busy = sync.isPending ? (sync.variables ?? null) : create.isPending ? 'create' : null;
  const anyBar = dto.rows.some((row) => row.ledger !== null);

  const onSync = (gradebookId: string) =>
    sync.mutate(gradebookId, {
      onSuccess: (result) =>
        notify.success(
          result.inserted + result.relinked + result.moved + result.orphaned + result.deleted === 0
            ? 'Журнал уже збігався з розкладом'
            : 'Журнал синхронізовано з розкладом',
        ),
      onError: (error) => notify.error(error, 'Не вдалося синхронізувати журнал'),
    });
  const onCreateGradebooks = (semesterId: string) =>
    create.mutate(semesterId, {
      onSuccess: (result) => notify.success(result.sync.gradebooksCreated > 0 ? `Створено журналів: ${result.sync.gradebooksCreated}` : 'Усі журнали вже створено'),
      onError: (error) => notify.error(error, 'Не вдалося створити журнали'),
    });

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="health-summary" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="health-summary" className="text-title text-primary">
            {title}
          </h2>
          {detail ? <p className="max-w-[68ch] text-body text-secondary">{detail}</p> : null}
          <p className="text-caption text-muted">{`${dto.semester.name} · станом на ${formatDayMonth(dto.today)}`}</p>
        </div>
        {anyBar && rows.length > 0 ? <HealthLegend /> : null}
      </section>

      {dto.rows.length === 0 ? (
        <EmptyState
          size="sm"
          align="start"
          title={scope === 'admin' ? 'У семестрі ще немає журналів і навантаження.' : 'У вас у цьому семестрі немає журналів.'}
          description={scope === 'admin' ? 'Журнали зʼявляться, щойно буде навантаження або опубліковано розклад.' : 'Журнали зʼявляються з навантаження й розкладу.'}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          size="sm"
          align="start"
          title="Виправляти нічого."
          action={
            <Button size="sm" variant="ghost" onClick={onShowAll}>
              Показати всі журнали
            </Button>
          }
        />
      ) : (
        <section aria-labelledby="health-rows" className="flex flex-col">
          <h2 id="health-rows" className="sr-only">
            {show === 'all' ? 'Усі журнали' : 'Журнали, що потребують уваги'}
          </h2>
          <ul className="flex flex-col border-t border-separator">
            {shown.map((row) => (
              <HealthRow
                key={row.gradebookId ?? `${row.group.id}|${row.discipline.id}`}
                row={row}
                scope={scope}
                hoursPerPair={dto.hoursPerPair}
                semesterId={dto.semester.id}
                onSync={scope === 'admin' ? onSync : undefined}
                onCreateGradebooks={scope === 'admin' ? onCreateGradebooks : undefined}
                busy={busy}
              />
            ))}
          </ul>
          {more > 0 ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-5">
              <Button variant="secondary" size="sm" onClick={() => setLimit((current) => current + ROWS_AT_ONCE)}>
                {`Показати ще ${more}`}
              </Button>
              <span className="text-caption text-muted">{`Показано ${shown.length} з ${rows.length}`}</span>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}
