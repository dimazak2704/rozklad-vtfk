import { useEmailDeliveries } from '@/api/email';
import type { EmailDeliveryDto, EmailDeliveryStatus, EmailKind } from '@/api/types';
import { Badge, Chip, DataTable, EmptyState, Select, type DataTableColumn, type SelectOption } from '@/components/ui';
import { useTableUrlState } from '@/components/catalog/useTableUrlState';
import { formatInstant } from '@/lib/date';
import { EMAIL_KIND_TEXT, EMAIL_STATUS, emailLogKind, emailStatus } from './labels';

const PAGE_SIZE = 15;

const STATUS_ORDER: readonly EmailDeliveryStatus[] = ['SENT', 'QUEUED', 'RETRYING', 'FAILED', 'SUPERSEDED'];
const FILTERS: ReadonlyArray<{ value: EmailDeliveryStatus | null; label: string }> = [
  { value: null, label: 'Усі' },
  ...STATUS_ORDER.map((value) => ({ value, label: EMAIL_STATUS[value].label })),
];

type KindFilter = EmailKind | 'TEST' | 'ALL';
const KIND_FILTERS: ReadonlyArray<SelectOption<KindFilter>> = [
  { value: 'ALL', label: 'Усі види' },
  ...(Object.keys(EMAIL_KIND_TEXT) as EmailKind[]).map((kind) => ({ value: kind, label: EMAIL_KIND_TEXT[kind].label })),
  { value: 'TEST', label: emailLogKind('TEST') },
];

function parseStatus(raw: string | undefined): EmailDeliveryStatus | null {
  return STATUS_ORDER.find((value) => value === raw) ?? null;
}

function parseKind(raw: string | undefined): KindFilter {
  return KIND_FILTERS.find((option) => option.value === raw)?.value ?? 'ALL';
}

/**
 * Журнал листів: кому (адреса під маскою), про що, коли і чи дійшло до поштового сервера. Стан, вид і сторінка —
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
  const data = deliveries.data;

  const columns: Array<DataTableColumn<EmailDeliveryDto>> = [
    {
      id: 'at',
      header: 'Коли',
      width: '9.5rem',
      cell: (row) => <span className="figures whitespace-nowrap text-secondary">{formatInstant(row.sentAt ?? row.createdAt)}</span>,
    },
    {
      id: 'to',
      header: 'Кому',
      rowHeader: true,
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{row.accountName ?? row.to}</span>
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
          <span className="line-clamp-2">{row.subject}</span>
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
            {row.error ? <span className="text-meta font-normal text-danger">{row.error}</span> : null}
            {row.nextAttemptAt && (row.status === 'QUEUED' || row.status === 'RETRYING') ? (
              <span className="text-meta font-normal text-muted figures">Піде не раніше {formatInstant(row.nextAttemptAt)}</span>
            ) : null}
          </span>
        );
      },
    },
    { id: 'attempts', header: 'Спроб', numeric: true, hideBelow: 'sm', cell: (row) => row.attempts },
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
          options={KIND_FILTERS}
          // висота як у чипів стану ліворуч (32 px; на дотику обидва 44)
          className="h-8 w-full sm:w-64"
        />
      </div>
      <DataTable
        caption="Журнал листів"
        columns={columns}
        rows={data?.items}
        getRowId={(row) => row.id}
        loading={deliveries.isPending}
        error={deliveries.error ?? undefined}
        onRetry={() => void deliveries.refetch()}
        density="compact"
        // на телефоні — рядок списку: тема, кому й коли, стан праворуч (без стосу «Коли: / Лист: / Стан:»)
        mobileRow={(row) => {
          const s = emailStatus(row.status);
          return {
            title: row.subject,
            caption: [row.accountName ?? row.to, formatInstant(row.sentAt ?? row.createdAt), row.error].filter(Boolean).join(' · '),
            status: (
              <Badge size="sm" tone={s.tone}>
                {s.label}
              </Badge>
            ),
          };
        }}
        empty={
          <EmptyState
            size="sm"
            title={filtered ? 'Таких листів немає' : 'Листів ще не було'}
            description={
              filtered ? 'Оберіть інший стан або вид листа.' : 'Тут зʼявляться листи викладачам про заміни й диспетчерам про генерацію та відмови.'
            }
          />
        }
        pagination={data && data.total > PAGE_SIZE ? { page, size: PAGE_SIZE, total: data.total, onPageChange: table.setPage, noun: 'листів' } : undefined}
      />
    </div>
  );
}
