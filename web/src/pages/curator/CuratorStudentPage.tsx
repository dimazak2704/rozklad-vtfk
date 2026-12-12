import { ChevronRight, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useGroupLabels, useRemoveLabel, useStudentCard, type StudentCardDto, type StudentLabelDto } from '@/api/curator';
import { isApiError } from '@/api/errors';
import { usePublicMeta } from '@/api/meta';
import { formatAverage, labelTone, SCALE_SHORT } from '@/components/curator/insight';
import { curatorPages, hoursSentence, levelWord, scopeWords } from '@/components/curator/labels';
import { LabelDialog } from '@/components/curator/LabelDialog';
import { NotesPanel } from '@/components/curator/NotesPanel';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  LoadingRegion,
  PageErrorScope,
  PageHeader,
  Section,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatLongDate, formatNumericDate } from '@/lib/date';
import { confirm } from '@/stores/confirm';

type CardTab = 'overview' | 'grades' | 'notes';
const parseTab = (raw: string | null): CardTab => (raw === 'grades' || raw === 'notes' ? raw : 'overview');

/**
 * Картка студента для куратора (C-05): чому «у ризику», пропуски за семестр, оцінки з посиланнями в журнали,
 * мітки групи й особисті нотатки. Вкладки прилипають під шапкою; вибрана — в адресі (`?tab=notes`).
 */
export default function CuratorStudentPage() {
  const { groupId = '', studentId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const meta = usePublicMeta();
  const semester = meta.data?.semester ?? undefined;
  const card = useStudentCard(groupId, studentId, semester?.id);
  const tab = parseTab(params.get('tab'));
  const noteInput = useRef<HTMLTextAreaElement | null>(null);
  const data = card.data;
  const notFound = isApiError(card.error) && card.error.status === 404;

  const setTab = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === 'overview') next.delete('tab');
    else next.set('tab', value);
    setParams(next, { replace: true });
  };

  // кнопка в шапці зникає на вкладці нотаток: фокус переходить у поле, щойно воно змонтується,
  // інакше він падає на <body> і набране після кліку губиться
  const [focusNote, setFocusNote] = useState(false);

  const addNote = () => {
    setFocusNote(true);
    setTab('notes');
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={data ? data.student.fullName : 'Картка студента'}
        size="headline"
        meta={data ? <span>{`${data.group.code} · ${data.semester.name}`}</span> : undefined}
        primaryAction={data && tab !== 'notes' ? <Button variant="primary" onClick={addNote}>Додати нотатку</Button> : undefined}
      />
      {notFound ? (
        <EmptyState
          title="Такого студента немає у ваших групах."
          description="Можливо, він перейшов в іншу групу. Перевірте список студентів."
          action={
            <Link to={curatorPages.students(groupId)} className="text-ui font-semibold text-accent">
              До списку студентів
            </Link>
          }
        />
      ) : (
        <PageErrorScope queries={[meta, card]}>
          {meta.isError || card.isError ? null : meta.isPending || card.isLoading ? (
            <LoadingRegion label="Завантажуємо картку…" className="flex flex-col gap-4">
              <Skeleton className="h-11 w-72" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </LoadingRegion>
          ) : !semester ? (
            <EmptyState title="Зараз немає навчального семестру." description="Картка зʼявиться, коли диспетчер почне семестр." />
          ) : data ? (
            <Tabs value={tab} onValueChange={setTab} className="flex min-w-0 flex-col gap-6">
              {/* вкладки прилипають під шапкою макета (`--sticky-top`), тло суцільне — як StickySubHeader */}
              <div className="sticky top-(--sticky-top) z-20 -mt-2 bg-canvas pt-2">
                <TabsList aria-label="Розділи картки">
                  <TabsTrigger value="overview">Огляд</TabsTrigger>
                  <TabsTrigger value="grades">Оцінки</TabsTrigger>
                  <TabsTrigger value="notes" count={data.notes.length || undefined}>
                    Нотатки
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="overview" className="flex flex-col gap-8 outline-none">
                <OverviewTab data={data} groupId={groupId} />
              </TabsContent>
              <TabsContent value="grades" className="outline-none">
                <GradesTab data={data} />
              </TabsContent>
              <TabsContent value="notes" className="outline-none">
                <NotesPanel
                  groupId={groupId}
                  studentId={data.student.id}
                  notes={data.notes}
                  inputRef={noteInput}
                  onMountFocus={focusNote ? () => setFocusNote(false) : undefined}
                />
              </TabsContent>
            </Tabs>
          ) : null}
        </PageErrorScope>
      )}
    </div>
  );
}

