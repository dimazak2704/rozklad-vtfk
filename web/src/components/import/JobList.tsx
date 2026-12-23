import { useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { IMPORT_JOBS_PAGE_SIZE, useImportJobs, type ImportJob } from '@/api/import';
import { DataTable, EmptyState, Panel, type DataTableColumn } from '@/components/ui';
import { formatInstant, formatInstantTime, todayInKyiv } from '@/lib/date';
import { IMPORT_KIND_LABEL, usdShort } from './labels';
import { JobStatusBadge, JobSummary } from './JobStatus';
import { FileIcon } from './UploadPanel';
import { IMPORT_PAGE_PARAM, importListPage } from './list-page';

interface JobListProps {
  onOpen: (job: ImportJob) => void;
  /** Завдання, з якого людина повернулася до списку: фокус стає на його назву, а не на початок сторінки. */
  returnFocusTo?: string | null;
}

/** Позначка назви завдання: за нею список знаходить, куди повернути фокус (таблиця чи список на телефоні). */
const JOB_ATTR = 'data-import-job';

/**
 * Посилання на завдання в тій самій сторінці (`?job=`): його видно в адресі й можна відкрити в новій вкладці.
 * Сторінка списку лишається в адресі: «Назад» і «Усі імпорти» повертають саме на неї, до того самого рядка.
 */
function jobSearch(job: Pick<ImportJob, 'id'>, page: number): string {
  const params = new URLSearchParams();
  if (page > 0) params.set(IMPORT_PAGE_PARAM, String(page));
  params.set('job', job.id);
  return `?${params.toString()}`;
}

/** Повертає фокус на назву завдання, яку зараз видно (рядок таблиці або кнопку-рядок на телефоні). */
function focusJob(id: string): boolean {
  const marks = document.querySelectorAll<HTMLElement>(`[${JOB_ATTR}="${CSS.escape(id)}"]`);
  for (const mark of marks) {
    if (mark.getClientRects().length === 0) continue;
    const target = mark.closest<HTMLElement>('a, button');
    if (target) {
      target.focus();
      return true;
    }
  }
  return false;
}

/** «сьогодні, 08:41» або «06.11.2026, 17:20». */
function when(instant: string): string {
  return todayInKyiv(new Date(instant)) === todayInKyiv() ? `сьогодні, ${formatInstantTime(instant)}` : formatInstant(instant);
}

/** Завдання імпорту: файл, вид, стан (оновлюється сам, поки сервер працює), що в звіті, витрати ШІ. */
export function JobList({ onOpen, returnFocusTo }: JobListProps) {
  // сторінки рахує importer: старі завдання не тягнемо всі одразу. Сторінка — в адресі (заміною запису, без кроку
  // «назад»): після відкритого завдання «Назад» повертає на ту саму сторінку, а не на першу
  const [params, setParams] = useSearchParams();
  const page = importListPage(params);
  const setPage = (next: number) =>
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        if (next > 0) copy.set(IMPORT_PAGE_PARAM, String(next));
        else copy.delete(IMPORT_PAGE_PARAM);
        return copy;
      },
      { replace: true },
    );
  const jobs = useImportJobs({}, page);
  const data = jobs.data;

  // фокус повертаємо один раз — коли рядок завдання вже намальовано (список вантажиться після повернення)
  const focusPending = useRef(returnFocusTo ?? null);
  useEffect(() => {
    const id = focusPending.current;
    if (id && data?.items.some((job) => job.id === id) && focusJob(id)) focusPending.current = null;
  }, [data]);

  const columns = useMemo<Array<DataTableColumn<ImportJob>>>(
    () => [
      {
        id: 'file',
        header: 'Файл',
        rowHeader: true,
        cell: (job) => (
          <span className="flex min-w-0 items-center gap-2.5">
            <FileIcon name={job.fileName} />
            <span className="flex min-w-0 flex-col">
              {/* назва — посилання на завдання: до нього доходить Tab, Enter відкриває; клік по решті рядка теж
                  відкриває, але посилання не пускає свій клік до рядка, щоб завдання не відкривалося двічі */}
              <Link
                to={jobSearch(job, page)}
                onClick={(event) => event.stopPropagation()}
                title={job.fileName}
                {...{ [JOB_ATTR]: job.id }}
                // два рядки з переносом, а не один обрізаний: довга назва інакше розсувала таблицю, і «Стан» виходив за край
                className="line-clamp-2 [overflow-wrap:anywhere] rounded-tag text-primary underline-offset-4 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {job.fileName}
              </Link>
              <span className="text-caption font-normal text-muted">{IMPORT_KIND_LABEL[job.kind]}</span>
            </span>
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Стан',
        width: '15rem',
        cell: (job) => (
          <span className="flex flex-col gap-0.5">
            <JobStatusBadge status={job.status} kind={job.kind} nothingToApply={job.summary.nothingToApply} pending={job.summary.conflicts} />
            <JobSummary job={job} />
          </span>
        ),
      },
      {
        id: 'ai',
        header: 'ШІ',
        numeric: true,
        width: '5.5rem',
        hideBelow: 'md',
        className: 'max-md:hidden!',
        cell: (job) =>
          job.ai ? (
            <span title={`${job.ai.model}: ${job.ai.inputTokens} + ${job.ai.outputTokens} токенів`}>{usdShort(job.ai.costUsd)}</span>
          ) : (
            <span className="text-muted" title="Без моделі ШІ: розібрано детерміновано">
              —
            </span>
          ),
      },
      {
        id: 'created',
        header: 'Коли',
        width: '10.5rem',
        hideBelow: 'lg',
        className: 'figures whitespace-nowrap text-secondary max-md:hidden!',
        cell: (job) => when(job.createdAt),
      },
    ],
    [page],
  );

  return (
    <Panel flush aria-live="polite" aria-relevant="text">
      <DataTable
        caption="Завдання імпорту"
        columns={columns}
        rows={data?.items}
        getRowId={(job) => job.id}
        loading={jobs.isPending}
        error={jobs.error}
        onRetry={() => void jobs.refetch()}
        onRowClick={onOpen}
        // на телефоні назва файлу — головне: вона займає всю ширину й переноситься на 2 рядки, стан — рядком
        // під нею, дата — підписом; праворуч стан лишається лише від 640 px, де назві вистачає місця
        mobileRow={(job) => ({
          title: (
            <span className="flex flex-col gap-0.5">
              <span className="line-clamp-2 [overflow-wrap:anywhere]" title={job.fileName} {...{ [JOB_ATTR]: job.id }}>
                {job.fileName}
              </span>
              <span className="text-caption font-normal sm:hidden">
                <JobStatusBadge status={job.status} kind={job.kind} nothingToApply={job.summary.nothingToApply} pending={job.summary.conflicts} />
              </span>
            </span>
          ),
          caption: `${IMPORT_KIND_LABEL[job.kind]} · ${when(job.createdAt)}`,
          status: (
            <span className="max-sm:hidden">
              <JobStatusBadge status={job.status} kind={job.kind} nothingToApply={job.summary.nothingToApply} pending={job.summary.conflicts} />
            </span>
          ),
        })}
        pagination={
          data
            ? { page, size: IMPORT_JOBS_PAGE_SIZE, total: data.total, onPageChange: setPage, noun: 'завдань', hideSingle: true }
            : undefined
        }
        empty={
          <EmptyState
            size="sm"
            title="Імпортів ще не було."
            description="Почніть з таблиці розкладу: з неї система візьме групи, викладачів, дисципліни й аудиторії."
          />
        }
      />
    </Panel>
  );
}
