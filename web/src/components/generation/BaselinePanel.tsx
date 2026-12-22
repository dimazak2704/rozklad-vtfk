import { ArrowRight, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { useGenerationJobs } from '@/api/generation';
import type { MetricsDto, TimetableVersionDto } from '@/api/types';
import { VERSION_STATUS_LABEL } from '@/components/timetable/model/labels';
import { cn } from '@/lib/cn';
import { countLabel, PAIR_FORMS } from '@/lib/labels';
import { baselineSentence, solverHardOfVersion } from './model';

/** Counts of the semester version: plain label/figure rows, no bars (a bar scaled to the larger count reads as "done"). */
function BaselineMetrics({ metrics }: { metrics: MetricsDto }) {
  const rows = [
    { label: 'Вікна груп', value: metrics.groupWindows },
    { label: 'Вікна викладачів', value: metrics.teacherWindows },
    { label: 'Рвані дні', value: metrics.brokenDays },
    { label: 'Максимум пар на день', value: metrics.maxPairsPerDay },
  ];
  return (
    <dl className="flex flex-col divide-y divide-separator text-ui text-secondary">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
          <dt>{label}</dt>
          <dd className="text-heading font-semibold text-primary figures">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BaselinePanel({ version }: { version: TimetableVersionDto }) {
  const jobs = useGenerationJobs(version.semesterId);
  const solverHard = solverHardOfVersion(jobs.data ?? [], version.id);
  const hasHard = version.hardConflicts > 0 || (solverHard ?? 0) > 0;
  return (
    <section aria-labelledby="baseline-title" className="min-w-0 overflow-clip rounded-panel border border-default bg-surface">
      <div className="flex flex-col gap-2 border-b border-separator px-5 py-4 sm:px-6 sm:py-5">
        <p className="text-ui font-medium text-secondary">
          {VERSION_STATUS_LABEL[version.status]} · {countLabel(version.lessonCount, PAIR_FORMS)}
        </p>
        <h2 id="baseline-title" className="wrap-anywhere font-display text-title font-bold text-primary">{version.name}</h2>
        <p className={cn('flex items-start gap-2 text-ui', hasHard ? 'font-semibold text-cancel' : 'text-secondary')}>
          {hasHard ? <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> : null}
          {baselineSentence(version, solverHard)}
        </p>
      </div>
      <div className="flex flex-col gap-5 p-5 sm:px-6">
        {version.metrics ? <BaselineMetrics metrics={version.metrics} /> : null}
        <Link
          to={`/admin/timetable?version=${encodeURIComponent(version.id)}`}
          className="group/link -my-1 inline-flex min-h-9 items-center gap-2 self-start rounded-control text-ui font-semibold text-accent underline-offset-4 hover-fine:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
        >
          Відкрити розклад
          <ArrowRight aria-hidden="true" className="size-4 transition-transform motion-reduce:transition-none pointer-fine:group-hover/link:translate-x-1" />
        </Link>
      </div>
    </section>
  );
}
