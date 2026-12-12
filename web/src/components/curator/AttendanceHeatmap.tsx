import { ChevronRight } from 'lucide-react';
import type { AbsenceHours, AttendanceRowDto, CuratorAttendanceDto, CuratorStudent } from '@/api/curator';
import { cn } from '@/lib/cn';
import { hoursShort, levelWord } from './labels';
import { heatStep } from './model';

/** Тло з чорнила сторінки (у темній темі воно світле), тож шкала читається й у відтінках сірого. */
const HEAT_BG: Record<0 | 1 | 2 | 3, string> = {
  0: '',
  1: 'bg-[color-mix(in_oklch,var(--c-text-primary)_6%,transparent)]',
  2: 'bg-[color-mix(in_oklch,var(--c-text-primary)_13%,transparent)]',
  3: 'bg-[color-mix(in_oklch,var(--c-text-primary)_22%,transparent)]',
};

function cellLabel(columnTitle: string, hours: AbsenceHours): string {
  if (hours.total === 0) return `${columnTitle}: пропусків немає`;
  const excused = hours.excused > 0 ? `, ${hours.excused} год поважні` : '';
  return `${columnTitle}: ${hours.unexcused} год без причини${excused}`;
}

interface HeatmapProps {
  data: CuratorAttendanceDto;
  onOpenStudent: (student: CuratorStudent) => void;
}

/**
 * Матриця пропусків: від 640 px — таблиця з закріпленими прізвищами (числа — години без поважної причини, тло
 * густішає з годинами); вужче — кожен студент окремою карткою з тими самими числами рядком. Тап по студенту
 * відкриває його пропуски за днями.
 */
export function AttendanceHeatmap({ data, onOpenStudent }: HeatmapProps) {
  // «·» без пояснення незрозуміла: легенда зʼявляється, щойно в матриці є клітинка лише з поважними годинами
  const excusedOnly = data.rows.some((row) => row.cells.some((cell) => cell.unexcused === 0 && cell.total > 0));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <HeatmapTable data={data} onOpenStudent={onOpenStudent} />
      <StudentCards data={data} onOpenStudent={onOpenStudent} />
      {excusedOnly ? (
        <p className="text-caption text-secondary" data-testid="attendance-legend">
          Числа — години без поважної причини; <span aria-hidden="true">«·»</span>
          <span className="sr-only">крапка</span> — пропуски лише з поважної причини.
        </p>
      ) : null}
    </div>
  );
}

function LevelMark({ row, data }: { row: AttendanceRowDto; data: CuratorAttendanceDto }) {
  const word = levelWord(row.level, data.thresholds);
  if (!word) return null;
  return (
    <span data-level={row.level} className={cn('text-caption font-semibold whitespace-nowrap', row.level === 'CRITICAL' ? 'text-danger' : 'text-primary')}>
      {word}
    </span>
  );
}

