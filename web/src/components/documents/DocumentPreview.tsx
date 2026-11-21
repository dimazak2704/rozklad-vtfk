/**
 * Живий перегляд документа: сторінка, яку сервер зробив з того самого файлу (PNG через конвертер), на
 * світлому «аркуші», що завжди вміщується в ширину колонки. Сторінки гортаються кнопками й стрілками ← →.
 * Поки документ формується — силует аркуша A4 (без стрибка висоти); коли параметри змінились —
 * попередній аркуш тьмяніє з поясненням, а не зникає.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { isApiError } from '@/api/errors';
import { PAGE_COUNT_HEADER, reportPaths, type ReportFamily } from '@/api/reports';
import type { Uuid } from '@/api/types';
import { ErrorState, IconButton, LoadingRegion, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useObjectUrl } from '@/lib/files';

export interface DocumentPreviewProps {
  family: ReportFamily;
  /** Задача, з якої беремо сторінки; `null` — документа ще немає. */
  jobId: Uuid | null;
  /** Назва документа для підпису зображення: «Список групи 4КІ1». */
  title: string;
  /** Документ формується (сторінок ще немає). */
  generating?: boolean;
  /** Параметри змінено після формування: аркуш тьмяніє, поки не сформують знову. */
  stale?: boolean;
  /** Речення замість аркуша, коли документа ще немає. */
  emptyText?: string;
  className?: string;
}

function SheetSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion label={label}>
      <div data-testid="preview-skeleton" className="flex aspect-[210/297] w-full flex-col gap-3 rounded-panel border border-default bg-sunken p-[8%]">
        <Skeleton className="mx-auto h-3 w-1/2" />
        <Skeleton className="mx-auto mb-4 h-2.5 w-1/3" />
        {Array.from({ length: 9 }, (_, index) => (
          <Skeleton key={index} className="h-2.5 w-full" />
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Повідомлення помилки перегляду: недоступний конвертер — не збій документа, файли однаково можна взяти. */
function previewErrorText(error: unknown): string {
  if (isApiError(error) && error.code === 'CONVERTER_UNAVAILABLE') {
    return 'Перегляд недоступний: конвертер сторінок зараз не працює. DOCX і XLSX можна завантажити.';
  }
  return isApiError(error) ? error.message : 'Не вдалося показати сторінку.';
}

export function DocumentPreview({ family, jobId, title, generating = false, stale = false, emptyText, className }: DocumentPreviewProps) {
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [shownJob, setShownJob] = useState(jobId);
  if (shownJob !== jobId) {
    // новий документ — з першої сторінки (скидаємо під час рендеру, без зайвого запиту старої сторінки)
    setShownJob(jobId);
    setPage(1);
    setPageCount(null);
  }

  const preview = useObjectUrl(jobId && !generating ? reportPaths.preview(family, jobId, page) : null);
  const headerCount = Number(preview.file?.headers.get(PAGE_COUNT_HEADER));
  if (Number.isInteger(headerCount) && headerCount > 0 && headerCount !== pageCount) {
    // кількість сторінок памʼятаємо між сторінками: поки вантажиться наступна, кнопки не зникають
    setPageCount(headerCount);
  }

  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  if (!jobId && !generating) {
    return (
      // порожній стан — одне речення без рамки (DESIGN §11.9)
      <p className={cn('max-w-[40ch] text-body text-pretty text-secondary', className)}>{emptyText ?? 'Тут зʼявиться перша сторінка документа.'}</p>
    );
  }

  const total = pageCount ?? 1;
  const go = (next: number) => setPage(Math.min(Math.max(next, 1), total));
  const onKeyDown = (event: KeyboardEvent) => {
    if (total < 2) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(page - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(page + 1);
    }
  };

  let body;
  if (generating || preview.loading) {
    body = <SheetSkeleton label={generating ? 'Формуємо документ…' : `Завантажуємо сторінку ${page}…`} />;
  } else if (preview.error) {
    body = (
      <div className="flex aspect-[210/297] w-full items-center rounded-panel border border-default bg-sunken">
        <ErrorState
          error={preview.error}
          title="Сторінку не показано"
          description={previewErrorText(preview.error)}
          onRetry={preview.retry}
          size="sm"
          inset
        />
      </div>
    );
  } else if (preview.url) {
    body = (
      // світлий «аркуш» лишається світлим і в темній темі (острівець, DESIGN §12)
      <div data-theme="light" className="overflow-hidden rounded-panel border border-default bg-white">
        <img
          src={preview.url}
          alt={total > 1 ? `${title}, сторінка ${page} з ${total}` : title}
          onLoad={() => setLoadedUrl(preview.url)}
          className={cn(
            'block h-auto w-full',
            'motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out',
            loadedUrl === preview.url ? 'translate-y-0 opacity-100' : 'motion-safe:translate-y-1 motion-safe:opacity-0',
          )}
        />
      </div>
    );
  }

  return (
    <figure className={cn('flex min-w-0 flex-col gap-3', className)}>
      <div
        // фокус на аркуші — стрілки гортають сторінки; роль групи, щоб читач екрана назвав її й підказав клавіші
        tabIndex={total > 1 ? 0 : undefined}
        onKeyDown={onKeyDown}
        role={total > 1 ? 'group' : undefined}
        aria-roledescription={total > 1 ? 'перегляд документа' : undefined}
        aria-label={total > 1 ? `${title}: стрілки ← → гортають сторінки` : undefined}
        className={cn('relative rounded-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus', stale && 'opacity-50')}
      >
        {body}
      </div>
      {stale ? (
        <figcaption className="text-caption text-secondary" role="status">
          Параметри змінено. Сформуйте документ ще раз, щоб побачити нову версію.
        </figcaption>
      ) : null}
      {total > 1 ? (
        <div className="flex items-center justify-center gap-2" role="group" aria-label="Сторінки документа">
          <IconButton label="Попередня сторінка" icon={<ChevronLeft aria-hidden="true" className="size-4" />} disabled={page <= 1} onClick={() => go(page - 1)} />
          <span className="min-w-[8ch] text-center text-ui text-secondary" aria-live="polite">
            <span className="figures">{page}</span> з <span className="figures">{total}</span>
          </span>
          <IconButton label="Наступна сторінка" icon={<ChevronRight aria-hidden="true" className="size-4" />} disabled={page >= total} onClick={() => go(page + 1)} />
        </div>
      ) : null}
    </figure>
  );
}
