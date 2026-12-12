import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { isApiError } from '@/api/errors';
import { usePublicMeta } from '@/api/meta';
import { NOT_LINKED_TO_TEACHER, TIMESHEET_REPORT, useMyTimesheet, type TeacherTimesheetDto, type TimesheetRowDto } from '@/api/timesheet';
import { DownloadMenu } from '@/components/documents/DownloadMenu';
import { useReportDocument } from '@/components/documents/useReportDocument';
import { DayStrip } from '@/components/timesheet/DayStrip';
import { MonthTrack } from '@/components/timesheet/MonthTrack';
import {
  hours,
  inMonth,
  isMonth,
  monthLabel,
  monthOf,
  monthTense,
  rowGroup,
  rowHours,
  rowNotes,
  semesterLine,
  shiftMonth,
  summary,
} from '@/components/timesheet/model';
import { Button, EmptyState, IconButton, PageErrorScope, PageHeader, Skeleton } from '@/components/ui';
import { STATUS_TEXT, statusLabel } from '@/components/accounting/model';
import { cn } from '@/lib/cn';
import { isoWeekday, todayInKyiv } from '@/lib/date';

/**
 * «Мій табель» (D-04): скільки годин я провів за місяць — з обліку годин, тими самими числами, що бачить
 * диспетчер у «Обліку». Угорі одне речення й доріжка місяця, нижче — групи й дисципліни зі смужкою днів,
 * завантаження табеля документом (XLSX, DOCX, PDF). Місяць — у адресі (`?month=2026-11`).
 */
export default function MyTimesheetPage() {
  const meta = usePublicMeta();
  // «сьогодні» стенду (core meta), як на інших сторінках кабінету; до відповіді — годинник застосунку
  const today = meta.data?.today ?? todayInKyiv();
  const [params, setParams] = useSearchParams();
  const requested = params.get('month');
  const month = isMonth(requested) ? requested : monthOf(today);
  const currentMonth = monthOf(today);
  // поточний місяць беремо з «сьогодні» стенду; явний місяць з адреси можна просити одразу
  const sheet = useMyTimesheet(month, { enabled: isMonth(requested) || !meta.isPending });
  const notLinked = isApiError(sheet.error) && sheet.error.code === NOT_LINKED_TO_TEACHER;

  const goTo = (next: string) => {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (next === currentMonth) copy.delete('month');
        else copy.set('month', next);
        return copy;
      },
      { replace: true },
    );
  };

  const stepper = (
    <div className="flex items-center gap-1">
      <IconButton label="Попередній місяць" icon={<ChevronLeft aria-hidden="true" className="size-4" />} onClick={() => goTo(shiftMonth(month, -1))} />
      <p className="min-w-32 text-center text-ui font-semibold text-primary first-letter:uppercase" aria-live="polite">
        {monthLabel(month)}
      </p>
      <IconButton
        label="Наступний місяць"
        icon={<ChevronRight aria-hidden="true" className="size-4" />}
        onClick={() => goTo(shiftMonth(month, 1))}
        disabled={month >= shiftMonth(currentMonth, 1)}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={<span className="whitespace-nowrap">Мій табель</span>} size="headline" controls={notLinked ? undefined : stepper} />
      {notLinked ? (
        <EmptyState
          title="Обліковий запис ще не повʼязаний з викладачем."
          description="Табель рахується з пар викладача. Попросіть диспетчера привʼязати ваш обліковий запис."
        />
      ) : (
        <PageErrorScope queries={[sheet]}>
          {sheet.isPending ? (
            <TimesheetSkeleton />
          ) : sheet.data ? (
            <Timesheet sheet={sheet.data} onMonth={goTo} currentMonth={currentMonth} />
          ) : null}
        </PageErrorScope>
      )}
    </div>
  );
}

function TimesheetSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Завантажуємо табель">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-24 w-full rounded-panel" />
      <Skeleton className="h-40 w-full rounded-panel" />
    </div>
  );
}

interface TimesheetProps {
  sheet: TeacherTimesheetDto;
  onMonth: (month: string) => void;
  currentMonth: string;
}

