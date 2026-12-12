import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, errorMessage } from '@/api/errors';
import { useSaveLessonTopic } from '@/api/gradebook';
import { invalidateTopicSuggestions, useAcceptSuggestions, useTopicSuggestions } from '@/api/topics';
import type { GradebookDto, Uuid } from '@/api/types';
import { Button, Drawer, DrawerContent, EmptyState, ErrorState, LoadingRegion, notify, SkeletonText, Textarea } from '@/components/ui';
import { formatShortWeekdayDate } from '@/lib/date';
import { plural } from '@/lib/labels';
import { cn } from '@/lib/cn';
import { isReadOnlyRole, lessonTopic, TOPIC_MAX, topicEditable } from '../grid-model';
import { lessonLogGroups, pairsLabel, partText, subgroupShort, type LessonLogRow } from './topic-model';
import { TopicProgressLine } from './TopicProgressLine';
import type { WithReason } from './useReasonGate';

export interface LessonLogPanelProps {
  /** Журнал з кешу сторінки: стовпці пар і записи про пари (теми). */
  gradebook: GradebookDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Причина для ADMIN (`writeNeedsReason`): `writer.withReason` журналу чи `useReasonGate` сторінки плану. */
  withReason: WithReason;
  /** Прибрати посилання «План тем» (панель відкрито з самої сторінки плану). */
  hidePlanLink?: boolean;
}

/** Скільки рядків розділу видно одразу; решта — за «Показати ще». */
const UPCOMING_VISIBLE = 3;
const WRITTEN_VISIBLE = 5;

/**
 * «Теми пар» (J-02): що записано в журнал занять, які пари до сьогодні ще без теми й що для них пропонує план
 * («теми-привиди» з пунктирною рамкою), і одна дія — «Прийняти всі до сьогодні». На широкому екрані — бічна
 * панель праворуч, на телефоні — шторка знизу. Тему кожної пари можна прийняти окремо або написати свою.
 */
