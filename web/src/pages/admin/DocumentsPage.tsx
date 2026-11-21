/**
 * «Документи» (`/admin/documents`): обрати звіт, задати параметри, побачити першу сторінку таким, яким її
 * надрукують, і завантажити DOCX, XLSX чи PDF. Вибір і параметри — в адресі (`?report=group-roster&groupId=…`),
 * тож посиланням можна поділитися.
 *
 * Від 768 px форма параметрів розкривається просто в рядку звіту, від 1024 px перегляд стоїть праворуч.
 * На телефоні — одна колонка: рядки звітів, параметри в шторці знизу, перегляд на всю ширину під списком.
 */
import { ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { activeSemesterOf, useSemesters } from '@/api/calendar';
import { useCatalogOptions } from '@/api/catalog';
import { isApiError } from '@/api/errors';
import { FORMAT_LABEL, paramsFromSearch, useReportCatalog, type ReportCatalogEntryDto, type ReportParamValues } from '@/api/reports';
import { DocumentPreview } from '@/components/documents/DocumentPreview';
import { DownloadMenu } from '@/components/documents/DownloadMenu';
import { requiredErrors } from '@/components/documents/params';
import { ParamsPanel, ParamsSheet, type ParamPickers } from '@/components/documents/ParamsSheet';
import { useReportDocument } from '@/components/documents/useReportDocument';
import { EmptyState, ErrorState, LoadingRegion, PageHeader, Skeleton } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';

const FAMILY = 'admin';
const PHONE = '(max-width: 767.98px)';
const PREVIEW_ID = 'documents-preview-section';

/** Варіанти для параметрів-посилань: запитуємо лише ті довідники, які потрібні звітам каталогу. */
function useAdminPickers(catalog: readonly ReportCatalogEntryDto[] | undefined): ParamPickers {
  const types = new Set(catalog?.flatMap((entry) => entry.params.map((param) => param.type)));
  const groups = useCatalogOptions('groups', {}, { enabled: types.has('GROUP') });
  const teachers = useCatalogOptions('teachers', {}, { enabled: types.has('TEACHER') });
  const semesters = useSemesters();
  const active = semesters.data ? activeSemesterOf(semesters.data) : undefined;
  return {
    GROUP: {
      options: (groups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` })),
      loading: groups.isPending && types.has('GROUP'),
    },
    TEACHER: {
      options: (teachers.items ?? []).map((t) => ({ value: t.id, label: t.displayName, keywords: [t.shortName] })),
      loading: teachers.isPending && types.has('TEACHER'),
    },
    SEMESTER: {
      options: (semesters.data ?? []).map((s) => ({ value: s.id, label: s.name, description: s.id === active?.id ? 'поточний' : undefined })),
      loading: semesters.isPending,
    },
  };
}

/** Назва документа для підпису перегляду: «Список групи 4КІ1». */
function documentTitle(entry: ReportCatalogEntryDto, values: ReportParamValues, pickers: ParamPickers): string {
  const parts = entry.params
    .filter((param) => param.type === 'GROUP' || param.type === 'TEACHER')
    .map((param) => pickers[param.type]?.options.find((option) => option.value === values[param.name])?.label)
    .filter(Boolean);
  return [entry.title, ...parts].join(' ');
}

function CatalogSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо документи…" className="flex flex-col gap-1">
      {[0, 1].map((key) => (
        <div key={key} className="flex flex-col gap-2 px-3 py-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
      ))}
    </LoadingRegion>
  );
}

export default function DocumentsPage() {
  const [search, setSearch] = useSearchParams();
  const catalog = useReportCatalog(FAMILY);
  const phone = useMediaQuery(PHONE);
  const pickers = useAdminPickers(catalog.data);

  const entries = catalog.data ?? [];
  const requested = search.get('report');
  // один звіт у каталозі — він і обраний; інакше той, що в адресі
  const entry = entries.find((e) => e.kind === requested) ?? (entries.length === 1 ? entries[0] : undefined);
  const values = useMemo(() => (entry ? paramsFromSearch(entry, search) : {}), [entry, search]);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sheetOpen, setSheetOpen] = useState(false);
  const doc = useReportDocument(FAMILY, entry, values);

  const setValues = (next: ReportParamValues) => {
    if (!entry) return;
    const params = new URLSearchParams({ report: entry.kind });
    for (const [name, value] of Object.entries(next)) if (value) params.set(name, value);
    setSearch(params, { replace: true });
    // поле, яке людина виправила, більше не підсвічуємо
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([name]) => next[name] === values[name])));
  };

  const select = (kind: string) => {
    if (kind !== entry?.kind) {
      setSearch(new URLSearchParams({ report: kind }), { replace: true });
      setErrors({});
    }
    if (phone) setSheetOpen(true);
  };

  const submit = async () => {
    if (!entry) return;
    const missing = requiredErrors(entry, values);
    setErrors(missing);
    if (Object.keys(missing).length > 0) return;
    setSheetOpen(false);
    // на телефоні перегляд під списком: показуємо, де зʼявиться документ
    if (phone) document.getElementById(PREVIEW_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const error = await doc.generate();
    if (isApiError(error) && error.isValidation) {
      setErrors(error.fieldErrors());
      if (phone) setSheetOpen(true);
    }
  };

  const title = entry ? documentTitle(entry, values, pickers) : '';
  const formProps = entry
    ? { entry, values, onChange: setValues, errors, pickers, onSubmit: () => void submit(), submitting: doc.generating }
    : null;

  let list;
  if (catalog.isPending) list = <CatalogSkeleton />;
  else if (catalog.isError) list = <ErrorState error={catalog.error} title="Не вдалося завантажити список документів" onRetry={() => void catalog.refetch()} retrying={catalog.isFetching} />;
  else if (entries.length === 0) list = <EmptyState title="Документів для вас поки немає." size="sm" align="start" />;
  else
    list = (
      <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
        {entries.map((item) => {
          const selected = item.kind === entry?.kind;
          return (
            <li key={item.kind}>
              <button
                type="button"
                onClick={() => select(item.kind)}
                aria-expanded={phone ? undefined : selected}
                aria-current={selected ? 'true' : undefined}
                className={cn(
                  'flex min-h-11 w-full items-start gap-3 rounded-control px-3 py-3 text-start transition-colors',
                  'hover-fine:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                  selected && !phone && 'bg-selected',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-cell text-primary">{item.title}</span>
                  <span className="text-caption text-secondary text-pretty">{item.description}</span>
                  <span className="text-caption text-muted">{item.formats.map((f) => FORMAT_LABEL[f]).join(', ')}</span>
                </span>
                {phone ? <ChevronRight aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted" /> : null}
              </button>
              {selected && !phone && formProps ? (
                <div className="px-3 pt-1 pb-5">
                  {/* готовий свіжий документ — основна дія «Завантажити» поруч із переглядом */}
                  <ParamsPanel {...formProps} idPrefix="doc-inline" submitVariant={doc.previewJobId !== null && !doc.stale ? 'secondary' : 'primary'} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    );

  const hasDocument = doc.previewJobId !== null || doc.generating;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Документи" />
      <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(18rem,26rem)_minmax(0,1fr)] lg:items-start">
        <section aria-labelledby="documents-list" className="min-w-0">
          <h2 id="documents-list" className="sr-only">
            Звіти
          </h2>
          {list}
        </section>

        {entry ? (
          <section id={PREVIEW_ID} aria-labelledby="documents-preview" className="flex min-w-0 scroll-mt-20 flex-col gap-4 lg:max-w-[46rem]">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <h2 id="documents-preview" className="text-heading font-bold text-pretty text-primary">
                {hasDocument ? title : 'Перегляд'}
              </h2>
              {hasDocument ? (
                <DownloadMenu
                  formats={entry.formats}
                  primary={doc.readyFormat}
                  busy={doc.busy}
                  disabled={doc.generating}
                  onDownload={(format) => void doc.download(format)}
                />
              ) : null}
            </div>
            <DocumentPreview
              family={FAMILY}
              jobId={doc.previewJobId}
              title={title}
              generating={doc.generating}
              stale={doc.stale && !doc.generating}
              emptyText={
                phone
                  ? 'Торкніться документа вище, задайте параметри — і тут зʼявиться його перша сторінка.'
                  : 'Задайте параметри й натисніть «Сформувати» — тут зʼявиться перша сторінка документа.'
              }
            />
          </section>
        ) : null}
      </div>

      {phone && entry && formProps ? (
        <ParamsSheet {...formProps} idPrefix="doc-sheet" open={sheetOpen} onOpenChange={setSheetOpen} title={entry.title} />
      ) : null}
    </div>
  );
}
