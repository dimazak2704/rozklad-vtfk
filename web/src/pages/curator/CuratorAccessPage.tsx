import { Megaphone, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { IssuedClaimDto } from '@/api/claims';
import { useCuratorAccess, useIssueCuratorClaim, type GroupAccessDto, type StudentAccessDto } from '@/api/curator-access';
import { useTelegramEnabled } from '@/api/meta';
import { IssuedCodeDialog, ReminderDialog } from '@/components/curator-access/AccessDialogs';
import { AccessRing } from '@/components/curator-access/AccessRing';
import {
  canIssueCode,
  filterAccess,
  headline,
  parseAccessFilter,
  pendingCount,
  replacesOpenCode,
  restSentence,
  studentLine,
  telegramSentence,
} from '@/components/curator-access/access-model';
import { CuratorTabs } from '@/components/curator/CuratorTabs';
import { Button, Input, LoadingRegion, PageErrorScope, PageHeader, RowActions, SegmentedControl, Skeleton, notify } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatLongDate } from '@/lib/date';
import { confirm } from '@/stores/confirm';

/**
 * Доступи студентів групи (C-08, лейн 3-3b): кільце «24/31 підключено» з реченням про решту, список групи зі станом
 * кожного словами й код доступу для першого входу з «⋯» рядка. «Нагадати» дає текст для чату групи без імен.
 * Фільтр і пошук живуть в адресі.
 */
export default function CuratorAccessPage() {
  const { groupId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const access = useCuratorAccess(groupId);
  const issue = useIssueCuratorClaim(groupId);
  const telegramOn = useTelegramEnabled();
  const [issued, setIssued] = useState<IssuedClaimDto | null>(null);
  const [reminding, setReminding] = useState(false);
  const filter = parseAccessFilter(params.get('show'));
  const query = params.get('q') ?? '';
  const data = access.data;
  const rows = useMemo(() => (data ? filterAccess(data.students, filter, query) : []), [data, filter, query]);
  const pending = data ? pendingCount(data.counts) : 0;

  const update = (key: 'show' | 'q', value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === 'all') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  const issueFor = async (row: StudentAccessDto) => {
    if (replacesOpenCode(row)) {
      const ok = await confirm({
        title: 'Створити новий код?',
        description: `Чинний код ${row.student.shortName} перестане діяти одразу. Якщо листок уже в студента, він більше не спрацює.`,
        confirmLabel: 'Створити новий',
      });
      if (!ok) return;
    }
    try {
      setIssued(await issue.mutateAsync(row.student.id));
    } catch (error) {
      notify.error(error, 'Код не створено');
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={data ? `Доступи ${data.group.code}` : 'Доступи групи'}
        size="headline"
        meta={data ? <span>{`на ${formatLongDate(data.asOf)}`}</span> : undefined}
        primaryAction={
          data && pending > 0 ? (
            <Button variant="primary" iconStart={<Megaphone aria-hidden="true" className="size-4" />} onClick={() => setReminding(true)}>
              Нагадати
            </Button>
          ) : undefined
        }
      />
      <CuratorTabs groupId={groupId} />
      <PageErrorScope queries={[access]}>
        {access.isError ? null : access.isPending ? (
          <AccessSkeleton />
        ) : data ? (
          <>
            <Summary data={data} />
            {data.counts.total > 0 ? (
              <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <SegmentedControl<'all' | 'pending'>
                  value={filter}
                  onValueChange={(value) => update('show', value)}
                  options={[
                    { value: 'all', label: `Усі · ${data.counts.total}` },
                    { value: 'pending', label: `Не входять · ${pending}` },
                  ]}
                  aria-label="Кого показати"
                />
                <label className="relative min-w-0 md:ml-auto md:w-72">
                  <span className="sr-only">Пошук студента</span>
                  <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
                  <Input type="search" value={query} onChange={(event) => update('q', event.target.value)} placeholder="Прізвище" className="w-full pl-9" />
                </label>
              </div>
            ) : null}
            {data.counts.total === 0 ? null : rows.length === 0 ? (
              <p className="text-ui text-secondary text-pretty" role="status">
                {query ? `Нікого не знайдено за «${query}».` : 'Усі студенти групи вже входять до кабінету.'}
              </p>
            ) : (
              <ul className="flex flex-col" aria-label="Студенти групи">
                {rows.map((row) => (
                  <AccessRow key={row.student.id} row={row} busy={issue.isPending && issue.variables === row.student.id} onIssue={() => void issueFor(row)} />
                ))}
              </ul>
            )}
            <ReminderDialog data={data} open={reminding} onOpenChange={setReminding} telegramOn={telegramOn} />
          </>
        ) : null}
      </PageErrorScope>
      <IssuedCodeDialog claim={issued} onClose={() => setIssued(null)} />
    </div>
  );
}

/** Кільце й три речення: скільки входить, хто ще ні, як із Telegram. */
function Summary({ data }: { data: GroupAccessDto }) {
  const rest = restSentence(data.counts);
  const telegram = telegramSentence(data);
  if (data.counts.total === 0) return <p className="text-body text-secondary">{headline(data.counts)}</p>;
  return (
    <section aria-label="Підключення групи" className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
      <AccessRing counts={data.counts} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-heading font-semibold text-balance text-primary">{headline(data.counts)}</p>
        {rest ? <p className="text-body text-pretty text-secondary">{rest}</p> : null}
        {telegram ? <p className="text-ui text-pretty text-secondary">{telegram}</p> : null}
      </div>
    </section>
  );
}

function AccessRow({ row, busy, onIssue }: { row: StudentAccessDto; busy: boolean; onIssue: () => void }) {
  const issuable = canIssueCode(row);
  const quiet = row.stage === 'CONNECTED';
  return (
    <li data-stage={row.stage} className="group flex min-h-16 min-w-0 items-center gap-3 border-b border-separator px-2 py-3 last:border-b-0">
      <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', DOT[row.stage])} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-cell font-semibold text-pretty text-primary">{row.student.fullName}</span>
        <span className={cn('text-caption text-pretty', quiet ? 'text-muted' : row.stage === 'DISABLED' ? 'text-danger' : 'text-secondary')}>
          {studentLine(row)}
        </span>
      </span>
      {busy ? <span className="text-caption text-secondary">Створюємо код…</span> : null}
      {issuable ? (
        <RowActions
          rowLabel={row.student.fullName}
          actions={[{ label: replacesOpenCode(row) ? 'Новий код доступу' : 'Видати код доступу', onSelect: onIssue, disabled: busy }]}
        />
      ) : null}
    </li>
  );
}

/** Форма знака, а не лише колір: повне коло — входить, кільце — запрошено, порожнє — без доступу, риска — вимкнено. */
const DOT: Record<StudentAccessDto['stage'], string> = {
  CONNECTED: 'bg-[var(--text-color-primary)]',
  INVITED: 'border-2 border-[var(--text-color-secondary)]',
  NO_ACCESS: 'border-[1.5px] border-dashed border-[var(--text-color-secondary)]',
  DISABLED: 'h-0.5 rounded-none bg-[var(--text-color-danger)]',
};

function AccessSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо доступи групи…" className="flex flex-col gap-5">
      <div className="flex items-center gap-5">
        <Skeleton className="size-28 rounded-full" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
        </div>
      </div>
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </LoadingRegion>
  );
}