function OverviewTab({ data, groupId }: { data: StudentCardDto; groupId: string }) {
  const word = levelWord(data.attendance.level, data.thresholds);
  return (
    <>
      <Section title={data.risk.atRisk ? 'Чому в ризику' : 'Ризики'}>
        {data.risk.atRisk ? (
          <ul className="flex flex-col gap-2" aria-label="Причини ризику">
            {data.risk.reasons.map((reason, index) => (
              <li key={`${reason.rule}-${reason.discipline?.id ?? index}`} className="flex gap-2 text-body text-pretty text-primary">
                <span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-danger" />
                {reason.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-secondary text-pretty">Не в ризику за чинними правилами.</p>
        )}
        {data.risk.debtsKnown ? null : <p className="mt-2 text-caption text-muted">Борги ще не рахуються.</p>}
      </Section>
      <Section
        title="Пропуски"
        actions={
          <Link
            to={curatorPages.attendance(groupId)}
            className="inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-ui font-semibold text-accent outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            Пропуски групи
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        }
      >
        <p className="text-body text-pretty text-primary">{hoursSentence(data.attendance.hours)}</p>
        <p className="mt-1 text-caption text-secondary">
          {`Для порогів ${scopeWords(data.thresholds)}: ${data.attendance.measuredHours} год`}
          {word ? <span className={cn('font-semibold', data.attendance.level === 'CRITICAL' ? 'text-danger' : 'text-primary')}>{` · ${word}`}</span> : null}
          {`. Пораховано на ${formatLongDate(data.asOf)}, усі групи семестру.`}
        </p>
      </Section>
      <LabelsSection data={data} groupId={groupId} />
    </>
  );
}

function LabelsSection({ data, groupId }: { data: StudentCardDto; groupId: string }) {
  const [open, setOpen] = useState(false);
  const options = useGroupLabels(groupId, data.semester.id);
  const remove = useRemoveLabel(groupId, data.semester.id);

  const unassign = (label: StudentLabelDto) =>
    void confirm({
      title: 'Зняти мітку в усіх журналах групи?',
      objectName: `«${label.name}» — ${data.student.fullName}`,
      confirmLabel: 'Зняти',
      tone: 'danger',
      onConfirm: () => remove.mutateAsync(label).catch(() => undefined),
    });

  return (
    <Section
      title="Мітки"
      actions={
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)} disabled={!options.data}>
          Додати мітку
        </Button>
      }
    >
      {data.labels.length === 0 ? (
        <p className="text-ui text-secondary text-pretty">Міток немає. Мітка групи зʼявляється в легенді кожного журналу групи.</p>
      ) : (
        <ul className="flex flex-col" aria-label="Мітки студента">
          {data.labels.map((label) => (
            <li key={label.id} className="flex min-h-12 items-center gap-3 border-b border-separator py-1.5 last:border-b-0">
              <Badge tone={labelTone(label.colorToken)}>{label.name}</Badge>
              <span className="min-w-0 flex-1 text-caption text-pretty text-secondary">
                {label.groupWide ? 'Усі журнали групи' : `Лише журнал ${label.discipline?.shortName ?? 'дисципліни'}`}
                {label.validTo ? ` · до ${formatNumericDate(label.validTo)}` : ''}
                {label.visibleToStudent ? ' · бачить студент' : ''}
              </span>
              {label.editable ? <IconButton label={`Зняти мітку «${label.name}»`} icon={<X />} size="sm" onClick={() => unassign(label)} /> : null}
            </li>
          ))}
        </ul>
      )}
      {options.data ? (
        <LabelDialog
          open={open}
          onOpenChange={setOpen}
          groupId={groupId}
          semester={data.semester}
          student={data.student}
          options={options.data.options}
          current={data.labels}
        />
      ) : null}
    </Section>
  );
}

function GradesTab({ data }: { data: StudentCardDto }) {
  if (data.grades.length === 0) return <p className="text-ui text-secondary">У групи ще немає журналів цього семестру.</p>;
  return (
    <ul className="flex flex-col" aria-label="Оцінки за дисциплінами">
      {data.grades.map(({ discipline, grades }) => (
        <li key={discipline.gradebookId} className="border-b border-separator last:border-b-0">
          {grades ? (
            <Link
              to={curatorPages.journal(discipline.gradebookId, data.student.id)}
              className="flex min-h-16 min-w-0 items-center gap-3 rounded-control px-2 py-2.5 outline-none hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-cell font-semibold text-pretty text-primary">{discipline.name}</span>
                <span className="text-caption text-secondary">
                  {[
                    `${SCALE_SHORT[discipline.scale]}`,
                    `оцінок ${grades.gradedCount}`,
                    grades.lastControlPeriod !== null ? `КП ${grades.lastControlPeriod}` : null,
                    grades.twos ? `двійок ${grades.twos}` : null,
                    grades.notCertified ? `«на» ${grades.notCertified}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className={cn('figures text-heading font-semibold', grades.twos || grades.notCertified ? 'text-danger' : 'text-primary')}>
                  {formatAverage(grades.average)}
                </span>
                {discipline.scale !== 'FIVE' ? <span className="figures text-caption text-muted">{`${formatAverage(grades.averageFive)} / 5`}</span> : null}
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
            </Link>
          ) : (
            <div className="flex min-h-14 items-center gap-3 px-2 py-2.5">
              <span className="min-w-0 flex-1 text-cell text-pretty text-secondary">{discipline.name}</span>
              <span className="text-caption text-muted">не в цьому журналі</span>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
