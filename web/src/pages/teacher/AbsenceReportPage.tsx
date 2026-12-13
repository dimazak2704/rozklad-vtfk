import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
  GROUP_ABSENCES_REPORT,
  useGroupAbsenceReport,
  type AbsenceLineDto,
  type GroupAbsenceReportDto,
} from '@/api/absence-report';
import { useCatalogOptions } from '@/api/catalog';
import { curatedGroupsOf, useMe } from '@/api/me';
import { usePublicMeta } from '@/api/meta';
import { HoursBar, HoursLegend } from '@/components/absence-report/HoursBar';
import { byMissed, disciplineLine, hours, hoursOf, membershipNote, splitWords, summary } from '@/components/absence-report/model';
import { DownloadMenu } from '@/components/documents/DownloadMenu';
import { useReportDocument } from '@/components/documents/useReportDocument';
import { isMonth, monthLabel, monthOf, shiftMonth } from '@/components/timesheet/model';
import { Combobox, EmptyState, IconButton, PageErrorScope, PageHeader, Select, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { todayInKyiv } from '@/lib/date';

interface GroupOption {
  value: string;
  label: string;
  description?: string;
}

/**
 * «Пропуски групи за місяць» (D-01): куратор (або адміністратор — будь-яка група) бачить, хто скільки пропустив,
 * поважні й неповажні, за дисциплінами, і завантажує звіт у XLSX, DOCX чи PDF. Група й місяць — у адресі
 * (`?group=…&month=2026-10`), тож посилання можна переслати. Від 1024 px — таблиця з колонкою на дисципліну,
 * вужче — список студентів зі смужкою годин (спершу ті, хто пропустив найбільше без причини).
 */
export default function AbsenceReportPage() {
  const meta = usePublicMeta();
  const me = useMe();
  const today = meta.data?.today ?? todayInKyiv();
  const [params, setParams] = useSearchParams();
  const isAdmin = me.data?.roles.includes('ADMIN') ?? false;
  const family = isAdmin ? 'admin' : 'me';
  const curated = curatedGroupsOf(me.data);
  const catalogGroups = useCatalogOptions('groups', {}, { enabled: isAdmin });

  const options: GroupOption[] = useMemo(
    () =>
      isAdmin
        ? (catalogGroups.items ?? []).map((g) => ({ value: g.id, label: g.code, description: `${g.course} курс` }))
        : curated.map((g) => ({ value: g.id, label: g.code })),
    [isAdmin, catalogGroups.items, curated],
  );
  const requestedGroup = params.get('group');
  const groupId = options.some((o) => o.value === requestedGroup) ? requestedGroup : (options[0]?.value ?? null);
  const requestedMonth = params.get('month');
  const month = isMonth(requestedMonth) ? requestedMonth : monthOf(today);
  const currentMonth = monthOf(today);
  const report = useGroupAbsenceReport(family, groupId, month, { enabled: isMonth(requestedMonth) || !meta.isPending });

  const update = (name: 'group' | 'month', value: string | null) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (value === null || (name === 'month' && value === currentMonth)) copy.delete(name);
        else copy.set(name, value);
        return copy;
      },
      { replace: true },
    );

  const loadingGroups = me.isPending || (isAdmin && catalogGroups.isPending);
  const noGroups = !loadingGroups && options.length === 0;

  const stepper = (
    <div className="flex items-center gap-1">
      <IconButton label="Попередній місяць" icon={<ChevronLeft aria-hidden="true" className="size-4" />} onClick={() => update('month', shiftMonth(month, -1))} />
      <p className="min-w-32 text-center text-ui font-semibold text-primary first-letter:uppercase" aria-live="polite">
        {monthLabel(month)}
      </p>
      <IconButton
        label="Наступний місяць"
        icon={<ChevronRight aria-hidden="true" className="size-4" />}
        onClick={() => update('month', shiftMonth(month, 1))}
        disabled={month >= currentMonth}
      />
    </div>
  );

  const picker =
    options.length > 1 ? (
      isAdmin ? (
        <Combobox
          aria-label="Група"
          value={groupId}
          onValueChange={(value) => update('group', value)}
          options={options}
          placeholder="Оберіть групу"
          searchPlaceholder="Код: 4КІ1 або 4ki1"
          className="w-40"
        />
      ) : (
        <Select aria-label="Група" value={groupId} onValueChange={(value) => update('group', value)} options={options} className="w-32" />
      )
    ) : null;

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeader
        title={<span className="whitespace-nowrap">Звіт про пропуски</span>}
        size="headline"
        meta={report.data ? <span>{report.data.curator ? `${report.data.group.code} · куратор ${report.data.curator.shortName}` : report.data.group.code}</span> : undefined}
        controls={
          noGroups ? undefined : (
            <div className="flex flex-wrap items-center gap-3">
              {picker}
              {stepper}
            </div>
          )
        }
      />
      {noGroups ? (
        <EmptyState title="Звіт про пропуски бачить куратор групи." description="Ви не куратор жодної групи. Якщо це помилка, зверніться до диспетчера." />
      ) : (
        <PageErrorScope queries={[me, report]}>
          {loadingGroups || report.isPending ? (
            <ReportSkeleton />
          ) : report.data ? (
            <div aria-busy={report.isPlaceholderData || undefined} className={cn(report.isPlaceholderData && 'opacity-60 motion-safe:transition-opacity')}>
              <Report report={report.data} family={family} />
            </div>
          ) : null}
        </PageErrorScope>
      )}
    </div>
  );
}

function ReportSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Завантажуємо пропуски">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-10 w-72" />
      <Skeleton className="h-64 w-full rounded-panel" />
    </div>
  );
}

function Report({ report, family }: { report: GroupAbsenceReportDto; family: 'me' | 'admin' }) {
  const { title, detail } = summary(report);
  const values = useMemo(() => ({ groupId: report.group.id, from: report.from, to: report.to }), [report.group.id, report.from, report.to]);
  const document = useReportDocument(family, GROUP_ABSENCES_REPORT, values);
  const hasStudents = report.totals.students > 0;
  const anyAbsences = report.totals.hours.total > 0;
  const max = Math.max(0, ...report.students.map((line) => line.hours.total));

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="absence-summary" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 id="absence-summary" className="text-title text-primary">
            {title}
          </h2>
          {detail ? <p className="text-body text-secondary">{detail}</p> : null}
        </div>
        {hasStudents ? (
          <DownloadMenu
            formats={GROUP_ABSENCES_REPORT.formats}
            primary={document.readyFormat ?? 'xlsx'}
            busy={document.busy}
            onDownload={(format) => void document.download(format)}
          />
        ) : null}
      </section>

      {hasStudents && anyAbsences ? (
        <section aria-labelledby="absence-students" className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <h2 id="absence-students" className="text-heading text-primary">
              Студенти
            </h2>
            <HoursLegend />
          </div>
          <StudentsTable report={report} max={max} />
          <StudentsList report={report} max={max} />
        </section>
      ) : null}
    </div>
  );
}

const lineName = (line: AbsenceLineDto) => line.student.fullName;

/** Розшифровка скорочень над таблицею: лише ті, де скорочення відрізняється від назви. */
const legend = (report: GroupAbsenceReportDto) =>
  report.disciplines
    .filter((d) => d.shortName !== d.name)
    .map((d) => `${d.shortName} — ${d.name}`)
    .join('; ');

/**
 * ≥ 1024: студенти за абеткою, одразу за іменем — разом зі смужкою, далі колонка на дисципліну; широка таблиця
 * прокручується в собі, імʼя лишається на місці. На 768 дванадцять дисциплін не вміщалися й ховалися за прокруткою,
 * тому планшет отримує список, як телефон.
 */
