import type { BulkRowAction, BulkRowDto } from '@/api/types';
import { StatusText, type StatusKind } from '@/components/ui';
import { RESPONSIVE_TABLE_QUERY } from '@/components/ui/ResponsiveTable';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { FUNDING_LABEL } from './labels';

const ACTION: Record<BulkRowAction, { kind: StatusKind; label: string }> = {
  CREATE: { kind: 'done', label: 'Новий' },
  UPDATE: { kind: 'pending', label: 'Оновиться' },
  UNCHANGED: { kind: 'draft', label: 'Без змін' },
  ERROR: { kind: 'failed', label: 'Помилка' },
};

/** Після справжнього запуску — минулий час. */
const APPLIED: Partial<Record<BulkRowAction, string>> = { CREATE: 'Додано', UPDATE: 'Оновлено' };

const COLUMN_LABEL: Record<string, string> = {
  name: 'ПІБ',
  recordBookNo: '№ залікової',
  email: 'E-mail',
  funding: 'Фінансування',
  subgroup: 'Підгрупа',
};

const nameOf = (row: BulkRowDto) => [row.lastName, row.firstName, row.middleName].filter(Boolean).join(' ');

/** Що саме зміниться чи що не так — під іменем і в таблиці, і в картці. */
function RowNotes({ row }: { row: BulkRowDto }) {
  return (
    <>
      {row.errors.map((error) => (
        <span key={`${error.column}-${error.message}`} className="text-caption font-medium text-danger">
          {COLUMN_LABEL[error.column] ?? error.column}: {error.message}
        </span>
      ))}
      {row.changes.map((change) => (
        <span key={change} className="text-caption text-secondary">
          {change}
        </span>
      ))}
    </>
  );
}

/** Другий рядок картки: залікова, фінансування, підгрупа — лише заповнені. */
function facts(row: BulkRowDto): string {
  return [row.recordBookNo, row.funding ? FUNDING_LABEL[row.funding] : null, row.subgroup !== null ? `${row.subgroup} підгрупа` : null].filter(Boolean).join(', ');
}

/**
 * Рядки вставки, як їх зрозумів сервер: рядок таблиці, що станеться, ПІБ і поля, а під рядком — що саме
 * зміниться чи що не так (з назвою стовпця). Рядки з помилками — першими, щоб їх не шукати. Вужче 768 px —
 * картки замість таблиці (сторінка вбік не їде).
 */
export function PastePreview({ rows, applied = false, label = 'Рядки вставленого списку' }: { rows: readonly BulkRowDto[]; applied?: boolean; label?: string }) {
  const phone = useMediaQuery(RESPONSIVE_TABLE_QUERY);
  const sorted = [...rows].sort((a, b) => Number(b.action === 'ERROR') - Number(a.action === 'ERROR') || a.line - b.line);
  if (phone) {
    // вужче 768 px — картки: стан і рядок таблиці зверху, імʼя, під ним що зміниться чи що не так
    return (
      <ul aria-label={label} className="flex flex-col divide-y divide-separator">
        {sorted.map((row) => {
          const action = ACTION[row.action];
          const details = facts(row);
          return (
            <li key={row.line} className={cn('flex flex-col gap-1 px-4 py-3', row.action === 'ERROR' && 'bg-danger-subtle')}>
              <span className="flex items-center justify-between gap-3">
                <StatusText kind={action.kind}>{(applied && APPLIED[row.action]) || action.label}</StatusText>
                <span className="text-caption text-muted figures">рядок {row.line}</span>
              </span>
              <span className={cn('text-ui', nameOf(row) ? 'text-primary' : 'text-muted')}>{nameOf(row) || 'без ПІБ'}</span>
              {details ? <span className="text-caption text-secondary">{details}</span> : null}
              <RowNotes row={row} />
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <table className="w-full border-collapse text-ui">
      <caption className="sr-only">{label}</caption>
      <thead>
        <tr className="border-b border-separator text-caption text-muted">
          <th scope="col" className="w-16 py-2 ps-5 text-end font-[650]">
            Рядок
          </th>
          <th scope="col" className="w-32 py-2 ps-4 text-start font-[650]">
            Що буде
          </th>
          <th scope="col" className="py-2 ps-4 text-start font-[650]">
            Студент
          </th>
          <th scope="col" className="hidden py-2 ps-4 text-start font-[650] md:table-cell">
            № залікової
          </th>
          <th scope="col" className="hidden py-2 ps-4 text-start font-[650] lg:table-cell">
            Фінансування
          </th>
          <th scope="col" className="w-24 py-2 pe-5 ps-4 text-end font-[650]">
            Підгрупа
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => {
          const action = ACTION[row.action];
          return (
            <tr key={row.line} className={cn('border-b border-separator align-top last:border-b-0', row.action === 'ERROR' && 'bg-danger-subtle')}>
              <td className="py-2 ps-5 text-end text-muted figures">{row.line}</td>
              <td className="py-2 ps-4">
                <StatusText kind={action.kind}>{(applied && APPLIED[row.action]) || action.label}</StatusText>
              </td>
              <th scope="row" className="py-2 ps-4 text-start font-normal">
                <span className="flex flex-col gap-0.5">
                  <span className={nameOf(row) ? 'text-primary' : 'text-muted'}>{nameOf(row) || 'без ПІБ'}</span>
                  <RowNotes row={row} />
                </span>
              </th>
              <td className="hidden py-2 ps-4 text-secondary md:table-cell">{row.recordBookNo ?? ''}</td>
              <td className="hidden py-2 ps-4 text-secondary lg:table-cell">{row.funding ? FUNDING_LABEL[row.funding] : ''}</td>
              <td className="py-2 pe-5 ps-4 text-end figures">{row.subgroup ?? ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
