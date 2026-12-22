import type { ImportJob } from '@/api/import';
import { isBusy } from '@/api/import';
import type { ImportJobStatus, ImportKind } from '@/api/types';
import { Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { importStatusLabel, pendingText, RECOGNIZED_FORMS, summarySentence, UNKNOWN_FORMS } from './labels';

const STATUS_DOT: Record<ImportJobStatus, string> = {
  UPLOADED: 'bg-[var(--fill-muted)]',
  PARSING: 'bg-[var(--fill-muted)]',
  NEEDS_REVIEW: 'bg-[var(--fill-change)]',
  READY: 'bg-accent',
  APPLYING: 'bg-accent',
  APPLIED: 'bg-[var(--fill-add)]',
  FAILED: 'bg-[var(--fill-cancel)]',
};

interface JobStatusBadgeProps {
  status: ImportJobStatus;
  /** Розпорядження «рішень» не просить — там перевіряють рядки. */
  kind?: ImportKind;
  nothingToApply?: boolean;
  pending?: number;
}

/**
 * Стан завдання словом з крапкою (для тих, що в роботі, — спінер; читач екрана чує зміну через
 * aria-live списку). Без «табличок»: колір лише в крапці.
 */
export function JobStatusBadge({ status, kind, nothingToApply = false, pending = 0 }: JobStatusBadgeProps) {
  return (
    <span className="inline-flex items-center gap-2 text-ui font-[550] text-primary">
      {isBusy(status) ? <Spinner size="sm" label="у роботі" /> : <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])} />}
      {importStatusLabel(status, nothingToApply, kind)}
      {status === 'NEEDS_REVIEW' && pending > 0 ? <span className="font-bold text-change figures">· {pending}</span> : null}
    </span>
  );
}

/**
 * Що в звіті — одна найважливіша річ: що чекає рішення, інакше що нового, інакше скільки назв знайдено в каталозі.
 * Повний підсумок — у підказці та в самому завданні.
 */
export function JobSummary({ job }: { job: Pick<ImportJob, 'status' | 'summary' | 'error'> & Partial<Pick<ImportJob, 'kind'>> }) {
  if (job.status === 'FAILED') {
    return (
      // The full server message is also the first action in the job review.
      <span title={job.error} className="line-clamp-2 wrap-anywhere text-caption text-secondary">
        {job.error ?? 'Файл не вдалося розібрати.'}
      </span>
    );
  }
  if (isBusy(job.status) && job.summary.recognized === 0) return <span className="text-caption text-muted">Звіт ще готується…</span>;
  const { recognized, unknown, conflicts } = job.summary;
  if (job.status === 'NEEDS_REVIEW' && conflicts > 0) return null;
  const full = summarySentence(job.summary, job.kind);
  if (conflicts > 0) {
    return (
      <span className="text-caption font-[650] text-change" title={full}>
        {pendingText(conflicts, job.kind)}
      </span>
    );
  }
  return (
    <span className="text-caption text-secondary" title={full}>
      {unknown > 0 ? countLabel(unknown, UNKNOWN_FORMS) : recognized > 0 ? countLabel(recognized, RECOGNIZED_FORMS) : full.slice(0, -1)}
    </span>
  );
}