function HeatmapTable({ data, onOpenStudent }: HeatmapProps) {
  const by = data.by === 'month' ? 'місяцями' : 'дисциплінами';
  return (
    <div
      role="region"
      aria-label={`Пропуски за ${by}`}
      tabIndex={0}
      className="relative hidden max-w-full overflow-x-auto rounded-panel border border-default bg-surface outline-none focus-visible:outline-2 focus-visible:outline-focus sm:block"
    >
      <table className="w-full border-separate border-spacing-0 text-ui" data-testid="attendance-table">
        <caption className="sr-only">Години пропусків кожного студента за {by}; числа — без поважної причини</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 border-b border-separator bg-surface px-4 py-2.5 text-left text-caption font-semibold text-secondary">
              Студент
            </th>
            {data.columns.map((column) => (
              <th key={column.key} scope="col" title={column.title} className="border-b border-separator px-2 py-2.5 text-center text-caption font-semibold whitespace-nowrap text-secondary">
                <abbr title={column.title} className="no-underline">
                  {column.label}
                </abbr>
              </th>
            ))}
            <th scope="col" className="border-b border-separator px-4 py-2.5 text-right text-caption font-semibold whitespace-nowrap text-secondary">
              Без причини
            </th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.student.id} className="group/row">
              <th scope="row" className="sticky left-0 z-10 border-b border-separator bg-surface p-0 text-left font-normal group-hover/row:bg-hover">
                <button
                  type="button"
                  onClick={() => onOpenStudent(row.student)}
                  className="flex min-h-11 w-full items-center gap-2 px-4 py-1.5 text-left text-cell whitespace-nowrap text-primary outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                >
                  {row.student.shortName}
                </button>
              </th>
              {row.cells.map((cell, index) => {
                const column = data.columns[index];
                const step = heatStep(cell.unexcused);
                return (
                  <td key={column?.key ?? index} className="border-b border-separator px-1 py-1 text-center group-hover/row:bg-hover">
                    <span
                      data-heat={step}
                      title={cell.total > 0 ? cellLabel(column?.title ?? '', cell) : undefined}
                      className={cn('figures inline-flex h-8 min-w-10 items-center justify-center rounded-cell px-1.5', HEAT_BG[step], step === 0 ? 'text-muted' : 'text-primary')}
                    >
                      <span aria-hidden="true">{cell.unexcused > 0 ? cell.unexcused : cell.total > 0 ? '·' : ''}</span>
                      <span className="sr-only">{cellLabel(column?.title ?? '', cell)}</span>
                    </span>
                  </td>
                );
              })}
              <td className="border-b border-separator px-4 py-1 text-right whitespace-nowrap group-hover/row:bg-hover">
                <span className="inline-flex items-baseline gap-2">
                  <LevelMark row={row} data={data} />
                  {row.hours.unexcused > 0 ? <span className="figures text-cell font-semibold text-primary">{row.hours.unexcused}</span> : <span className="text-muted">—</span>}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-2.5 text-left text-ui font-semibold text-secondary">
              Уся група
            </th>
            {data.totals.map((cell, index) => (
              <td key={data.columns[index]?.key ?? index} className="figures px-2 py-2.5 text-center text-ui font-semibold text-secondary">
                {cell.unexcused > 0 ? cell.unexcused : '—'}
              </td>
            ))}
            <td className="figures px-4 py-2.5 text-right text-ui font-semibold text-primary">
              {data.totals.reduce((n, cell) => n + cell.unexcused, 0)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function StudentCards({ data, onOpenStudent }: HeatmapProps) {
  return (
    <ul aria-label="Пропуски студентів" className="flex flex-col sm:hidden" data-testid="attendance-cards">
      {data.rows.map((row) => {
        const busy = row.cells
          .map((cell, index) => ({ cell, column: data.columns[index] }))
          .filter(({ cell }) => cell.total > 0);
        return (
          <li key={row.student.id} className="border-b border-separator">
            <button
              type="button"
              onClick={() => onOpenStudent(row.student)}
              className="flex w-full min-w-0 items-start gap-3 rounded-control px-1 py-3 text-left outline-none active:bg-active focus-visible:outline-2 focus-visible:outline-focus"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex min-w-0 items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-cell font-semibold text-primary">{row.student.shortName}</span>
                  <span className="flex shrink-0 items-baseline gap-2">
                    <LevelMark row={row} data={data} />
                    {row.hours.unexcused > 0 ? <span className="figures text-cell font-semibold text-primary">{hoursShort(row.hours.unexcused)}</span> : null}
                  </span>
                </span>
                {busy.length > 0 ? (
                  <span className="flex min-w-0 flex-wrap gap-1">
                    {busy.map(({ cell, column }) => {
                      const step = heatStep(cell.unexcused);
                      return (
                        <span
                          key={column?.key}
                          data-heat={step}
                          className={cn('inline-flex items-baseline gap-1 rounded-tag px-1.5 py-0.5 text-caption', HEAT_BG[step] || 'bg-sunken')}
                        >
                          <span className="text-secondary">{column?.label}</span>
                          <span aria-hidden="true" className="figures font-semibold text-primary">
                            {cell.unexcused > 0 ? cell.unexcused : '·'}
                          </span>
                          <span className="sr-only">{cellLabel(column?.title ?? '', cell)}</span>
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  <span className="text-caption text-muted">Пропусків немає</span>
                )}
              </span>
              <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
