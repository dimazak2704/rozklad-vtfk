import { Printer } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { entriesByKey, entryKey, useGradebook } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto } from '@/api/types';
import { RoleGate } from '@/auth/RoleGate';
import { cellScope, cellText, gridColumns, gridStudents, legendOf, parseSubgroupFilter, printChunks, shortDate } from '@/components/gradebook/grid-model';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import { formatNumericDate, todayInKyiv } from '@/lib/date';
import { formatTeacherName } from '@/lib/teacher-name';

const headTitle = (column: GradebookColumnDto) =>
  column.kind === 'LESSON' ? `${column.pair ?? ''}${column.subgroupNumber > 0 ? ` пг${column.subgroupNumber}` : ''}` : (column.shortTitle ?? column.title ?? '');

function PrintTable({ gradebook, columns, students }: { gradebook: GradebookDto; columns: GradebookColumnDto[]; students: GradebookStudentDto[] }) {
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  return (
    <table className="w-full table-fixed border-collapse text-[9pt] leading-tight break-after-page last:break-after-auto">
      <colgroup>
        <col className="w-[7mm]" />
        <col className="w-[48mm]" />
        {columns.map((column) => (
          <col key={column.id} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th rowSpan={2} className="border border-strong px-1">
            №
          </th>
          <th rowSpan={2} className="border border-strong px-1 text-start">
            Студент
          </th>
          {columns.map((column) => (
            <th key={column.id} className="border border-strong px-0.5 font-normal">
              {shortDate(column.date)}
            </th>
          ))}
        </tr>
        <tr>
          {columns.map((column) => (
            <th key={column.id} className="truncate border border-strong px-0.5">
              {headTitle(column)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {students.map((row) => (
          <tr key={row.student.id}>
            <td className="border border-strong px-1 text-end">{row.position}</td>
            <td className="truncate border border-strong px-1">{row.student.shortName}</td>
            {columns.map((column) => {
              const outside = cellScope(row, column) !== 'ok';
              return (
                <td key={column.id} className={outside ? 'border border-strong bg-sunken' : 'border border-strong px-0.5 text-center'}>
                  {outside ? '' : cellText(entries.get(entryKey(column.id, row.student.id)), marks)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Друк журналу (§11.11): A4 альбомно, по PRINT_COLUMNS_PER_PAGE стовпців на аркуш з іменами на кожному,
 * сірі клітинки — студент не в цій підгрупі чи не в групі. Під таблицями — значення позначок. Сторінка без
 * оболонки сайту: друкується лише журнал.
 */
export function GradebookPrintView() {
  const { gradebookId } = useParams();
  const [params] = useSearchParams();
  const query = useGradebook(gradebookId);
  const data = query.data;
  const filter = parseSubgroupFilter(params.get('sub'), data?.gradebook.split ? data.gradebook.subgroups : []);
  const columns = useMemo(() => (data ? gridColumns(data.columns, filter) : []), [data, filter]);
  const students = useMemo(() => (data ? gridStudents(data.students, filter) : []), [data, filter]);

  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!data) return <Skeleton className="h-96 w-full" />;
  const summary = data.gradebook;
  const legend = legendOf(data, columns, students);
  return (
    <div data-theme="light" className="mx-auto flex max-w-[277mm] flex-col gap-4 bg-surface p-6 text-primary print:max-w-none print:p-0">
      <style>{'@page { size: A4 landscape; margin: 10mm; }'}</style>
      <div className="flex items-center gap-3 print:hidden">
        <Link to={`/me/journal/${summary.id}${filter > 0 ? `?sub=${filter}` : ''}`} className="text-ui text-accent underline">
          ‹ До журналу
        </Link>
        <Button size="sm" variant="primary" className="ms-auto" onClick={() => window.print()}>
          <Printer aria-hidden="true" className="size-4" />
          Друкувати
        </Button>
      </div>
      <header className="flex flex-wrap items-baseline gap-x-4 text-[11pt]">
        <h1 className="text-[13pt] font-bold">
          {summary.discipline.name}, {summary.group.code}
          {filter > 0 ? `, підгрупа ${filter}` : ''}
        </h1>
        <span>{summary.teachers.map((t) => formatTeacherName(t, 'grid')).join(', ')}</span>
        <span className="ms-auto">Надруковано {formatNumericDate(todayInKyiv())}</span>
      </header>
      {printChunks(columns).map((chunk) => (
        <PrintTable key={chunk[0]?.id} gradebook={data} columns={chunk} students={students} />
      ))}
      {legend.marks.length > 0 ? (
        <p className="text-[9pt]">{legend.marks.map((mark) => `${mark.code} — ${mark.meaning.toLowerCase()}`).join('; ')}</p>
      ) : null}
    </div>
  );
}

export default function GradebookPrintPage() {
  return (
    <RoleGate roles={['TEACHER', 'ADMIN']}>
      <GradebookPrintView />
    </RoleGate>
  );
}