export function LessonLogPanel({ gradebook, open, onOpenChange, withReason, hidePlanLink = false }: LessonLogPanelProps) {
  const gradebookId = gradebook.gradebook.id;
  const queryClient = useQueryClient();
  const suggestions = useTopicSuggestions(gradebookId, open);
  const accept = useAcceptSuggestions(gradebookId);
  const [accepted, setAccepted] = useState<ReadonlySet<Uuid>>(new Set());
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [showAllWritten, setShowAllWritten] = useState(false);
  const [editing, setEditing] = useState<Uuid | null>(null);

  // журнал змінився (тема пари в сітці, інша вкладка, нова пара): підказки рахуються з нього — перечитати
  // (лише коли ревізія справді змінилася: перше відкриття й так читає підказки)
  const seenRevision = useRef(gradebook.revision);
  useEffect(() => {
    if (seenRevision.current === gradebook.revision) return;
    seenRevision.current = gradebook.revision;
    invalidateTopicSuggestions(queryClient, gradebookId);
  }, [gradebook.revision, gradebookId, queryClient]);

  const data = suggestions.data;
  const groups = useMemo(
    () => (data ? lessonLogGroups(gradebook.columns, gradebook.log, data.suggestions, data.today) : null),
    [data, gradebook.columns, gradebook.log],
  );
  const canWrite = !isReadOnlyRole(gradebook.gradebook.role) && gradebook.gradebook.role !== 'SUBSTITUTE';
  const canAccept = Boolean(data?.editable && canWrite);

  const runAccept = (body: { columnIds?: Uuid[]; until?: string }, label: string) => {
    if (!data) return;
    withReason((reason) =>
      accept.mutate(
        { version: data.planVersion, ...body, reason },
        {
          onSuccess: (result) => {
            setAccepted(new Set(result.logs.map((log) => log.columnId)));
            notify.success(result.accepted === 0 ? 'Нових тем для прийняття немає' : `${label}: ${pairsLabel(result.accepted)}`);
          },
          onError: (error) => {
            if (error instanceof ApiError && error.isConflict) {
              notify.warning('План тем щойно змінився. Підказки оновлено — перегляньте їх ще раз.');
              return;
            }
            notify.error(error, 'Теми не прийнято');
          },
        },
      ),
    );
  };

  const dueCount = groups?.due.length ?? 0;
  const footer =
    canAccept && dueCount > 0 ? (
      <>
        {!hidePlanLink ? <PlanLink gradebookId={gradebookId} /> : null}
        <Button variant="primary" loading={accept.isPending} onClick={() => runAccept({ until: data?.today }, 'Теми записано')}>
          Прийняти всі до сьогодні
        </Button>
      </>
    ) : !hidePlanLink ? (
      <PlanLink gradebookId={gradebookId} />
    ) : undefined;

  return (
    <Drawer direction="right" open={open} onOpenChange={onOpenChange}>
      <DrawerContent side="right" title="Теми пар" description={`${gradebook.gradebook.discipline.shortName} · ${gradebook.gradebook.group.code}`} footer={footer}>
        {suggestions.isError ? (
          <ErrorState error={suggestions.error} onRetry={() => void suggestions.refetch()} retrying={suggestions.isFetching} />
        ) : !data || !groups ? (
          <LoadingRegion label="Завантажуємо теми пар…">
            <SkeletonText lines={6} />
          </LoadingRegion>
        ) : (
          <div className="flex flex-col gap-6">
            <TopicProgressLine progress={data.progress} />
            {data.progress.topics === 0 ? (
              <EmptyState
                align="start"
                size="sm"
                title="План тем порожній — підказувати теми ще нема з чого."
                action={
                  !hidePlanLink && canAccept ? (
                    <Button asChild variant="ghost" size="sm">
                      <Link to={`/me/journal/${gradebookId}/plan`}>Скласти план тем</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : null}

            {groups.due.length > 0 ? (
              <PanelSection title={`${pairsLabel(groups.due.length)} без теми до сьогодні`}>
                {groups.due.map((row) => (
                  <GhostRow
                    key={row.column.id}
                    row={row}
                    canAccept={canAccept}
                    busy={accept.isPending}
                    onAccept={() => runAccept({ columnIds: [row.column.id] }, 'Тему записано')}
                  />
                ))}
              </PanelSection>
            ) : data.progress.topics > 0 ? (
              <p className="flex items-center gap-2 text-ui text-secondary">
                <Check aria-hidden="true" className="size-4 shrink-0 text-add" />
                Усі пари до сьогодні мають теми.
              </p>
            ) : null}

            {groups.upcoming.length > 0 ? (
              <PanelSection title="Далі за планом">
                {(showAllUpcoming ? groups.upcoming : groups.upcoming.slice(0, UPCOMING_VISIBLE)).map((row) => (
                  <GhostRow key={row.column.id} row={row} canAccept={false} busy={false} onAccept={() => undefined} />
                ))}
                <MoreToggle hidden={groups.upcoming.length - UPCOMING_VISIBLE} shown={showAllUpcoming} onToggle={() => setShowAllUpcoming((v) => !v)} />
              </PanelSection>
            ) : null}

            {groups.written.length > 0 ? (
              <PanelSection title="Записані теми">
                {(showAllWritten ? groups.written : groups.written.slice(0, WRITTEN_VISIBLE)).map((row) => (
                  <WrittenRow
                    key={row.column.id}
                    row={row}
                    gradebook={gradebook}
                    fresh={accepted.has(row.column.id)}
                    editable={canWrite && topicEditable(row.column)}
                    editing={editing === row.column.id}
                    onEdit={(next) => setEditing(next ? row.column.id : null)}
                    withReason={withReason}
                  />
                ))}
                <MoreToggle hidden={groups.written.length - WRITTEN_VISIBLE} shown={showAllWritten} onToggle={() => setShowAllWritten((v) => !v)} />
              </PanelSection>
            ) : null}

            {groups.bare.length > 0 ? (
              <p className="text-caption text-secondary">
                Ще {pairsLabel(groups.bare.length)} до сьогодні без теми: для {plural(groups.bare.length, ['неї', 'них', 'них'])} у плані тем уже
                нічого не лишилося. Тему можна вписати в шапці стовпця журналу.
              </p>
            ) : null}
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function PlanLink({ gradebookId }: { gradebookId: Uuid }) {
  return (
    <Button asChild variant="ghost">
      <Link to={`/me/journal/${gradebookId}/plan`}>План тем</Link>
    </Button>
  );
}

function PanelSection({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="text-heading text-primary">
        {title}
      </h3>
      <ul className="flex flex-col divide-y divide-separator">{children}</ul>
    </section>
  );
}

function MoreToggle({ hidden, shown, onToggle }: { hidden: number; shown: boolean; onToggle: () => void }) {
  if (hidden <= 0) return null;
  return (
    <li className="pt-1">
      <Button variant="ghost" size="sm" onClick={onToggle} aria-expanded={shown}>
        {shown ? 'Згорнути' : `Показати ще ${hidden}`}
      </Button>
    </li>
  );
}

/** Дата й пара: «Пн, 16.11» і «2 пара · 1 п/г» — колонкою ліворуч, однією шириною в усіх рядках. */
function PairStamp({ row }: { row: LessonLogRow }) {
  const subgroup = subgroupShort(row.column.subgroupNumber);
  return (
    <span className="flex w-20 shrink-0 flex-col pt-0.5">
      <span className="figures text-ui text-primary">{formatShortWeekdayDate(row.column.date)}</span>
      <span className="text-caption text-secondary">
        <span className="figures">{row.column.pair ?? ''}</span> пара{subgroup ? ` · ${subgroup}` : ''}
      </span>
    </span>
  );
}

/**
 * Пара без теми з підказкою плану: тема-привид у пунктирній рамці (ще не записана — форма, а не лише колір),
 * частина багатопарної теми, «Прийняти» праворуч.
 */
function GhostRow({ row, canAccept, busy, onAccept }: { row: LessonLogRow; canAccept: boolean; busy: boolean; onAccept: () => void }) {
  const suggestion = row.suggestion;
  if (!suggestion) return null;
  const part = partText(suggestion);
  return (
    <li className="group flex items-start gap-3 py-3" data-testid="ghost-topic">
      <PairStamp row={row} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="rounded-cell border border-dashed border-control px-2.5 py-1.5 text-ui text-secondary [overflow-wrap:anywhere]">
          {suggestion.title}
        </span>
        <span className="text-meta text-muted">за планом{part ? ` · ${part}` : ''}</span>
      </span>
      {canAccept ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={onAccept}
          aria-label={`Прийняти тему «${suggestion.topic}» для пари ${formatShortWeekdayDate(row.column.date)}, ${row.column.pair ?? ''} пара`}
          className="shrink-0"
        >
          Прийняти
        </Button>
      ) : null}
    </li>
  );
}

interface WrittenRowProps {
  row: LessonLogRow;
  gradebook: GradebookDto;
  fresh: boolean;
  editable: boolean;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  withReason: WithReason;
}

/** Пара з темою; щойно прийнята — тихо підсвічується один раз. Тему можна змінити тут же (без діалогу над шторкою). */
function WrittenRow({ row, gradebook, fresh, editable, editing, onEdit, withReason }: WrittenRowProps) {
  return (
    <li className={cn('relative isolate flex items-start gap-3 py-3', fresh && 'anim-arrive')}>
      <PairStamp row={row} />
      {editing ? (
        <TopicEditor row={row} gradebook={gradebook} onDone={() => onEdit(false)} withReason={withReason} />
      ) : (
        <>
          <span className={cn('min-w-0 flex-1 pt-0.5 text-ui text-primary [overflow-wrap:anywhere]', fresh && 'anim-word-in')}>{row.topic}</span>
          {editable ? (
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onEdit(true)} aria-label={`Змінити тему пари ${formatShortWeekdayDate(row.column.date)}, ${row.column.pair ?? ''} пара`}>
              Змінити
            </Button>
          ) : null}
        </>
      )}
    </li>
  );
}

function TopicEditor({ row, gradebook, onDone, withReason }: { row: LessonLogRow; gradebook: GradebookDto; onDone: () => void; withReason: WithReason }) {
  const save = useSaveLessonTopic(gradebook.gradebook.id);
  const [text, setText] = useState(row.topic ?? '');
  const [error, setError] = useState<string | null>(null);
  const tooLong = text.trim().length > TOPIC_MAX;
  const errorId = useId();

  const submit = () => {
    if (tooLong) return;
    // версія — з живого журналу: якщо тему тим часом змінили, PUT дасть 409, і людина побачить чужий текст
    const current = gradebook.log.find((log) => log.columnId === row.column.id);
    withReason((reason) =>
      save.mutate(
        { columnId: row.column.id, body: { topic: text.trim() || null, version: current?.version ?? null, reason } },
        {
          onSuccess: () => {
            notify.success(text.trim() ? 'Тему пари збережено' : 'Тему пари прибрано');
            onDone();
          },
          onError: (failure) =>
            setError(
              failure instanceof ApiError && failure.isConflict
                ? `Тему щойно змінив хтось інший: «${lessonTopic(current) ?? 'без теми'}». Перевірте й збережіть ще раз.`
                : errorMessage(failure),
            ),
        },
      ),
    );
  };

  return (
    <form
      className="flex min-w-0 flex-1 flex-col gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label="Тема пари"
        aria-describedby={error || tooLong ? errorId : undefined}
        aria-invalid={tooLong || undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={2}
        autoFocus
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onDone();
          }
        }}
      />
      {error || tooLong ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {tooLong ? `Не більше ${TOPIC_MAX} символів` : error}
        </p>
      ) : null}
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="secondary" loading={save.isPending} disabled={tooLong}>
          Зберегти
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Скасувати
        </Button>
      </span>
    </form>
  );
}