function StudentsTable({ report, max }: { report: GroupAbsenceReportDto; max: number }) {
  const caption = `Пропуски ${report.group.code}: години студентів за дисциплінами`;
  return (
    <div className="hidden lg:block">
      <div role="region" aria-label={caption} tabIndex={0} className="max-w-full overflow-x-auto overscroll-x-contain rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        <table className="w-full border-collapse text-ui">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-default text-caption font-[650] text-secondary">
              <th scope="col" className="sticky start-0 z-10 min-w-48 bg-canvas py-2 pe-4 text-start font-[inherit]">
                Студент
              </th>
              <th scope="col" className="min-w-40 py-2 pe-6 text-start font-[inherit]">
                Разом
              </th>
              {report.disciplines.map((d) => (
                <th key={d.id} scope="col" className="px-2 py-2 text-end font-[inherit] whitespace-nowrap">
                  <abbr title={d.name} className="no-underline">
                    {d.shortName}
                  </abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.students.map((line) => {
              const note = membershipNote(line);
              return (
                <tr key={line.student.id} className="border-b border-separator align-middle">
                  <th scope="row" className="sticky start-0 z-10 bg-canvas py-2.5 pe-4 text-start font-normal">
                    <span className={cn('block', line.hours.total > 0 ? 'text-primary' : 'text-secondary')}>{lineName(line)}</span>
                    {note ? <span className="block text-caption text-muted">{note}</span> : null}
                  </th>
                  <td className="py-2.5 pe-6">
                    {line.hours.total > 0 ? (
                      <span className="flex flex-col gap-1">
                        {/* the split goes under the hours: beside them it took ~200 px from the discipline columns */}
                        <span className="flex flex-col">
                          <span className="figures font-semibold text-primary">{hours(line.hours.total)}</span>
                          <span className="text-caption whitespace-nowrap text-secondary">{splitWords(line.hours)}</span>
                        </span>
                        <HoursBar excused={line.hours.excused} unexcused={line.hours.unexcused} max={max} />
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  {report.disciplines.map((d) => {
                    const value = hoursOf(line.disciplines, d.id);
                    return (
                      <td key={d.id} className="px-2 py-2.5 text-end figures">
                        {value === null ? <span className="text-muted">—</span> : <span className="text-primary">{value}</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-semibold text-primary">
              <th scope="row" className="sticky start-0 z-10 bg-canvas py-3 pe-4 text-start">
                Разом
              </th>
              <td className="py-3 pe-6">
                <span className="flex flex-col">
                  <span className="figures">{hours(report.totals.hours.total)}</span>
                  <span className="text-caption font-normal whitespace-nowrap text-secondary">{splitWords(report.totals.hours)}</span>
                </span>
              </td>
              {report.disciplines.map((d) => (
                <td key={d.id} className="px-2 py-3 text-end figures">
                  {hoursOf(report.totals.disciplines, d.id) ?? '—'}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      {legend(report).length > 0 ? <p className="mt-3 text-caption text-muted">{legend(report)}</p> : null}
    </div>
  );
}

/** < 1024: спершу ті, хто пропустив найбільше без причини; студенти без пропусків — одним рядком під списком. */
function StudentsList({ report, max }: { report: GroupAbsenceReportDto; max: number }) {
  const ordered = byMissed(report.students);
  const missed = ordered.filter((line) => line.hours.total > 0);
  const clean = report.students.filter((line) => line.hours.total === 0);
  return (
    <div className="lg:hidden">
      <ul className="flex flex-col" aria-label={`Пропуски ${report.group.code} за студентами`}>
        {missed.map((line) => {
          const note = membershipNote(line);
          return (
            <li key={line.student.id} className="flex flex-col gap-2 border-b border-separator py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 text-cell text-primary">{lineName(line)}</span>
                <span className="shrink-0 text-cell text-primary figures">{hours(line.hours.total)}</span>
              </div>
              <HoursBar excused={line.hours.excused} unexcused={line.hours.unexcused} max={max} />
              <p className="text-caption text-secondary">
                {splitWords(line.hours)}
                <span className="text-muted">{` · ${disciplineLine(line, report.disciplines)}`}</span>
              </p>
              {note ? <p className="text-caption text-muted">{note}</p> : null}
            </li>
          );
        })}
      </ul>
      {clean.length > 0 ? (
        <details className="group border-b border-separator">
          <summary className="flex min-h-11 cursor-pointer items-center text-ui text-secondary marker:text-muted">
            {`Без пропусків: ${clean.length}`}
          </summary>
          <p className="pb-3 text-caption text-secondary">{clean.map((line) => line.student.shortName).join(', ')}</p>
        </details>
      ) : null}
      <p className="flex items-baseline justify-between gap-3 py-3 text-ui font-semibold text-primary">
        <span>Разом</span>
        <span className="figures">{hours(report.totals.hours.total)}</span>
      </p>
    </div>
  );
}
