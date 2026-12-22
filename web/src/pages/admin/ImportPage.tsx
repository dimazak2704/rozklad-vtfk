import { useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ImportJob } from '@/api/import';
import { Disclosure } from '@/components/ui/Disclosure';
import { AiUsageWidget } from '@/components/import/AiUsageWidget';
import { JobList } from '@/components/import/JobList';
import { IMPORT_PAGE_PARAM, importListPage } from '@/components/import/list-page';
import { JobReview } from '@/components/import/JobReview';
import { IMPORT_KIND_OPTIONS } from '@/components/import/labels';
import { UploadPanel } from '@/components/import/UploadPanel';
import { PageHeader, Section } from '@/components/ui';

/**
 * Імпорт: завантаження таблиць, документів і фото → чернетка зі звітом → рішення щодо незнайомих назв →
 * застосування. Перегляд завдання — у тій самій сторінці (`?job=`), тож посиланням можна поділитися.
 */
export default function ImportPage() {
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  // останнє відкрите завдання: після «Усі імпорти» чи «Назад» фокус повертається на його рядок
  const [lastJobId, setLastJobId] = useState(jobId);
  if (jobId && jobId !== lastJobId) setLastJobId(jobId);

  // сторінка списку лишається в адресі завдання: «Назад» і «Усі імпорти» повертають на неї, до того самого рядка
  const listPage = importListPage(params);
  const open = (job: Pick<ImportJob, 'id'>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('job', job.id);
      return next;
    });
  // щойно завантажене завдання — найновіше, тобто на першій сторінці: туди й повертаємось
  const openUploaded = (job: Pick<ImportJob, 'id'>) =>
    setParams(() => new URLSearchParams({ job: job.id }));
  const listHref = listPage > 0 ? `/admin/import?${new URLSearchParams({ [IMPORT_PAGE_PARAM]: String(listPage) }).toString()}` : '/admin/import';

  return (
    <div className="flex flex-col gap-6">
      {/* у завданні шлях назад — до списку імпортів, і його видно завжди: бічна панель веде лише на сторінку */}
      <PageHeader title="Імпорт" back={jobId ? { to: listHref, label: 'Усі імпорти' } : undefined} />
      {jobId ? (
        <JobReview key={jobId} jobId={jobId} />
      ) : (
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="flex min-w-0 flex-col gap-8">
            <UploadPanel onUploaded={openUploaded} />
            <Section title="Завдання імпорту" headingLevel={2}>
              <JobList onOpen={open} returnFocusTo={lastJobId} />
            </Section>
          </div>
          <aside className="flex flex-col gap-4" aria-label="Довідка про імпорт">
            <AiUsageWidget />
            <Disclosure summary="Що можна імпортувати?">
              <dl className="flex flex-col gap-2.5 ps-5.5">
                {/* ті самі види й тим самим порядком, що й у виборі «Що імпортуємо»: довідка не відстає від списку */}
                {IMPORT_KIND_OPTIONS.map((kind) => (
                  <div key={kind.value} className="flex flex-col gap-0.5">
                    <dt className="text-caption font-[650] text-primary">{kind.label}</dt>
                    <dd className="text-caption text-secondary">{kind.description}</dd>
                  </div>
                ))}
                <p className="text-caption text-muted">Імпорт нічого не змінює, доки ви не натиснете «Застосувати».</p>
              </dl>
            </Disclosure>
          </aside>
        </div>
      )}
    </div>
  );
}
