import { useEmailDeliveries } from '@/api/email';
import { useTelegramEnabled } from '@/api/meta';
import type { EmailDeliveryDto, EmailDeliveryStatus } from '@/api/types';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { Badge, Chip, DataTable, EmptyState, Select, type DataTableColumn } from '@/components/ui';
import { useTableUrlState } from '@/components/catalog/useTableUrlState';
import { cn } from '@/lib/cn';
import { formatInstant } from '@/lib/date';
import { SentAt } from './SentAt';
import { EMAIL_STATUS, emailLogKind, emailStatus, sentLater, KIND_FILTERS, kindFilterOptions, type KindFilter } from './labels';

const PAGE_SIZE = 15;

const STATUS_ORDER: readonly EmailDeliveryStatus[] = ['SENT', 'QUEUED', 'RETRYING', 'FAILED', 'SUPERSEDED', 'NOT_NEEDED'];
const FILTERS: ReadonlyArray<{ value: EmailDeliveryStatus | null; label: string }> = [
  { value: null, label: 'Усі' },
  ...STATUS_ORDER.map((value) => ({ value, label: EMAIL_STATUS[value].label })),
];

function parseStatus(raw: string | undefined): EmailDeliveryStatus | null {
  return STATUS_ORDER.find((value) => value === raw) ?? null;
}

function parseKind(raw: string | undefined): KindFilter {
  return KIND_FILTERS.find((option) => option.value === raw)?.value ?? 'ALL';
}

/** Чому лист не пішов: збій — кольором помилки; зайвий чи замінений лист — спокійно, бо ніхто нічого не пропустив. */
function Reason({ row }: { row: EmailDeliveryDto }) {
  if (!row.error) return null;
  const failed = row.status === 'FAILED' || row.status === 'RETRYING';
  return <span className={cn('text-meta font-normal break-words', failed ? 'text-danger' : 'text-muted')}>{row.error}</span>;
}

/**
 * Журнал листів: кому (адреса під маскою), про що, коли створено (за цим часом іде список) і чи дійшло до поштового сервера. Стан, вид і сторінка —
 * в адресі, як у довідниках: після оновлення сторінки чи «Назад» фільтр лишається, а «Не надіслано» можна дати посиланням.
 */
export function EmailLog() {
  const table = useTableUrlState(null, ['status', 'kind']);
  const status = parseStatus(table.get('status'));
  const kind = parseKind(table.get('kind'));
  const page = table.page;
  const deliveries = useEmailDeliveries({
    status: status ?? undefined,
    kind: kind === 'ALL' ? undefined : kind,
    page,
    size: PAGE_SIZE,
  });
  const filtered = status !== null || kind !== 'ALL';
  const kindOptions = kindFilterOptions(useTelegramEnabled(), kind);
  const data = deliveries.data;
  const offline = waitsForNetwork(deliveries);

  const columns: Array<DataTableColumn<EmailDeliveryDto>> = [
    {
      id: 'at',
      header: 'Коли',
      width: '9.5rem',
      cell: (row) => <span className="figures whitespace-nowrap text-secondary">{formatInstant(row.createdAt)}</span>,
    },
    {
      id: 'to',
      header: 'Кому',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 break-words" title={row.accountName ?? row.to}>
            {row.accountName ?? row.to}
          </span>
          {row.accountName ? <span className="text-meta font-normal text-muted">{row.to}</span> : null}
        </span>
      ),
    },
    {
      id: 'subject',
      header: 'Лист',
      hideBelow: 'md',
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          {/* дата, пара й група стоять у кінці теми і лише вони відрізняють сусідні листи: тему не обрізаємо */}
          <span className="break-words">{row.subject}</span>
          <span className="text-meta font-normal text-muted">{emailLogKind(row.kind)}</span>
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Стан',
      cell: (row) => {
        const s = emailStatus(row.status);
        return (
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <Badge size="sm" tone={s.tone}>
              {s.label}
            </Badge>
            <Reason row={row} />
            <SentAt letter={row} />
            {row.nextAttemptAt && (row.status === 'QUEUED' || row.status === 'RETRYING') ? (
              <span className="text-meta font-normal text-muted figures">Піде не раніше {formatInstant(row.nextAttemptAt)}</span>
            ) : null}
          </span>
        );
      },
    },
    { id: 'attempts', header: 'Спроб', numeric: true, hideBelow: 'lg', cell: (row) => row.attempts },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label="Стан листа" className="flex flex-wrap gap-1.5">
          {FILTERS.map((filter) => (
            <Chip
              key={filter.label}
              selected={status === filter.value}
              onToggle={() => table.set({ status: filter.value })}
            >
              {filter.label}
            </Chip>
          ))}
        </div>
        <Select<KindFilter>
          aria-label="Вид листа"
          size="sm"
          value={kind}
          onValueChange={(next) => table.set({ kind: next === 'ALL' ? null : next })}
          options={kindOptions}
          // висота як у чипів стану ліворуч (32 px; на дотику обидва 44)
          className="h-8 w-full sm:w-64"
        />
      </div>
      <DataTable
        caption="Журнал листів"
        columns={columns}
        rows={offline ? [] : data?.items}
        getRowId={(row) => row.id}
        loading={deliveries.isPending && !offline}
        error={deliveries.error ?? undefined}
        onRetry={() => void deliveries.refetch()}
        density="compact"
        // на телефоні — рядок списку: тема, кому й коли, стан праворуч (без стосу «Коли: / Лист: / Стан:»)
        mobileRow={(row) => {
          const s = emailStatus(row.status);
          return {
            title: row.subject,
            // година не відривається від дати на новий рядок
            caption: `${row.accountName ?? row.to} · ${formatInstant(row.createdAt).replace(' ', '\u00A0')}`,
            note: row.error ? <Reason row={row} /> : sentLater(row) ? <SentAt letter={row} /> : undefined,
            status: (
              <Badge size="sm" tone={s.tone}>
                {s.label}
              </Badge>
            ),
          };
        }}
        empty={
          offline ? (
            <OfflineState size="sm" description="Журнал ще не завантажено. Він зʼявиться сам, щойно відновиться звʼязок." />
          ) : (
            <EmptyState
              size="sm"
              title={filtered ? 'Таких листів немає' : 'Листів ще не було'}
              description={
                filtered ? 'Оберіть інший стан або вид листа.' : 'Тут зʼявляться листи викладачам про заміни й диспетчерам про генерацію та відмови.'
              }
            />
          )
        }
        pagination={!offline && data ? { page, size: PAGE_SIZE, total: data.total, onPageChange: table.setPage, noun: 'листів', hideSingle: true } : undefined}
      />
    </div>
  );
}
