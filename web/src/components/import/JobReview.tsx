import { PencilLine } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { type ImportJob, type OrderDraft, typedDraft, useImportJob } from '@/api/import';
import type { Uuid } from '@/api/types';
import { UnsavedLeaveGuard } from '@/components/catalog/FormParts';
import {
  Button,
  LoadingRegion,
  notify,
  PageErrorBanner,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatInstant } from '@/lib/date';
import { ApplyPanel } from './ApplyPanel';
import { blockingReason, decisionRows, nothingToApply, type ReviewTab } from './decisions';
import { CurriculumPreview } from './drafts/CurriculumPreview';
import { AcademicCalendarPreview } from './drafts/AcademicCalendarPreview';
import { OrderDraftEditor } from './drafts/OrderDraftEditor';
import { OrderProblems } from './drafts/OrderProblems';
import { OrderPreview } from './drafts/OrderPreview';
import { ProgramPreview } from './drafts/ProgramPreview';
import { TimetablePreview } from './drafts/TimetablePreview';
import { IMPORT_KIND_LABEL, summarySentence, usdShort } from './labels';
import { JobStatusBadge } from './JobStatus';
import { LoadOptionsPanel } from './LoadOptionsPanel';
import { ParsingProgress } from './ParsingProgress';
import { MappingPanel } from './MappingPanel';
import { ReportTable } from './ReportTable';
import { UnsavedParts } from './unsaved';
import { FileIcon } from './UploadPanel';

type Tab = ReviewTab;

interface OrderReviewProps {
  job: ImportJob;
  draft: OrderDraft;
  /** У редакторі є незбережене. */
  unsaved: boolean;
  /** Перечитує завдання; null — не вдалося. */
  reload: () => Promise<ImportJob | null>;
}

/**
 * Чернетка розпорядження: перегляд у розкладці документа і звірка рядків. Прочитане ШІ треба звірити й
 * зберегти, інакше сервер не дасть застосувати (NEEDS_REVIEW).
 */
function OrderReview({ job, draft, unsaved, reload }: OrderReviewProps) {
  // з чим редактор відкрили: фонове оновлення завдання не підміняє рядків, які людина вже править
  const [opened, setOpened] = useState<{ version: number; draft: OrderDraft } | null>(null);
  // редактор закрито: фокус повертається на кнопку, з якої його відкрили, а не губиться на початку сторінки
  const returnFocus = useRef(false);
  // FAILED з чернеткою — core відхилив застосування: розпорядження виправляють і застосовують ще раз
  const editable = (job.status === 'NEEDS_REVIEW' || job.status === 'READY' || job.status === 'FAILED') && job.version !== undefined;
  const mustReview = draft.source === 'AI' && !draft.reviewed;
  // що саме не дає застосувати: без цього «виправте позначене нижче» нічого не позначало б. Загальне прохання звірити
  // прочитане ШІ (без місця в документі) — у реченні поруч
  const problems = editable ? job.report.flatMap((row) => (row.severity === 'ERROR' && row.location && row.message ? [row.message] : [])) : [];
  const urgent = mustReview || problems.length > 0;
  // імпорт застосували деінде, поки тут правили: введене лишається на екрані, а не зникає разом із редактором
  if (opened && (editable || unsaved) && job.version !== undefined) {
    // зі старою версією чужі правки рядків дадуть 409; якщо ж версію підняло інше збереження (рядки ті самі), конфлікту немає
    const sameRows = JSON.stringify(draft) === JSON.stringify(opened.draft);
    return (
      <OrderDraftEditor
        key={opened.version}
        jobId={job.id}
        version={sameRows ? job.version : opened.version}
        draft={opened.draft}
        problems={problems}
        changed={!sameRows}
        locked={!editable}
        onReload={async () => {
          const fresh = await reload();
          const read = fresh && typedDraft(fresh);
          if (read?.kind === 'ORDER_DOCUMENT' && fresh?.version !== undefined) setOpened({ version: fresh.version, draft: read.draft });
        }}
        onDone={() => {
          returnFocus.current = true;
          setOpened(null);
        }}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {editable ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex max-w-prose flex-col gap-1">
            <OrderProblems problems={problems} />
            {mustReview || problems.length === 0 ? (
              <p className={cn('text-ui', mustReview ? 'text-primary' : 'text-secondary')}>
                {mustReview
                  ? 'Рядки прочитав ШІ з фото. Звірте їх з оригіналом, виправте помилки й збережіть — лише тоді розпорядження можна застосувати.'
                  : job.status === 'FAILED'
                    ? 'Розпорядження не застосовано. Виправте номер, дату чи рядки за повідомленням вище й застосуйте ще раз.'
                    : draft.reviewed
                      ? 'Рядки звірено вручну. За потреби їх можна виправити ще раз.'
                      : 'Рядки можна виправити перед застосуванням.'}
              </p>
            ) : null}
          </div>
          <Button
            ref={(node) => {
              if (!node || !returnFocus.current) return;
              returnFocus.current = false;
              node.focus();
            }}
            size="sm"
            variant={urgent ? 'primary' : 'secondary'}
            onClick={() => job.version !== undefined && setOpened({ version: job.version, draft })}
            iconStart={<PencilLine aria-hidden="true" className="size-4" />}
          >
            {mustReview ? 'Звірити рядки' : problems.length > 0 ? 'Виправити' : 'Виправити рядки'}
          </Button>
        </div>
      ) : null}
      <OrderPreview draft={draft} />
    </div>
  );
}