function Timesheet({ sheet, onMonth, currentMonth }: TimesheetProps) {
  const { month } = sheet;
  const todayDay = monthTense(month, sheet.today) === 'current' ? Number(sheet.today.slice(8, 10)) : null;
  const weekend = useMemo(() => {
    const set = new Set<number>();
    for (let day = 1; day <= sheet.daysInMonth; day++) {
      if (isoWeekday(`${month}-${String(day).padStart(2, '0')}`) > 5) set.add(day);
    }
    return (day: number) => set.has(day);
  }, [month, sheet.daysInMonth]);
  const values = useMemo(() => ({ teacherId: sheet.teacher.id, month }), [sheet.teacher.id, month]);
  const document = useReportDocument('me', TIMESHEET_REPORT, values);
  const { title, detail } = summary(sheet);
  const empty = sheet.rows.length === 0;

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="timesheet-summary" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 id="timesheet-summary" className="text-title text-primary">
            {title}
          </h2>
          {detail ? <p className="text-body text-secondary">{detail}</p> : null}
        </div>
        {empty ? (
          <EmptyState
            size="sm"
            align="start"
            title={`${capitalize(inMonth(month))} у вашому розкладі пар немає.`}
            action={
              month !== currentMonth ? (
                <Button size="sm" variant="ghost" onClick={() => onMonth(currentMonth)}>
                  До поточного місяця
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <MonthTrack month={month} daysInMonth={sheet.daysInMonth} days={sheet.totals.days} today={todayDay} weekend={weekend} />
            <Legend showToday={todayDay !== null} showPlanned={sheet.totals.plannedHours > 0} />
            <DownloadMenu formats={TIMESHEET_REPORT.formats} primary={document.readyFormat ?? 'xlsx'} busy={document.busy} onDownload={(format) => void document.download(format)} />
          </>
        )}
      </section>

      {empty ? null : (
        <section aria-labelledby="timesheet-rows" className="flex flex-col gap-3">
          <h2 id="timesheet-rows" className="text-heading text-primary">
            Групи й дисципліни
          </h2>
          <RowsTable sheet={sheet} today={todayDay} />
          <RowsList sheet={sheet} today={todayDay} />
          {sheet.rows.some((row) => row.stream) ? (
            <p className="text-caption text-muted">Потокова пара рахується в кожній групі потоку, як в обліку годин.</p>
          ) : null}
        </section>
      )}
    </div>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Legend({ showToday, showPlanned }: { showToday: boolean; showPlanned: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-secondary" aria-label="Позначення">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-3 rounded-[3px] bg-[var(--fill-track-past)]" />
        Проведено
      </li>
      {showPlanned ? (
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-3 rounded-[3px] bg-[var(--fill-track-future)] outline-1 -outline-offset-1 outline-[var(--fill-track-past)]" />
          За розкладом
        </li>
      ) : null}
      {showToday ? (
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="h-3 w-0.5 rounded-full bg-[var(--fill-now)]" />
          Сьогодні
        </li>
      ) : null}
    </ul>
  );
}

const rowKey = (row: TimesheetRowDto) => `${row.group.id}|${row.discipline.id}|${row.subgroup}`;

/** ≥ 768: таблиця зі смужкою днів і підсумковим рядком. */
function RowsTable({ sheet, today }: { sheet: TeacherTimesheetDto; today: number | null }) {
  const anyPlanned = sheet.totals.plannedHours > 0;
  return (
    <div className="hidden md:block">
      <table className="w-full border-collapse text-ui">
        <caption className="sr-only">{`Табель за ${monthLabel(sheet.month)}: години за групами й дисциплінами`}</caption>
        <thead>
          <tr className="border-b border-default text-caption font-[650] text-secondary">
            <th scope="col" className="py-2 pe-4 text-start font-[inherit]">
              Група й дисципліна
            </th>
            <th scope="col" className="w-[38%] py-2 pe-4 text-start font-[inherit]">
              Дні
            </th>
            <th scope="col" className="py-2 pe-4 text-end font-[inherit]">
              Проведено
            </th>
            {anyPlanned ? (
              <th scope="col" className="py-2 pe-4 text-end font-[inherit]">
                Попереду
              </th>
            ) : null}
            <th scope="col" className="py-2 text-start font-[inherit]">
              Семестр
            </th>
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row) => {
            const notes = rowNotes(row);
            return (
              <tr key={rowKey(row)} className="border-b border-separator align-middle">
                <th scope="row" className="py-3 pe-4 text-start font-normal">
                  <span className="block font-semibold text-primary figures">{rowGroup(row)}</span>
                  <span className="block text-caption text-secondary">{row.discipline.name}</span>
                  {notes.length > 0 ? <span className="block text-caption text-muted">{notes.join(', ')}</span> : null}
                </th>
                <td className="py-3 pe-4">
                  <DayStrip month={sheet.month} daysInMonth={sheet.daysInMonth} days={row.days} today={today} />
                </td>
                <td className="py-3 pe-4 text-end figures text-primary">{row.heldHours > 0 ? row.heldHours : <span className="text-muted">—</span>}</td>
                {anyPlanned ? (
                  <td className="py-3 pe-4 text-end figures text-secondary">{row.plannedHours > 0 ? row.plannedHours : <span className="text-muted">—</span>}</td>
                ) : null}
                <td className="py-3 text-caption">
                  <SemesterCell row={row} />
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="text-ui font-semibold text-primary">
            <th scope="row" className="py-3 pe-4 text-start">
              Разом
            </th>
            <td className="py-3 pe-4 text-caption font-normal text-muted">{`Годин у парі: ${sheet.hoursPerPair}`}</td>
            <td className="py-3 pe-4 text-end figures">{sheet.totals.heldHours}</td>
            {anyPlanned ? <td className="py-3 pe-4 text-end figures text-secondary">{sheet.totals.plannedHours}</td> : null}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function SemesterCell({ row }: { row: TimesheetRowDto }) {
  if (!row.progress) return <span className="text-muted">Поза навантаженням групи</span>;
  const { fact, plan, status } = row.progress;
  return (
    <span className="flex flex-col">
      <span className="figures text-primary">{`${fact} з ${hours(plan)}`}</span>
      <span className={cn(STATUS_TEXT[status])}>{statusLabel(row.progress)}</span>
    </span>
  );
}

/** < 768: список; смужка днів — на всю ширину рядка. */
function RowsList({ sheet, today }: { sheet: TeacherTimesheetDto; today: number | null }) {
  return (
    <div className="md:hidden">
      <ul className="flex flex-col" aria-label={`Табель за ${monthLabel(sheet.month)}`}>
        {sheet.rows.map((row) => {
          const notes = rowNotes(row);
          return (
            <li key={rowKey(row)} className="flex flex-col gap-2 border-b border-separator py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-cell text-primary figures">{rowGroup(row)}</span>
                  <span className="block text-caption text-secondary">{row.discipline.name}</span>
                </span>
                <span className="shrink-0 text-cell text-primary figures">{hours(row.heldHours)}</span>
              </div>
              <DayStrip month={sheet.month} daysInMonth={sheet.daysInMonth} days={row.days} today={today} />
              {row.plannedHours > 0 || notes.length > 0 ? (
                <p className="text-caption text-secondary">
                  {row.plannedHours > 0 ? rowHours(row) : null}
                  {notes.length > 0 ? <span className="text-muted">{`${row.plannedHours > 0 ? ' · ' : ''}${notes.join(', ')}`}</span> : null}
                </p>
              ) : null}
              <p className={cn('text-caption', row.progress ? 'text-secondary' : 'text-muted')}>{semesterLine(row.progress)}</p>
            </li>
          );
        })}
      </ul>
      <p className="flex items-baseline justify-between gap-3 py-3 text-ui font-semibold text-primary">
        <span>Разом</span>
        <span className="figures">
          {hours(sheet.totals.heldHours)}
          {sheet.totals.plannedHours > 0 ? <span className="font-normal text-secondary">{` + ${hours(sheet.totals.plannedHours)} попереду`}</span> : null}
        </span>
      </p>
    </div>
  );
}
