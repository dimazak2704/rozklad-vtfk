import { NotebookTabs, Send } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useJournalNow, useJournalToday, type JournalNowView, type NowPairDto } from '@/api/attendance';
import { isApiError } from '@/api/errors';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { ConflictList } from '@/components/attendance/ConflictList';
import { MarkPickerSheet } from '@/components/attendance/MarkPickerSheet';
import {
  absentRows,
  buildRows,
  groupsLine,
  nextTapValue,
  opsOfPair,
  pairTimeSentence,
  readOnlyText,
  serverNowOf,
  syncStatus,
  tapCycle,
  type RollCallRow,
} from '@/components/attendance/roll-call-model';
import { RollCallList } from '@/components/attendance/RollCallList';
import { SyncBadge } from '@/components/attendance/SyncBadge';
import { useRollCall } from '@/components/attendance/useRollCall';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import {
  BottomActionBar,
  Button,
  EmptyState,
  PageErrorBanner,
  PageHeader,
  Skeleton,
  StickySubHeader,
  buttonClass,
  notify,
  type MoreMenuItem,
} from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { formatInstantTime, formatWeekdayDate } from '@/lib/date';

const TITLE = 'Перекличка';

function Loading() {
  return (
    <div className="flex w-full max-w-2xl flex-col gap-6" aria-busy="true">
      <PageHeader title={TITLE} />
      <Skeleton className="h-16 w-full max-w-md" />
      <div className="flex flex-col gap-2">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

/** Шапка пари: дисципліна, хто на парі, тема; день — лише коли пара не сьогодні. */
function PairSummary({ pair, today }: { pair: NowPairDto; today: string }) {
  const first = pair.targets[0];
  const topic = pair.targets.find((target) => target.topic)?.topic ?? null;
  return (
    <section aria-labelledby="rc-pair" className="flex flex-col gap-1">
      {pair.date !== today ? <p className="text-caption text-secondary">{formatWeekdayDate(pair.date)}</p> : null}
      <h2 id="rc-pair" className="text-title text-balance text-primary">
        {first?.discipline.name ?? 'Пара'}
      </h2>
      <p className="text-ui text-secondary">
        <span className="figures">{groupsLine(pair.targets)}</span>
        {topic ? <span className="block text-pretty">{topic}</span> : null}
      </p>
    </section>
  );
}

/**
 * Відмітка присутності з телефона (J-05, ROADMAP 1-2b): поточна чи наступна пара одним списком, дотик —
 * присутній → «н» → «в», довгий дотик — усі позначки. Працює й без звʼязку: список береться зі знімка (24 год),
 * відмітки чекають у черзі на телефоні й ідуть на сервер, щойно зʼявиться мережа (DEC-19).
 */
export default function AttendanceNowPage() {
  const { user } = useCurrentUser();
  const owner = user?.id ?? null;
  const [params] = useSearchParams();
  const columnId = params.get('columnId') || null;
  const query = useJournalNow(owner, columnId);
  const today = useJournalToday(owner !== null);
  const view: JournalNowView | undefined = query.data;
  const pair = view?.now.pair ?? null;
  const marks = useMemo(() => view?.now.marks ?? [], [view]);
  const rollCall = useRollCall({ owner, marks });
  const { realNow } = useNow();
  const [picking, setPicking] = useState<RollCallRow | null>(null);

  useDocumentTitle(pair ? `${TITLE} — ${pair.pair} пара` : TITLE);

  // звʼязок повернувся, а на екрані збережений список: перечитати
  const { refetch } = query;
  const fromSnapshot = view?.source === 'snapshot';
  useEffect(() => {
    if (rollCall.online && fromSnapshot) void refetch();
  }, [rollCall.online, fromSnapshot, refetch]);

  if (!owner || query.isPending) return <Loading />;

  if (query.isError) {
    const missing = isApiError(query.error) && query.error.status === 404;
    return (
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <PageHeader title={TITLE} />
        {missing ? (
          <EmptyState
            title="Цієї пари немає серед ваших пар."
            action={
              <Link to="/me/journal/now" className={buttonClass({ variant: 'ghost' })}>
                Відкрити поточну пару
              </Link>
            }
          />
        ) : (
          <PageErrorBanner
            error={query.error}
            title={rollCall.online ? 'Не вдалося відкрити пару' : 'Немає звʼязку, а збереженого списку цієї пари на телефоні немає'}
            onRetry={() => void refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }

  const now = view as JournalNowView;
  const serverNow = serverNowOf(now, realNow.getTime());
  const pairOps = opsOfPair(pair, rollCall.ops);
  const status = syncStatus(pairOps, { online: rollCall.online, flushing: rollCall.flushing, savedOnce: rollCall.savedOnce });
  const offlineLine = fromSnapshot ? `Немає звʼязку — показуємо список, збережений о ${formatInstantTime(new Date(now.receivedAt).toISOString())}` : undefined;

  const otherPairs = (today.data?.pairs ?? []).filter((item) => !pair || item.pair !== pair.pair || item.date !== pair.date);
  const more: MoreMenuItem[] = [
    ...otherPairs.map((item) => ({
      label: `${item.pair} пара · ${item.targets[0]?.discipline.shortName ?? ''}${item.attendanceTaken ? '' : ', не відмічено'}`,
      to: `/me/journal/now?columnId=${encodeURIComponent(item.targets[0]?.columnId ?? '')}`,
    })),
    ...(pair && pair.targets[0]
      ? [
          {
            label: 'Відкрити журнал',
            icon: <NotebookTabs aria-hidden="true" />,
            to: `/me/journal/${pair.targets[0].gradebookId}`,
            separatorBefore: otherPairs.length > 0,
          },
        ]
      : []),
    ...(status.pending > 0 && rollCall.online ? [{ label: 'Надіслати зараз', icon: <Send aria-hidden="true" />, onSelect: rollCall.sendNow }] : []),
  ];

  if (!pair) {
    return (
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <PageHeader title={TITLE} meta={offlineLine} />
        <EmptyState
          title="Найближчими двома тижнями ваших пар немає."
          description="Коли зʼявиться пара, тут буде її список студентів."
          action={
            <Link to="/me" className={buttonClass({ variant: 'ghost' })}>
              Мій розклад
            </Link>
          }
        />
      </div>
    );
  }

  const rows = buildRows(pair, rollCall.ops, serverNow);
  const cycle = tapCycle(marks);
  const absent = absentRows(rows, marks);
  const time = pairTimeSentence(pair, serverNow);
  const anyWritable = rows.some((row) => row.writable);
  const reason = pair.targets.find((target) => !target.writable)?.readOnlyReason ?? null;
  const decisions = pairOps.filter((op) => op.state !== 'queued');

  const tap = (row: RollCallRow) => {
    if (!row.writable) return;
    navigator.vibrate?.(8);
    void rollCall.setMark(row.student, nextTapValue(row.markCode, cycle));
  };

  const allPresent = () => {
    const previous = absent.map((row) => ({ student: row.student, code: row.markCode }));
    for (const row of absent) void rollCall.setMark(row.student, null);
    notify.undo(previous.length === 1 ? 'Пропуск прибрано' : `Прибрано пропусків: ${previous.length}`, {
      onUndo: () => {
        for (const item of previous) void rollCall.setMark(item.student, item.code);
      },
    });
  };

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      <PageHeader title={TITLE} meta={offlineLine} more={more.length > 0 ? more : undefined} />
      <PairSummary pair={pair} today={now.now.date} />

      <div className="flex flex-col">
        <StickySubHeader
          title={
            <span className="figures">
              {pair.pair} пара{pair.startsAt && pair.endsAt ? <span className="font-[550] text-secondary">{`, ${pair.startsAt}–${pair.endsAt}`}</span> : null}
            </span>
          }
        >
          <span className={time.live ? 'text-ui font-[650] text-accent' : 'text-ui text-secondary'}>{time.text}</span>
        </StickySubHeader>

        {!anyWritable ? (
          <p className="py-3 text-ui text-secondary">
            {reason === 'PAIR_NOT_STARTED' && pair.startsAt ? `Відмітити можна з початку пари, о ${pair.startsAt}.` : readOnlyText(reason)}
          </p>
        ) : null}

        <ConflictList ops={decisions} students={pair.students} marks={marks} onKeepMine={(op) => void rollCall.keepMine(op)} onDiscard={(op) => void rollCall.discard(op)} />

        {rows.length === 0 ? (
          <EmptyState title="У списку пари немає студентів." className="py-6" />
        ) : (
          <div className={decisions.length > 0 ? 'mt-6' : undefined}>
            <RollCallList rows={rows} marks={marks} onTap={tap} onPick={setPicking} />
          </div>
        )}
      </div>

      {anyWritable ? (
        <BottomActionBar label="Збереження відмітки" status={<SyncBadge status={status} />}>
          <Button variant="secondary" disabled={absent.length === 0} onClick={allPresent}>
            Усі присутні
          </Button>
        </BottomActionBar>
      ) : null}

      <MarkPickerSheet
        open={picking !== null}
        onOpenChange={(open) => !open && setPicking(null)}
        studentName={picking?.student.student.fullName ?? ''}
        current={picking?.markCode ?? null}
        marks={marks}
        onPick={(code) => {
          if (picking) void rollCall.setMark(picking.student, code);
        }}
      />
    </div>
  );
}