/**
 * Форма параметрів бере нові значення, коли збережені параметри змінилися, а не від кожної нової версії завдання:
 * збережені на сусідній вкладці рішення теж піднімають версію і стирали б ще не збережені години.
 */
const optionsKey = (job: ImportJob): string => `${job.id}:${JSON.stringify(job.options ?? null)}`;

/** Коди графіка правлять на «Чернетці», а пропущені групи — на «Рішеннях»: одне збережене не стирає іншого. */
const skipCodesKey = (job: ImportJob): string => `${job.id}:${JSON.stringify(job.options?.skipCodes ?? [])}`;

/** Перегляд завдання імпорту: підсумок, рішення щодо назв, звіт, чернетка й застосування. */
export function JobReview({ jobId }: { jobId: Uuid }) {
  const job = useImportJob(jobId);
  const [tab, setTab] = useState<Tab | null>(null);
  const [unsaved, setUnsaved] = useState<readonly Tab[]>([]);
  const reportUnsaved = useCallback((part: Tab, dirty: boolean) => {
    setUnsaved((current) => (dirty ? [...current.filter((item) => item !== part), part] : current.filter((item) => item !== part)));
  }, []);

  if (job.isPending) {
    return (
      <LoadingRegion label="Завантажуємо імпорт" className="flex flex-col gap-4">
        <Skeleton className="h-8 w-80" />
        <Skeleton className="h-5 w-2/3 max-w-xl" />
        <Skeleton className="h-72 w-full" />
      </LoadingRegion>
    );
  }
  if (job.isError && !job.data) {
    return (
      <PageErrorBanner
        error={job.error}
        title="Завдання імпорту не завантажено"
        retrying={job.isFetching}
        onRetry={() => void job.refetch()}
      />
    );
  }

  const data = job.data;
  const reload = async () => {
    const result = await job.refetch();
    if (!result.isError) return result.data ?? null;
    notify.error(result.error, 'Свіжі рядки не завантажено');
    return null;
  };
  const draft = typedDraft(data);
  const decisions = decisionRows(data);
  const parsing = data.status === 'UPLOADED' || data.status === 'PARSING';
  // файл не розібрано: вкладки були б порожні, усе сказано в панелі з причиною
  const nothingParsed = data.status === 'FAILED' && !draft && data.report.length === 0;
  const active: Tab = tab ?? (data.summary.conflicts > 0 ? blockingReason(data).tab : 'draft');
  // вкладку обираємо раз, коли файл розібрано: інакше збережене рішення саме перекидало б людину на «Чернетку»
  if (tab === null && !parsing && !nothingParsed) setTab(active);

  return (
    <UnsavedParts value={reportUnsaved}>
    <div className="flex flex-col gap-5">
      {/* «Усі імпорти» — та сама сторінка без ?job, тож і така зміна адреси веде з незбереженого */}
      <UnsavedLeaveGuard when={unsaved.length > 0} blockSearchChange />
      {/* фонове оновлення не вдалося: кажемо про це, але вкладок із незбереженим не прибираємо */}
      {job.isError ? (
        <PageErrorBanner error={job.error} title="Стан імпорту не оновлено" retrying={job.isFetching} onRetry={() => void job.refetch()} />
      ) : null}
      <header className="flex flex-wrap items-start gap-3">
        <FileIcon name={data.fileName} className="mt-1 size-7" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-title font-semibold break-words text-primary">{data.fileName}</h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-secondary">
            <span>{IMPORT_KIND_LABEL[data.kind]}</span>
            <span className="figures">завантажено {formatInstant(data.createdAt)}</span>
            {data.ai ? (
              <span className="figures" title={`${data.ai.model}: ${data.ai.inputTokens} токенів на вході, ${data.ai.outputTokens} на виході`}>
                прочитав ШІ, {usdShort(data.ai.costUsd)}
              </span>
            ) : null}
          </p>
        </div>
        {/* на телефоні стан — окремим рядком під назвою, щоб назва файлу не ламалась на три рядки */}
        <span className="max-sm:order-last max-sm:basis-full max-sm:ps-10">
          <JobStatusBadge status={data.status} kind={data.kind} nothingToApply={nothingToApply(data)} />
        </span>
      </header>

      {parsing ? (
        <ParsingProgress job={data} />
      ) : (
        <>
          {/* підсумок одним реченням замість чотирьох плиток з числами; файл не розібрано — нічого підсумовувати:
              «Зауважень немає.» над помилкою суперечило б їй, причина — у панелі нижче */}
          {nothingParsed ? null : <p className="text-body text-secondary">{summarySentence(data.summary, data.kind)}</p>}

          <ApplyPanel job={data} onShowTab={setTab} activeTab={active} unsavedTab={unsaved.at(-1)} />

          {nothingParsed ? null : (
          <Tabs value={active} onValueChange={(value) => setTab(value as Tab)}>
            <TabsList aria-label="Розділи імпорту">
              <TabsTrigger value="decisions" count={decisions.length}>
                Рішення
              </TabsTrigger>
              <TabsTrigger value="report" count={data.report.length}>
                Звіт
              </TabsTrigger>
              <TabsTrigger value="draft">Чернетка</TabsTrigger>
            </TabsList>
            <TabsContent value="decisions" keepMounted>
              <MappingPanel key={data.id} job={data} />
            </TabsContent>
            <TabsContent value="report">
              <ReportTable kind={data.kind} report={data.report} />
            </TabsContent>
            <TabsContent value="draft" keepMounted>
              {!draft ? (
                <p className="rounded-panel border border-default bg-surface px-4 py-6 text-ui text-secondary">
                  {data.status === 'FAILED' ? 'Чернетки немає: файл не вдалося розібрати.' : 'Чернетка ще не готова.'}
                </p>
              ) : draft.kind === 'TIMETABLE_XLSX' ? (
                <TimetablePreview draft={draft.draft} />
              ) : draft.kind === 'ORDER_DOCUMENT' ? (
                <OrderReview job={data} draft={draft.draft} unsaved={unsaved.includes('draft')} reload={reload} />
              ) : draft.kind === 'DISCIPLINE_PROGRAM' ? (
                <div className="flex flex-col gap-4">
                  <LoadOptionsPanel key={optionsKey(data)} job={data} />
                  <ProgramPreview draft={draft.draft} checks={data.report.filter((row) => row.type === 'HOURS')} />
                </div>
              ) : draft.kind === 'ACADEMIC_CALENDAR_XLSX' ? (
                <AcademicCalendarPreview key={skipCodesKey(data)} job={data} draft={draft.draft} />
              ) : (
                <div className="flex flex-col gap-4">
                  <LoadOptionsPanel key={optionsKey(data)} job={data} />
                  <CurriculumPreview draft={draft.draft} />
                </div>
              )}
            </TabsContent>
          </Tabs>
          )}
        </>
      )}
    </div>
    </UnsavedParts>
  );
}
